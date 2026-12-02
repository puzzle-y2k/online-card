// ===== 온라인 명함 서버 =====
// 실행: node server.js   (Node.js 22 이상. 설치할 패키지는 없다 — Node에 들어 있는 기능만 씀)
// 켜면 이 폴더의 페이지(index.html 등)와 API(/api/…)를 함께 보내 준다. 끌 때(Ctrl+C)는 데이터를 저장하고 꺼진다.
// 설정은 환경 변수로 바꾼다: PORT=4000 node server.js  (자세한 내용은 README.md)
import http from 'node:http';
import path from 'node:path';
import { LIMITS, config } from './server/config.js';
import { flushDb, openDb } from './server/db.js';
import { acquireLock, keepLock, lockFile, releaseLock } from './server/lock.js';
import { clearAllSessions } from './server/auth.js';
import { checkShared } from './server/shared.js';
import { handleRequest, startBackgroundJobs } from './server/app.js';
import { hostForUrl, isLoopbackHost, isWildcardHost, lanUrls } from './server/util.js';

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {                                   // 오래된 Node에는 쓰는 기능이 없음
  console.error('Node.js 22 이상이 필요해요. 지금 버전은 ' + process.version + '이에요. https://nodejs.org 에서 새 버전을 설치해 주세요.');
  process.exit(1);
}

// 같은 데이터 폴더를 쓰는 서버나 운영 도구(server/admin.js)가 이미 실행 중이면 켜지 않음 (서로 저장을 덮어쓰지 않게)
let lock;
try {
  lock = acquireLock(config.dataDir, 'server');
} catch (error) {
  console.error('[시작 실패] 데이터 폴더를 쓸 수 없어요: ' + error.message);
  process.exit(1);
}
if (!lock.ok) {
  console.error('[시작 실패] 같은 데이터 폴더(DATA_DIR)를 쓰는 서버나 운영 도구가 이미 실행 중이에요' + (lock.holder ? ' (프로세스 번호 ' + lock.holder.pid + ')' : '') + '.');
  console.error('  그 프로그램을 끈 뒤 다시 켜거나, DATA_DIR을 다른 폴더로 정해 주세요. 이미 꺼져 있는데도 이 안내가 나오면 ' + lockFile(config.dataDir) + ' 파일을 지워 주세요.');
  process.exit(1);
}
process.on('exit', releaseLock);                     // 어떤 이유로 끝나든 잠금을 풂 (강제 종료로 남은 잠금은 다음에 켤 때 알아서 정리)

try {
  openDb(config.dataDir);                            // 데이터 폴더를 만들고 db.json을 읽음
} catch (error) {
  // JSON 오류 문장에는 파일 내용 일부(이메일 등)가 섞일 수 있어서 그대로 찍지 않음
  console.error('[시작 실패] 데이터 파일을 읽지 못했어요: ' + (error instanceof SyntaxError ? 'db.json의 JSON 형식이 망가졌어요.' : error.message));
  console.error('  ' + path.join(config.dataDir, 'db.json') + ' 파일이 망가졌다면, backups 폴더의 최근 백업으로 바꿔 넣은 뒤 다시 켜 주세요.');
  process.exit(1);
}
if (!checkShared()) console.warn('[주의] template_script.js를 불러오지 못해서 명함 페이지의 제목·설명을 간단하게 만들어요.');

// 지난번에 저장을 마치지 못하고(저장 실패, 강제 종료 등) 꺼졌으면, 그사이의 로그아웃·비밀번호 변경이 디스크에 없을 수 있다
// → 예전 세션이 되살아나지 않게 모든 로그인을 풀어 둔다 (안전 먼저. 사용자는 다시 로그인하면 됨)
if (lock.stale) {
  const cleared = clearAllSessions();
  if (cleared > 0) {
    flushDb();                                       // 못 해도 괜찮음: 잠금이 다시 남아 다음에 또 풀림
    console.log('[안내] 지난번에 서버가 저장을 마치지 못하고 꺼져서, 안전을 위해 로그인 ' + cleared + '개를 모두 풀었어요. 다시 로그인하면 돼요.');
  }
}

const server = http.createServer(handleRequest);
server.headersTimeout = LIMITS.headersTimeoutMs;     // 요청 머리(헤더)는 15초 안에 다 와야 함
server.requestTimeout = LIMITS.requestTimeoutMs;     // 요청 하나는 길어도 15분 안에 (큰 파일 포함. 작은 요청은 readBody가 더 짧게 끊음)
server.keepAliveTimeout = LIMITS.keepAliveTimeoutMs; // 끝난 연결은 5초 동안만 다음 요청을 기다림
server.maxConnections = LIMITS.maxConnections;       // 서버 전체 동시 연결 수
// 읽기도 쓰기도 진행되지 않는 연결은 60초 뒤에 끊음: 큰 파일을 요청해 놓고 받지 않으며 연결을 붙잡는 공격(slow read) 막기.
// 천천히라도 받고 있는 다운로드는 쓰기가 진행되므로 끊기지 않는다. (Node가 keep-alive 뒤에도 이 값을 다시 걸어 줌)
// 끊기면 파일을 읽던 스트림도 pipeline이 함께 닫는다 (server/files.js)
server.timeout = LIMITS.socketIdleMs;

// 요청을 기다리는 시간 제한: 연결한 뒤 첫 요청은 15초 안에, 요청이 끝난 뒤 다음 요청은 6초 안에 와야 한다.
// Node의 keepAliveTimeout은 바이트가 하나라도 오면 다시 세기 시작해서, 줄바꿈(\r\n)만 조금씩 보내면 연결이 끝없이 열려 있었다.
// 이 타이머는 진짜 요청이 시작될 때만 멈추므로 줄바꿈만으로는 연결을 붙잡아 둘 수 없다.
function armIdle(socket, ms) {
  clearTimeout(socket.ocIdle);
  socket.ocIdle = setTimeout(function () {
    socket.destroy();                               // 요청 없이 시간만 끄는 연결은 끊음
  }, ms);
  socket.ocIdle.unref();
}
server.on('request', function (req, res) {
  const socket = req.socket;
  socket.ocActive = (socket.ocActive || 0) + 1;     // 이 연결에서 처리 중인 요청 수
  clearTimeout(socket.ocIdle);
  res.on('close', function () {                     // 답을 다 보냈거나 끊김
    socket.ocActive--;
    if (socket.ocActive <= 0 && !socket.destroyed) armIdle(socket, LIMITS.keepAliveTimeoutMs + 1000);
  });
});

// 한 IP가 동시에 여는 연결 수 제한 (연결을 잔뜩 열어 붙잡아 두는 공격 막기)
// 프록시 뒤(TRUST_PROXY=1)에서는 모든 연결이 프록시에서 오므로 이 제한은 끄고 프록시가 맡는다
const connectionsByIp = new Map();
server.on('connection', function (socket) {
  armIdle(socket, LIMITS.headersTimeoutMs);         // 첫 요청을 기다리는 시간
  socket.once('close', function () {
    clearTimeout(socket.ocIdle);
  });
  if (config.trustProxy) return;
  const ip = socket.remoteAddress || '';
  const count = (connectionsByIp.get(ip) || 0) + 1;
  if (count > LIMITS.connectionsPerIp) {
    socket.destroy();                               // 너무 많음: 바로 끊음
    return;
  }
  connectionsByIp.set(ip, count);
  socket.once('close', function () {
    const left = (connectionsByIp.get(ip) || 1) - 1;
    if (left <= 0) connectionsByIp.delete(ip);
    else connectionsByIp.set(ip, left);
  });
});

server.on('error', function (error) {
  if (error.code === 'EADDRINUSE') {
    console.error('[시작 실패] ' + config.port + '번 포트를 이미 다른 프로그램이 쓰고 있어요. 예: PORT=3001 node server.js 처럼 다른 포트로 켜 주세요.');
  } else {
    console.error('[시작 실패] ' + error.message);
  }
  process.exit(1);
});

server.listen(config.port, config.host, function () {
  const port = server.address().port;               // PORT=0이면 비어 있는 포트를 골라 씀
  const local = isWildcardHost(config.host) ? 'localhost' : hostForUrl(config.host); // IPv6 주소는 [::1]처럼
  console.log('온라인 명함 서버가 켜졌어요.');
  console.log('  이 컴퓨터에서 열기: http://' + local + ':' + port);
  lanUrls(config.host, port).forEach(function (url) {  // HOST가 127.0.0.1 등 이 컴퓨터 전용 주소면 줄이 없음
    console.log('  같은 와이파이의 휴대폰에서 열기: ' + url + '  (QR 시험용)');
  });
  if (isLoopbackHost(config.host)) {
    console.log('  HOST가 이 컴퓨터 전용 주소(' + config.host + ')라서 다른 기기에서는 열 수 없어요. 휴대폰으로 시험하려면 HOST=0.0.0.0으로 켜 주세요.');
  }
  console.log('  데이터 폴더: ' + config.dataDir);
  console.log('  공개 주소(PUBLIC_URL): ' + (config.publicUrl || '설정 안 함 — 이 컴퓨터의 주소로 접속하면 그 주소로 명함 주소를 만들어요'));
  if (!config.publicUrl && !isLoopbackHost(config.host)) {
    console.log('  인터넷에 공개할 때는 PUBLIC_URL을 꼭 정해 주세요. (다른 주소로 들어온 요청의 canonical·sitemap은 localhost로 만들어요)');
  }
  if (config.trustProxy) console.log('  프록시 헤더(X-Forwarded-*)를 믿어요 (TRUST_PROXY=1).');
  if (config.indexNow) console.log('  IndexNow 켜짐: 검색 노출 명함이 바뀌면 검색엔진에 알려요.');
  console.log('멈추려면 Ctrl+C를 누르세요.');
  startBackgroundJobs();
  if (process.send) process.send({ type: 'ready', port: port }); // 테스트가 자식 프로세스로 켰을 때 포트를 알려 줌
});

// 끌 때: 새 요청을 그만 받고, 남은 데이터를 바로 저장한 뒤 종료
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();                     // 열려 있는 연결(keep-alive)도 정리
  const saved = flushDb();                          // 남은 변경을 바로 저장 → 됐는지 확인해서 솔직하게 알림
  if (saved) {
    console.log('데이터를 저장하고 서버를 껐어요.');
  } else {
    keepLock();                                     // 잠금 파일을 남겨 둠 → 다음에 켤 때 모든 로그인을 풀어 로그아웃이 되살아나지 않게
    console.error('[주의] 저장하지 못한 변경이 있는 채로 서버를 껐어요. 디스크 공간과 데이터 폴더(DATA_DIR) 권한을 확인해 주세요. 다음에 켤 때 안전을 위해 모든 로그인을 풀어요.');
  }
  process.exit(saved ? 0 : 1);
}
process.on('SIGINT', stop);                         // Ctrl+C
process.on('SIGTERM', stop);                        // 서비스 관리자·배포 환경의 종료 신호
if (process.send) process.on('disconnect', stop);   // 테스트처럼 다른 프로그램이 켠 서버는, 그 프로그램이 끝나면 같이 꺼짐

// 예상하지 못한 오류로 꺼질 때도 데이터는 저장
process.on('uncaughtException', function (error) {
  console.error('[예상하지 못한 오류] ' + (error && error.stack ? error.stack : error));
  if (!flushDb()) {
    keepLock();
    console.error('[주의] 저장하지 못한 변경이 있는 채로 서버가 멈췄어요. 다음에 켤 때 안전을 위해 모든 로그인을 풀어요.');
  }
  process.exit(1);
});
