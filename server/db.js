// ===== 데이터 저장소 (JSON 파일 하나) =====
// 모든 데이터를 메모리에 두고, 바뀌면 DATA_DIR/db.json 파일에 통째로 저장한다.
// 저장은 임시 파일에 다 쓰고 fsync로 디스크에 확실히 쓴 뒤 이름을 바꿔(rename) 끼우므로, 쓰는 도중에 꺼져도 파일이 망가지지 않는다.
// 데이터를 바꾸는 요청은 transaction()으로 바꾸고 '디스크에 저장될 때까지' 기다린 뒤에 답한다
//   → 서버가 갑자기 꺼져도 '저장했어요'라고 답한 변경(특히 회원 탈퇴)은 남는다.
//   → 저장에 실패하면 그 요청이 바꾼 것을 메모리에서도 되돌리고 503으로 답한다 (실패라고 답한 변경이 남아 있지 않게).
// 동시에 들어온 여러 변경은 저장 한 번으로 묶는다 (저장 중에 들어온 변경은 다음 저장 한 번에 모두 들어감).
// 다른 파일은 이 파일의 함수(getRow, putRow …)로만 데이터를 다룬다. 나중에 진짜 DB(node:sqlite 등)로 바꿀 때 이 파일만 고치면 되게.
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './http.js';
import { seoulDate } from './util.js';

// 표(테이블) 이름. 표마다 { 열쇠(id): 행 } 모양
//   users 회원 · sessions 로그인 세션 · cards 명함 · slugs 지금 쓰는 명함 주소(옛 주소 포함) · retired 지운 명함의 주소(주소 → 주인 id, 탈퇴했으면 '-')
//   files 포트폴리오 파일 · stats 하루 통계 · companies 기업
const TABLES = ['users', 'sessions', 'cards', 'slugs', 'retired', 'files', 'stats', 'companies'];
const SAVE_DELAY = 500;      // transaction()을 거치지 않는 변경(조회 기록, 기한 지난 세션 정리 등)은 0.5초 동안 모아서 저장
const RETRY_DELAY = 2000;    // 저장에 실패하면 2초 뒤 다시 시도
const KEEP_BACKUPS = 7;      // 하루 한 번 남기는 백업은 최근 7개만 둠

let state = emptyState();    // 메모리에 있는 모든 데이터
let dbFile = '';             // DATA_DIR/db.json
let backupDir = '';          // DATA_DIR/backups
let filesDir = '';           // DATA_DIR/files (올린 파일)
let version = 0;             // 바뀐 횟수 (changed()를 부를 때마다 1씩)
let savedVersion = 0;        // 디스크에 저장된 마지막 version
let saving = false;          // 지금 저장하는 중인지
let waiters = [];            // 저장을 기다리는 요청들 { target, resolve, reject }
let failures = 0;            // 연달아 저장에 실패한 횟수 (0이면 정상)
let timer = null;            // 저장 예약 타이머
let lastErrorAt = 0;         // 저장 실패를 마지막으로 알린 시각 (같은 알림은 1분에 한 번만)
let lastRetryAt = 0;         // 마지막으로 다시 시도한 시각
let tempCounter = 0;         // 임시 파일 이름을 겹치지 않게
let recording = null;        // 지금 기록 중인 작업(transaction) — 동기 코드가 도는 동안에만 켜짐
let pendingTx = [];          // 저장을 기다리는 작업들 (저장에 실패하면 나중 것부터 되돌림)
const retiredByOwner = new Map(); // retired 표의 색인: 주인 id → 주소 Set (계정별로 빨리 찾기, 표 전체를 훑지 않게)

function emptyState() {
  const result = { version: 1 };
  TABLES.forEach(function (name) {
    result[name] = {};
  });
  return result;
}

// ----- retired 색인 -----
function indexRetired(slug, owner) {
  if (!owner || owner === '-') return;
  let set = retiredByOwner.get(owner);
  if (!set) {
    set = new Set();
    retiredByOwner.set(owner, set);
  }
  set.add(slug);
}
function unindexRetired(slug) {
  const owner = Object.hasOwn(state.retired, slug) ? state.retired[slug] : null;
  const set = owner ? retiredByOwner.get(owner) : null;
  if (!set) return;
  set.delete(slug);
  if (set.size === 0) retiredByOwner.delete(owner);
}
function rebuildIndex() {
  retiredByOwner.clear();
  Object.entries(state.retired).forEach(function (entry) {
    indexRetired(entry[0], entry[1]);
  });
}

// 실제로 넣고 지우기 (색인도 함께 맞춤)
function setRaw(table, key, value) {
  if (table === 'retired') unindexRetired(key);
  state[table][key] = value;
  if (table === 'retired') indexRetired(key, value);
}
function deleteRaw(table, key) {
  if (table === 'retired') unindexRetired(key);
  delete state[table][key];
}

// 예전 모양의 데이터 고치기: 지운 명함의 주소(cardId가 없는 slugs 행)를 작은 retired 표로 옮김
function migrate() {
  Object.entries(state.slugs).forEach(function (entry) {
    const row = entry[1];
    if (!row || !row.cardId || !Object.hasOwn(state.cards, row.cardId)) {
      state.retired[entry[0]] = (row && row.ownerId) || '-';   // 주소 → 주인 id ('-' = 주인 없음)
      delete state.slugs[entry[0]];
    }
  });
}

// 저장소 열기: 폴더를 만들고 db.json이 있으면 읽어 옴 (망가진 파일이면 오류를 던져서 서버가 시작하지 않게 함)
export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });     // 나만 읽을 수 있는 폴더 (비밀번호 해시가 들어 있음)
  filesDir = path.join(dataDir, 'files');
  backupDir = path.join(dataDir, 'backups');
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  dbFile = path.join(dataDir, 'db.json');
  state = emptyState();
  version = 0;
  savedVersion = 0;
  failures = 0;
  waiters = [];
  pendingTx = [];
  recording = null;

  if (fs.existsSync(dbFile)) {
    const saved = JSON.parse(fs.readFileSync(dbFile, 'utf8')); // 망가졌으면 여기서 오류 → server.js가 안내하고 멈춤
    TABLES.forEach(function (name) {
      if (saved && saved[name] && typeof saved[name] === 'object') state[name] = saved[name];
    });
  }
  migrate();
  rebuildIndex();

  // 지난번에 쓰다 만 임시 파일 정리 (올리다 만 파일, 저장하다 만 db.json)
  fs.readdirSync(filesDir).filter(function (name) {
    return name.startsWith('.upload-');
  }).forEach(function (name) {
    fs.rmSync(path.join(filesDir, name), { force: true });
  });
  fs.readdirSync(dataDir).filter(function (name) {
    return /^db\.json(\..+)?\.tmp$/.test(name);
  }).forEach(function (name) {
    fs.rmSync(path.join(dataDir, name), { force: true });
  });
}

// 올린 파일을 두는 폴더
export function filesDirectory() {
  return filesDir;
}

// 행 하나 꺼내기 (없으면 null)
export function getRow(table, id) {
  const rows = state[table];
  return Object.hasOwn(rows, id) ? rows[id] : null;   // 프로토타입의 값(예: 'constructor')은 무시
}

// 행을 고치기 전에 부름: 작업(transaction) 안이라면 고치기 전 모습을 기억해 둠 (저장에 실패하면 되돌리려고)
// putRow·deleteRow는 알아서 부르고, 행 안의 값을 직접 고칠 때(user.name = …)는 고치기 전에 직접 부른다
export function touch(table, key) {
  if (!recording) return;
  const id = table + ':' + key;                      // 표 이름에는 ':'가 없어서 겹치지 않음
  if (recording.undo.has(id)) return;                // 처음 고칠 때의 모습만 기억
  const had = Object.hasOwn(state[table], key);
  recording.undo.set(id, { table: table, key: key, had: had, value: had ? structuredClone(state[table][key]) : undefined });
}

// 행 넣기·바꾸기
export function putRow(table, id, row) {
  touch(table, id);
  setRaw(table, id, row);
  changed();
  return row;
}

// 행 지우기
export function deleteRow(table, id) {
  if (Object.hasOwn(state[table], id)) {
    touch(table, id);
    deleteRaw(table, id);
    changed();
  }
}

// 표의 모든 행 (배열)
export function allRows(table) {
  return Object.values(state[table]);
}

// 표의 모든 [열쇠, 행] 짝 (배열) — 열쇠가 행 안에 없을 때 씀 (예: 세션 열쇠는 토큰의 해시)
export function allEntries(table) {
  return Object.entries(state[table]);
}

// 한 사람이 지운 명함 주소들 (색인으로 바로)
export function retiredSlugsOf(ownerId) {
  const set = retiredByOwner.get(ownerId);
  return set ? Array.from(set) : [];
}

// 행 안의 값을 직접 고친 뒤 부름: 저장할 변경이 있다고 표시하고, 잠시 뒤 저장되게 예약
export function changed() {
  version++;
  if (!timer && dbFile && !saving && failures === 0) scheduleSave(SAVE_DELAY);
}

// delay 밀리초 뒤에 저장
function scheduleSave(delay) {
  timer = setTimeout(function () {
    timer = null;
    runSaves();
  }, delay);
  timer.unref();             // 저장 예약 때문에 프로그램이 끝나지 못하는 일이 없게 (서버를 끌 때는 flushDb를 직접 부름)
}

// 저장이 잘 되고 있는지 (마지막 저장이 실패했으면 false)
export function storageOk() {
  return failures === 0;
}

// 저장할 수 없을 때의 오류 (요청에는 503으로 답함)
export function storageError() {
  return new HttpError(503, 'STORAGE_UNAVAILABLE', '지금은 저장할 수 없어요. 잠시 뒤에 다시 시도해 주세요.');
}

// 저장이 막혀 있을 때 데이터를 바꾸는 요청이 오면 부름: 그 자리에서 바로 다시 저장해 보고 결과를 기다림 → 되면 true
//   (이미 다시 저장하는 중이면 그것을 함께 기다림. 디스크가 돌아오자마자 첫 '다시 시도'가 성공하게)
//   방금(0.2초 안에) 실패했고 지금 저장 중이 아니면 바로 false (막힌 동안 요청이 몰려도 저장을 마구 반복하지 않게)
export async function ensureStorage() {
  if (failures === 0) return true;
  if (!saving && Date.now() - lastRetryAt < 200) return false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (savedVersion >= version) version++;           // 쌓인 변경이 없어도 디스크에 써지는지 한 번 확인
  try {
    await persistTo(version);
  } catch (error) {
    return false;
  }
  return failures === 0;
}

// target번째 변경까지 디스크에 저장될 때까지 기다림 (실패하면 Error로 reject)
function persistTo(target) {
  if (!dbFile || savedVersion >= target) return Promise.resolve();
  const done = new Promise(function (resolve, reject) {
    waiters.push({ target: target, resolve: resolve, reject: reject });
  });
  runSaves();
  return done;
}

// 지금까지의 변경이 디스크에 저장될 때까지 기다림 (되돌리지 않는 변경용: 로그아웃 등)
export function persist() {
  return persistTo(version);
}

// 작업 하나: work()는 동기 함수 (await 없이 데이터를 한 번에 바꿈)
//   → 바꾼 것이 디스크에 저장될 때까지 기다린 뒤 work()의 결과를 돌려줌
//   → work()가 오류를 던지면 바꾸던 것을 바로 되돌리고 그 오류를 그대로 던짐
//   → 저장에 실패하면 바꾼 것을 되돌리고 503 STORAGE_UNAVAILABLE (그래서 다시 보내도 '다른 기기가 먼저 고쳤다'는 착각이 없음)
export async function transaction(work) {
  const tx = { undo: new Map(), version: 0 };
  recording = tx;
  let result;
  try {
    result = work();
  } catch (error) {
    recording = null;
    rollback(tx);
    throw error;
  }
  recording = null;
  if (result && typeof result.then === 'function') throw new Error('transaction(work): work는 동기 함수여야 해요.');
  if (tx.undo.size === 0) return result;             // 바뀐 것이 없음
  tx.version = version;
  pendingTx.push(tx);
  try {
    await persistTo(tx.version);
  } catch (error) {
    throw storageError();                            // 되돌리기는 저장 실패 처리(onSaveError)에서 이미 끝남
  }
  return result;
}

// 작업 하나를 되돌림: 기억해 둔 모습으로 (같은 객체를 다른 코드가 들고 있을 수 있어서, 객체는 그 자리에서 내용만 바꿈)
function rollback(tx) {
  const items = Array.from(tx.undo.values()).reverse();
  items.forEach(function (item) {
    const rows = state[item.table];
    if (!item.had) {
      if (Object.hasOwn(rows, item.key)) deleteRaw(item.table, item.key);
      return;
    }
    const current = Object.hasOwn(rows, item.key) ? rows[item.key] : undefined;
    if (current && typeof current === 'object' && item.value && typeof item.value === 'object' && !Array.isArray(current)) {
      Object.keys(current).forEach(function (field) {
        delete current[field];
      });
      Object.assign(current, item.value);            // 같은 객체 그대로, 내용만 예전으로
      setRaw(item.table, item.key, current);
    } else {
      setRaw(item.table, item.key, item.value);
    }
  });
  if (items.length > 0) changed();
}

// 기다리던 요청들에게 결과 알리기
function settle(error) {
  const rest = [];
  waiters.forEach(function (waiter) {
    if (error) waiter.reject(error);
    else if (waiter.target <= savedVersion) waiter.resolve();
    else rest.push(waiter);
  });
  waiters = rest;
  if (!error) {
    pendingTx = pendingTx.filter(function (tx) {
      return tx.version > savedVersion;              // 저장된 작업은 더 기억할 필요 없음
    });
  }
}

// 하루에 한 번, 덮어쓰기 전의 db.json을 backups/db-날짜.json으로 복사해 둠 (최근 7개만 남김)
// 백업에 실패해도 본 저장은 계속함 (백업 폴더 문제 때문에 데이터를 못 저장하는 일이 없게)
function backupOncePerDay() {
  try {
    const target = path.join(backupDir, 'db-' + seoulDate() + '.json');
    if (!fs.existsSync(dbFile) || fs.existsSync(target)) return;
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(dbFile, target);
    fs.readdirSync(backupDir).filter(function (name) {
      return /^db-\d{4}-\d{2}-\d{2}\.json$/.test(name);
    }).sort().reverse().slice(KEEP_BACKUPS).forEach(function (name) { // 날짜 이름이라 정렬하면 순서대로 → 최근 7개만 남김
      fs.rmSync(path.join(backupDir, name), { force: true });
    });
  } catch (error) {
    console.error('[백업 실패] 하루 백업을 만들지 못했어요 (저장은 계속해요): ' + error.message);
  }
}

// 폴더 자체도 fsync (이름 바꾸기가 디스크에 확실히 남게. 폴더를 열 수 없는 운영체제에서는 건너뜀)
function syncFolder() {
  try {
    const fd = fs.openSync(path.dirname(dbFile), 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    // Windows 등
  }
}

// 새 임시 파일 이름 (동시에 저장해도 겹치지 않게)
function tempName() {
  tempCounter++;
  return dbFile + '.' + process.pid + '-' + tempCounter + '.tmp';
}

// 디스크에 써지는지 작은 파일로 먼저 확인 (저장이 막혀 있는 동안 큰 db.json 글자를 매번 만들지 않게)
async function probeWrite() {
  const temp = tempName();
  try {
    const handle = await fs.promises.open(temp, 'w', 0o600);
    try {
      await handle.writeFile('ok');
      await handle.sync();
    } finally {
      await handle.close();
    }
  } finally {
    await fs.promises.rm(temp, { force: true }).catch(function () {});
  }
}

// 저장 한 번 (비동기): 임시 파일에 다 쓰고 fsync → 이름 바꾸기 → 폴더 fsync
async function writeAsync(text) {
  const temp = tempName();
  try {
    const handle = await fs.promises.open(temp, 'w', 0o600);  // 나만 읽고 쓸 수 있는 임시 파일
    try {
      await handle.writeFile(text);                           // 끝까지 다 씀
      await handle.sync();                                    // 디스크에 확실히 쓰일 때까지 기다림
    } finally {
      await handle.close();
    }
    backupOncePerDay();
    await fs.promises.rename(temp, dbFile);                   // 다 쓴 임시 파일로 한 번에 바꿔 끼움
    syncFolder();
  } catch (error) {
    await fs.promises.rm(temp, { force: true }).catch(function () {});
    throw error;
  }
}

// 저장 실패 처리: 기다리던 작업을 나중 것부터 되돌리고, 요청들에 알리고, 잠시 뒤 다시 시도
function onSaveError(error) {
  failures++;
  if (Date.now() - lastErrorAt > 60 * 1000) {                 // 디스크가 꽉 찬 경우 등: 로그가 넘치지 않게 1분에 한 번만
    lastErrorAt = Date.now();
    console.error('[저장 실패] db.json에 저장하지 못했어요. 데이터를 바꾸는 요청은 저장될 때까지 503으로 답해요: ' + error.message);
  }
  const failed = pendingTx;
  pendingTx = [];
  failed.slice().reverse().forEach(rollback);                 // 나중 작업부터 되돌려야 앞 작업의 모습이 정확히 돌아옴
  settle(error);
  if (!timer) scheduleSave(RETRY_DELAY);
}

// 쌓인 변경을 모두 저장 (이미 저장 중이면, 그 저장이 끝난 뒤 이어서 저장함)
async function runSaves() {
  if (saving || !dbFile) return;
  saving = true;
  lastRetryAt = Date.now();
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  try {
    if (failures > 0) await probeWrite();                     // 막혀 있었으면 작은 파일로 먼저 확인 (안 되면 바로 실패 처리)
    while (savedVersion < version) {
      const target = version;                                 // 이 순간까지의 변경을 저장
      const text = JSON.stringify(state);                     // 그 순간의 모습을 글자로 (이후 변경은 다음 바퀴에)
      await writeAsync(text);
      savedVersion = target;
      if (failures > 0) console.error('[저장 회복] db.json 저장이 다시 잘 돼요.');
      failures = 0;
      settle(null);
    }
  } catch (error) {
    onSaveError(error);
  } finally {
    saving = false;
  }
}

// 지금 바로 저장 (동기: 서버를 끌 때·운영 도구에서 부름) → 저장했으면(또는 저장할 것이 없으면) true, 못 했으면 false
export function flushDb() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!dbFile || savedVersion >= version) return true;
  const temp = tempName();
  try {
    const target = version;
    const text = JSON.stringify(state);
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, text);                             // 끝까지 다 씀 (나눠 써야 하면 알아서 반복)
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    backupOncePerDay();
    fs.renameSync(temp, dbFile);
    syncFolder();
    savedVersion = target;
    failures = 0;
    settle(null);
    return true;
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch (cleanupError) {
      // 임시 파일도 못 지우는 상태 (폴더 권한 등)
    }
    failures++;
    console.error('[저장 실패] db.json에 저장하지 못했어요: ' + error.message);
    return false;
  }
}
