// ===== 운영 도구: 비밀번호를 잊은 사용자 돕기 =====
// 사용법: node server/admin.js reset-password <이메일>      (또는 npm run admin -- reset-password <이메일>)
// 이메일을 보내는 기능이 없어서 '비밀번호 찾기' 메일을 보낼 수 없다. 그래서 운영자가 본인인지 확인한 뒤
// 이 도구로 임시 비밀번호를 만들어 직접 알려 준다. 그 사람의 로그인은 모든 기기에서 풀린다.
// 서버가 켜져 있으면(같은 DATA_DIR) 서로 저장을 덮어쓰지 않게 거절한다 → 서버를 끄고 실행한 뒤 다시 켠다.
// 화면에는 임시 비밀번호와 짧은 안내만 찍는다 (이름·이메일·해시 같은 정보는 찍지 않음).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// 설정 파일을 불러올 때 나오는 환경 변수 안내(경고)는 찍지 않음: 임시 비밀번호와 안내만 보여 주기 위해
const originalWarn = console.warn;
console.warn = function () {};
const { config } = await import('./config.js');
const { acquireLock, keepLock, lockFile, releaseLock } = await import('./lock.js');
const { allRows, changed, flushDb, openDb } = await import('./db.js');
const { clearAllSessions, deleteSessionsOf, hashPassword } = await import('./auth.js');
console.warn = originalWarn;

// 오류 안내를 찍고 끝냄
function fail(message) {
  console.error(message);
  process.exit(1);
}

// 임시 비밀번호: 헷갈리는 글자(i l o 0 1)를 뺀 12자, 비밀번호 규칙(영문+숫자)에 맞게
function temporaryPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  for (;;) {
    let text = '';
    for (let i = 0; i < 12; i++) text += letters[crypto.randomInt(letters.length)]; // 암호용 난수로 한 글자씩
    if (/[a-z]/.test(text) && /[0-9]/.test(text)) return text;
  }
}

const [command, emailArg] = process.argv.slice(2);
if (command !== 'reset-password' || !emailArg) {
  fail('사용법: node server/admin.js reset-password <이메일>');
}

if (!fs.existsSync(config.dataDir)) {                         // 잘못 친 경로에 빈 폴더를 만들지 않게 먼저 확인
  fail('데이터 폴더를 찾지 못했어요: ' + config.dataDir + '\n서버를 켤 때와 같은 DATA_DIR로 실행해 주세요.');
}

const lock = acquireLock(config.dataDir, 'admin');            // 서버가 켜져 있으면 잠금을 못 잡음 (가장 먼저 확인)
if (!lock.ok) {
  fail('서버가 켜져 있어서 바꿀 수 없어요. 서버를 끈 뒤(Ctrl+C) 다시 실행하고, 끝나면 서버를 다시 켜 주세요.\n' +
    '서버가 꺼져 있는데도 이 안내가 나오면 ' + lockFile(config.dataDir) + ' 파일을 지운 뒤 다시 실행해 주세요.');
}
process.on('exit', releaseLock);                               // 어떻게 끝나든 잠금을 풂

if (!fs.existsSync(path.join(config.dataDir, 'db.json'))) {
  fail('데이터 파일을 찾지 못했어요: ' + path.join(config.dataDir, 'db.json') + '\n서버를 켤 때와 같은 DATA_DIR로 실행해 주세요.');
}

try {
  openDb(config.dataDir);
} catch (error) {
  fail('데이터 파일(db.json)을 읽지 못했어요. backups 폴더의 최근 백업으로 바꿔 넣은 뒤 다시 실행해 주세요.');
}

const email = String(emailArg).trim().toLowerCase();          // 이메일은 소문자로 저장돼 있음
const user = allRows('users').find(function (item) {
  return item.email === email;
});
if (!user) fail('그 이메일로 가입한 회원이 없어요. 이메일을 다시 확인해 주세요.');

if (lock.stale) clearAllSessions();                           // 서버가 저장을 마치지 못하고 꺼졌던 경우: 서버처럼 모든 로그인을 풂
const password = temporaryPassword();
user.password = await hashPassword(password);                 // 저장은 해시로만
user.passwordResetAt = new Date().toISOString();
deleteSessionsOf(user.id);                                    // 모든 기기에서 로그아웃 (예전 비밀번호로 로그인한 세션 포함)
changed();
if (!flushDb()) {                                             // 바로 저장 (임시 파일에 쓴 뒤 바꿔 끼우기). 못 했으면 비밀번호를 알려 주지 않음
  keepLock();                                                 // 잠금을 남겨 다음에 서버를 켤 때 모든 로그인이 풀리게
  fail('저장하지 못해서 비밀번호를 바꾸지 않았어요. 디스크 공간과 데이터 폴더 권한을 확인한 뒤 다시 실행해 주세요.');
}

console.log('임시 비밀번호: ' + password);
console.log('본인 확인을 마친 사용자에게만 직접 알려 주고, 로그인한 뒤 바로 새 비밀번호로 바꾸도록 안내해 주세요. (이 비밀번호는 다시 볼 수 없어요)');
