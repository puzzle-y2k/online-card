// ===== 데이터 폴더 잠금 =====
// 같은 데이터 폴더(DATA_DIR)를 서버 두 개가, 또는 서버와 운영 도구(admin.js)가 동시에 고치면
// 서로 자기 메모리의 내용으로 db.json을 덮어써서 데이터를 잃는다.
// 그래서 데이터를 고치는 프로그램은 시작할 때 DATA_DIR/server.lock 파일에 자기 프로세스 번호(pid)를 적고, 끝날 때 지운다.
// 잠금 파일이 있어도 그 번호의 프로세스가 이미 없으면(강제 종료 등으로 남은 파일) 지우고 새로 잠근다.
import fs from 'node:fs';
import path from 'node:path';

let heldFile = '';   // 이 프로세스가 잡고 있는 잠금 파일 경로

// 잠금 파일 경로
export function lockFile(dataDir) {
  return path.join(dataDir, 'server.lock');
}

// 그 번호의 프로세스가 살아 있는지 (신호 0: 실제로 보내지 않고 있는지만 확인)
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';      // 다른 사용자의 프로세스라 신호를 못 보냄 = 살아 있음
  }
}

// 잠금 파일을 '없을 때만' 내용과 함께 한 번에 만듦 (임시 파일을 만든 뒤 하드 링크: 둘이 동시에 만들어도 하나만 성공)
function createExclusive(file, text) {
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, text, { mode: 0o600 });
  try {
    fs.linkSync(temp, file);            // 이미 있으면 EEXIST 오류
  } catch (error) {
    if (error.code === 'EEXIST') throw error;
    fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 }); // 하드 링크를 못 쓰는 디스크: 없을 때만 만들기(wx)로 대신
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

// 잠그기 → { ok: true, stale } 또는 { ok: false, holder: { pid, role, startedAt } | null }
//   role: 'server' 또는 'admin' (누가 잡았는지 안내할 때 씀)
//   stale: 꺼진 프로그램이 남긴 잠금을 치우고 잡았는지 = 지난번에 정상적으로(저장을 마치고) 꺼지지 않았다는 뜻
export function acquireLock(dataDir, role) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = lockFile(dataDir);
  const text = JSON.stringify({ pid: process.pid, role: role, startedAt: new Date().toISOString() });
  let stale = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      createExclusive(file, text);
      heldFile = file;
      return { ok: true, stale: stale };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    let holder = null;
    try {
      holder = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      holder = null;                    // 읽을 수 없는 잠금 파일 (내용이 망가짐)
    }
    if (holder && holder.pid !== process.pid && isAlive(holder.pid)) return { ok: false, holder: holder }; // 진짜로 실행 중
    fs.rmSync(file, { force: true });   // 꺼진 프로그램이 남긴 잠금 → 지우고 다시 시도
    stale = true;
  }
  return { ok: false, holder: null };
}

// 잠금을 풀지 않고 남겨 둠: 저장하지 못한 채 꺼질 때 부름 → 다음에 켤 때 '정상적으로 꺼지지 않았다'는 표시가 된다
export function keepLock() {
  heldFile = '';
}

// 잠금 풀기 (내가 만든 잠금일 때만 지움). process.on('exit')에서도 부르므로 동기 코드만 씀
export function releaseLock() {
  if (!heldFile) return;
  try {
    const holder = JSON.parse(fs.readFileSync(heldFile, 'utf8'));
    if (holder.pid === process.pid) fs.rmSync(heldFile, { force: true });
  } catch (error) {
    // 이미 지워졌거나 읽을 수 없음
  }
  heldFile = '';
}
