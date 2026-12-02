// QA 2차 확인의 회귀 테스트: 로그인 잠김(SEC-10), 지운 주소 표가 커도 빠른 삭제(SEC-11), 지운 주소는 다시 쓰이지 않음(SEC-12),
// 저장 실패 시 되돌리기(SEC-13), 127로 시작하는 가짜 Host(SEC-07), 줄바꿈만 보내는 연결·느린 조회 기록(SEC-08)
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { PEOPLE, makeClient, newId, rawRequest, sampleCard, saveCard, signedUpClient, startServer, wait } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

describe('한 IP가 로그인 기록을 채워 모두를 막지 못함 (SEC-10)', function () {
  test('다른 이메일로 300번 시도해도 그 IP만 막히고, 다른 IP의 사용자는 정상 로그인', async function () {
    const server = await startServer({ TRUST_PROXY: '1' });              // X-Forwarded-For로 IP를 흉내
    try {
      const victim = makeClient(server.base, { headers: { 'X-Forwarded-For': '198.51.100.7' } });
      assert.equal((await victim.post('/api/auth/signup', { name: '김하늘', email: PEOPLE.haneul.email, password: PEOPLE.haneul.password, agreeTerms: true, agreePrivacy: true })).status, 201);
      const attacker = makeClient(server.base, { headers: { 'X-Forwarded-For': '203.0.113.66' } });
      const counts = {};
      for (let i = 0; i < 300; i++) {
        const res = await attacker.post('/api/auth/login', { email: 'x' + i + '@example.com', password: 'wrong1234' });
        counts[res.status] = (counts[res.status] || 0) + 1;
      }
      assert.deepEqual(counts, { 401: 30, 429: 270 });                    // IP 제한(30번)에 걸린 뒤로는 이메일 기록을 만들지 않음
      const again = makeClient(server.base, { headers: { 'X-Forwarded-For': '198.51.100.7' } });
      assert.equal((await again.post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password })).status, 200);
      const third = makeClient(server.base, { headers: { 'X-Forwarded-For': '192.0.2.10' } });
      await third.post('/api/auth/signup', { name: '박바다', email: PEOPLE.bada.email, password: PEOPLE.bada.password, agreeTerms: true, agreePrivacy: true });
      assert.equal((await makeClient(server.base, { headers: { 'X-Forwarded-For': '192.0.2.10' } }).post('/api/auth/login', { email: PEOPLE.bada.email, password: PEOPLE.bada.password })).status, 200);
    } finally {
      await server.stop();
    }
  });
});

describe('지운 주소 표가 100만 줄이어도 (SEC-11, SEC-12)', function () {
  test('명함·계정 삭제가 빠르고, 지운 주소는 몇 번을 지워도 다시 쓰이지 않음', async function (t) {
    let server = await startServer();
    const dataDir = server.dataDir;
    try {
      // 피해자: 직접 정한 주소 두 개(글자·숫자만)를 쓰다가 탈퇴
      const victim = await signedUpClient(server.base, PEOPLE.seojun);
      const victimCard = sampleCard({ name: '이서준' });
      const victimCard2 = sampleCard({ name: '이서준 둘째' });
      await saveCard(victim, victimCard);
      await saveCard(victim, victimCard2);
      assert.equal((await victim.patch('/api/cards/' + victimCard.id + '/slug', { slug: 'seojun-qr' })).status, 200);
      assert.equal((await victim.patch('/api/cards/' + victimCard2.id + '/slug', { slug: '1004' })).status, 200);
      assert.equal((await victim.del('/api/account', { password: PEOPLE.seojun.password })).status, 204);
      // 공격자·다른 사용자: 명함 20장 + 지운 주소 1,000개를 가진 계정
      const owner = await signedUpClient(server.base, PEOPLE.haneul);
      for (let i = 0; i < 20; i++) await saveCard(owner, sampleCard({ name: '김하늘 ' + i }));
      const attacker = await signedUpClient(server.base, PEOPLE.bada);
      await server.stop({ keepData: true });

      // 지운 주소 표를 100만 줄로 키움 (계정 400개쯤을 만들고 지운 것과 같음). 피해자의 주소는 가장 오래된 쪽에 그대로
      const file = path.join(dataDir, 'db.json');
      const db = JSON.parse(fs.readFileSync(file, 'utf8'));
      const ownerId = owner.user.id;
      for (let i = 0; i < 1000000; i++) db.retired['f' + i.toString(36).padStart(6, '0')] = i < 1000 ? ownerId : '-';
      fs.writeFileSync(file, JSON.stringify(db));
      server = await startServer({}, { dataDir: dataDir });

      const login = makeClient(server.base);
      await login.post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
      const list = (await login.get('/api/cards')).data.cards;
      let started = Date.now();
      assert.equal((await login.del('/api/cards/' + list[0].id)).status, 204);
      const oneCard = Date.now() - started;
      started = Date.now();
      assert.equal((await login.del('/api/account', { password: PEOPLE.haneul.password })).status, 204); // 명함 19장 + 지운 주소 1,000개
      const wholeAccount = Date.now() - started;
      t.diagnostic('지운 주소 100만 줄: 명함 하나 지우기 ' + oneCard + 'ms, 명함 19장인 계정 지우기 ' + wholeAccount + 'ms');
      assert.ok(oneCard < 1500, '명함 하나 지우기 ' + oneCard + 'ms');           // 예전: 지울 때마다 표 전체를 셈 (100만 줄에서 계정 하나에 12초)
      assert.ok(wholeAccount < 2500, '계정 지우기 ' + wholeAccount + 'ms');

      const bad = makeClient(server.base);
      await bad.post('/api/auth/login', { email: PEOPLE.bada.email, password: PEOPLE.bada.password });
      for (let i = 0; i < 3; i++) {                                         // 예전에는 표가 꽉 찬 상태에서 지우면 오래된 주소가 풀렸음
        const card = sampleCard({ name: '박바다 ' + i });
        await saveCard(bad, card);
        assert.equal((await bad.del('/api/cards/' + card.id)).status, 204);
      }
      const mine = sampleCard({ name: '박바다 (새 연락처)' });
      await saveCard(bad, mine);
      assert.equal((await bad.patch('/api/cards/' + mine.id + '/slug', { slug: 'seojun-qr' })).status, 409); // 인쇄된 QR이 남의 명함을 열지 않음
      assert.equal((await bad.patch('/api/cards/' + mine.id + '/slug', { slug: '1004' })).status, 409);      // 숫자 주소도 마찬가지
      assert.equal((await makeClient(server.base).get('/c/seojun-qr')).status, 404);
      assert.ok(attacker);
    } finally {
      await server.stop();
    }
  });
});

describe('저장에 실패한 변경은 남지 않음 (SEC-13)', function () {
  test('503이면 메모리에서도 되돌림 → 다시 보내도 충돌로 착각하지 않음, 탈퇴·파일도 그대로, 로그아웃은 되살아나지 않음', async function () {
    let server = await startServer();
    const dataDir = server.dataDir;
    // 저장이 다시 될 때까지 기다림 (되돌린 뒤 2초마다 다시 저장해 봄)
    async function waitForStorage(client) {
      for (let i = 0; i < 40; i++) {
        const res = await client.patch('/api/account', { marketing: false });
        if (res.status === 200) return;
        await wait(200);
      }
      throw new Error('저장이 회복되지 않았어요');
    }
    try {
      const owner = await signedUpClient(server.base, PEOPLE.haneul);
      const fileId = newId();
      await owner.request('PUT', '/api/files/' + fileId, { body: PNG, headers: { 'X-File-Name': 'work.png' } });
      const card = sampleCard({ intro: '처음 소개', portfolio: [{ kind: 'file', id: fileId, name: 'work.png', size: PNG.length }] });
      const created = (await saveCard(owner, card)).data.card;

      // ① 탈퇴가 저장되지 않으면 전부 되돌림 (계정·명함·디스크의 파일 그대로)
      fs.chmodSync(dataDir, 0o500);
      const failedDelete = await owner.del('/api/account', { password: PEOPLE.haneul.password });
      assert.equal(failedDelete.status, 503);
      assert.equal((await owner.get('/api/auth/me')).data.user.email, PEOPLE.haneul.email);
      assert.equal((await owner.get('/api/files/' + fileId)).status, 200);
      assert.ok(fs.existsSync(path.join(dataDir, 'files', fileId)));
      assert.equal((await makeClient(server.base).get('/c/' + created.slug)).status, 200);
      fs.chmodSync(dataDir, 0o700);
      await waitForStorage(owner);

      // ② 명함 저장이 503이면 바뀐 내용·판 번호도 되돌림 → 같은 baseRev로 다시 보내면 성공 (가짜 CARD_CONFLICT 없음)
      fs.chmodSync(dataDir, 0o500);
      const edited = Object.assign({}, created, { intro: '503이 난 소개' });
      const failed = await owner.put('/api/cards/' + card.id, { card: edited, public: { name: edited.name, intro: edited.intro }, baseRev: created.rev });
      assert.equal(failed.status, 503);
      const after = (await owner.get('/api/cards')).data.cards[0];
      assert.equal(after.intro, '처음 소개');
      assert.equal(after.rev, created.rev);
      assert.equal((await makeClient(server.base).get('/api/public/cards/' + created.slug)).data.card.intro, '처음 소개');
      fs.chmodSync(dataDir, 0o700);
      await waitForStorage(owner);
      const retried = await owner.put('/api/cards/' + card.id, { card: edited, public: { name: edited.name, intro: edited.intro }, baseRev: created.rev });
      assert.equal(retried.status, 200);
      assert.equal(retried.data.card.rev, created.rev + 1);

      // ③ 저장이 막힌 동안의 로그아웃: 바로 끊기고(되돌리지 않음), 저장 못 한 채 꺼졌다 켜져도 되살아나지 않음
      const other = await signedUpClient(server.base, PEOPLE.bada);
      const token = owner.jar.get('oc_sid');
      fs.chmodSync(dataDir, 0o500);
      assert.equal((await owner.post('/api/auth/logout')).status, 204);
      assert.equal((await makeClient(server.base).get('/api/auth/me', { headers: { Cookie: 'oc_sid=' + token } })).data.user, null);
      await server.stop({ keepData: true });                               // 저장 실패 → 잠금 파일을 남기고 꺼짐
      assert.match(server.output(), /다음에 켤 때 안전을 위해 모든 로그인을 풀어요/);
      fs.chmodSync(dataDir, 0o700);
      server = await startServer({}, { dataDir: dataDir });
      assert.match(server.output(), /안전을 위해 로그인 \d+개를 모두 풀었어요/);
      assert.equal((await makeClient(server.base).get('/api/auth/me', { headers: { Cookie: 'oc_sid=' + token } })).data.user, null);
      const otherAgain = makeClient(server.base);
      otherAgain.jar.set('oc_sid', other.jar.get('oc_sid'));
      assert.equal((await otherAgain.get('/api/auth/me')).data.user, null);   // 다른 사람도 다시 로그인 (안전 먼저)
      assert.equal((await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password })).status, 200);
    } finally {
      fs.chmodSync(dataDir, 0o700);
      await server.stop();
    }
  });
});

describe('127로 시작하는 이름은 이 컴퓨터가 아님 (SEC-07)', function () {
  test('Host: 127.evil.example → canonical·robots·sitemap은 localhost', async function () {
    const server = await startServer();
    try {
      const owner = await signedUpClient(server.base, PEOPLE.haneul);
      const slug = (await saveCard(owner, sampleCard())).data.card.slug;
      const host = { Host: '127.evil.example' };
      const page = (await rawRequest(server.port, 'GET', '/c/' + slug, { headers: host })).body.toString();
      assert.match(page, new RegExp('<link rel="canonical" href="http://localhost:' + server.port + '/c/' + slug + '">'));
      assert.ok(!page.includes('evil.example'));
      assert.ok(!(await rawRequest(server.port, 'GET', '/robots.txt', { headers: host })).body.toString().includes('evil.example'));
      assert.ok(!(await rawRequest(server.port, 'GET', '/sitemap.xml', { headers: host })).body.toString().includes('evil.example'));
      const real = (await rawRequest(server.port, 'GET', '/c/' + slug, { headers: { Host: '127.0.0.1:' + server.port } })).body.toString();
      assert.match(real, new RegExp('href="http://127\\.0\\.0\\.1:' + server.port + '/c/'));
    } finally {
      await server.stop();
    }
  });
});

describe('연결을 붙잡아 두는 요청 (SEC-08)', function () {
  test('요청이 끝난 뒤 줄바꿈만 조금씩 보내면 몇 초 안에 끊음 · 느린 조회 기록도 5초쯤에 끊음', async function (t) {
    const server = await startServer();
    try {
      const trickle = await new Promise(function (resolve) {
        const started = Date.now();
        const socket = net.connect(server.port, '127.0.0.1', function () {
          socket.write('GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n');
        });
        let answered = false;
        let tick = null;
        socket.on('data', function (chunk) {
          if (!answered && String(chunk).includes('"ok":true')) {
            answered = true;
            tick = setInterval(function () {
              if (!socket.destroyed) socket.write('\r\n');               // 요청 없이 줄바꿈만 1초마다
            }, 1000);
          }
        });
        socket.on('close', function () {
          clearInterval(tick);
          resolve({ answered: answered, seconds: (Date.now() - started) / 1000 });
        });
        socket.on('error', function () {});
      });
      assert.equal(trickle.answered, true);
      assert.ok(trickle.seconds < 12, '끊기기까지 ' + trickle.seconds + '초');   // 예전: 120초가 넘어도 열려 있었음

      const events = await new Promise(function (resolve) {
        const started = Date.now();
        const socket = net.connect(server.port, '127.0.0.1', function () {
          socket.write('POST /api/public/cards/zzzzzzz/events HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"type":');
        });
        let answer = '';
        socket.on('data', function (chunk) {
          answer += chunk;
        });
        socket.on('close', function () {
          resolve({ line: answer.split('\r\n')[0], seconds: (Date.now() - started) / 1000 });
        });
        socket.on('error', function () {});
      });
      t.diagnostic('줄바꿈만 보내는 연결: ' + trickle.seconds + '초 만에 끊김, 느린 조회 기록: ' + events.seconds + '초 만에 끊김');
      assert.match(events.line, / 204 /);                                   // 조회 기록은 언제나 204
      assert.ok(events.seconds < 10, '끊기기까지 ' + events.seconds + '초');    // 예전: 35초
      assert.equal((await rawRequest(server.port, 'GET', '/api/health')).status, 200);
    } finally {
      await server.stop();
    }
  });
});

describe('디스크가 돌아오면 첫 다시 시도부터 저장 (QF-10)', function () {
  test('저장이 막혔다가 풀리면, 2초 타이머를 기다리지 않고 바로 다음 요청에서 저장됨', async function () {
    const server = await startServer();
    const dataDir = server.dataDir;
    try {
      const owner = await signedUpClient(server.base, PEOPLE.bada);
      const card = sampleCard({ name: '박바다', intro: '처음 소개' });
      const created = (await saveCard(owner, card)).data.card;
      const edited = Object.assign({}, created, { intro: '다시 시도한 소개' });
      const body = { card: edited, public: { name: edited.name, intro: edited.intro }, baseRev: created.rev };

      fs.chmodSync(dataDir, 0o500);
      assert.equal((await owner.put('/api/cards/' + card.id, body)).status, 503);  // 막힘 → 되돌리고 503
      assert.equal((await owner.put('/api/cards/' + card.id, body)).status, 503);  // 아직 막혀 있으면 계속 503
      await wait(300);
      fs.chmodSync(dataDir, 0o700);                                     // 디스크가 다시 써짐
      const started = Date.now();
      const retried = await owner.put('/api/cards/' + card.id, body);   // 사용자의 첫 '다시 시도'
      const took = Date.now() - started;
      assert.equal(retried.status, 200);                                // 예전: 2초 뒤 타이머가 돌 때까지 503
      assert.equal(retried.data.card.rev, created.rev + 1);
      assert.equal(retried.data.card.intro, '다시 시도한 소개');
      assert.ok(took < 1500, took + 'ms');
    } finally {
      fs.chmodSync(dataDir, 0o700);
      await server.stop();
    }
  });
});

describe('받지 않고 버티는 다운로드 (SEC-15)', function () {
  test('큰 파일을 요청해 놓고 받지 않으면 끊고, 쉬엄쉬엄이라도 받는 다운로드는 끝까지 됨', async function (t) {
    const server = await startServer({ SOCKET_IDLE_SECONDS: '2' });     // 시험을 빨리 하려고 60초 대신 2초
    try {
      const owner = await signedUpClient(server.base, PEOPLE.haneul);
      const big = { kind: 'file', id: newId(), name: 'big.pdf', size: 20 * 1024 * 1024 };
      const medium = { kind: 'file', id: newId(), name: 'medium.pdf', size: 6 * 1024 * 1024 };
      await owner.request('PUT', '/api/files/' + big.id, { body: Buffer.alloc(big.size, 7), headers: { 'X-File-Name': big.name } });
      await owner.request('PUT', '/api/files/' + medium.id, { body: Buffer.alloc(medium.size, 8), headers: { 'X-File-Name': medium.name } });
      await saveCard(owner, sampleCard({ portfolio: [big, medium] }));     // 공개 명함에 올린 파일 → 누구나 받을 수 있음

      // ① 머리만 받고 멈춘 채 5초 버팀 → 서버가 2초 동안 보내지 못하면 끊음 (다시 읽어도 20MB를 다 받지 못함)
      const stalled = await new Promise(function (resolve) {
        let received = 0;
        const socket = net.connect(server.port, '127.0.0.1', function () {
          socket.write('GET /api/files/' + big.id + '?download=1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
        });
        socket.once('data', function (chunk) {
          received += chunk.length;
          socket.pause();                                                  // 더는 읽지 않음
          setTimeout(function () {
            socket.on('data', function (more) {
              received += more.length;
            });
            socket.resume();
          }, 5000);
        });
        socket.on('close', function () {
          resolve(received);
        });
        socket.on('error', function () {});
      });

      // ② 1MB마다 0.6초씩 쉬며 받음 (모두 2초보다 오래 걸리지만 계속 진행됨) → 끝까지 받음
      const progressing = await new Promise(function (resolve) {
        let received = 0;
        let sincePause = 0;
        const started = Date.now();
        const socket = net.connect(server.port, '127.0.0.1', function () {
          socket.write('GET /api/files/' + medium.id + '?download=1 HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
        });
        socket.on('data', function (chunk) {
          received += chunk.length;
          sincePause += chunk.length;
          if (sincePause >= 1024 * 1024) {
            sincePause = 0;
            socket.pause();
            setTimeout(function () {
              socket.resume();
            }, 600);
          }
        });
        socket.on('close', function () {
          resolve({ received: received, seconds: (Date.now() - started) / 1000 });
        });
        socket.on('error', function () {});
      });

      t.diagnostic('받지 않고 버틴 연결: ' + (stalled / 1024 / 1024).toFixed(1) + 'MB만 받고 끊김 · 쉬엄쉬엄 받은 다운로드: ' +
        (progressing.received / 1024 / 1024).toFixed(1) + 'MB, ' + progressing.seconds + '초');
      assert.ok(stalled < big.size, '받은 크기 ' + stalled);               // 예전: 130초 뒤에 다시 읽어도 20MB를 다 받았음
      if (process.platform !== 'win32') {                                   // 끊긴 다운로드가 읽던 파일도 닫혔는지 (lsof가 있는 운영체제만)
        let open = '';
        try {
          open = execFileSync('lsof', ['-p', String(server.pid)], { encoding: 'utf8' });
        } catch (error) {
          open = '';
        }
        assert.ok(!open.includes(big.id), '파일이 아직 열려 있음');
      }
      assert.ok(progressing.received > medium.size, '받은 크기 ' + progressing.received); // 머리 + 6MB 전부
      assert.ok(progressing.seconds > 2, '걸린 시간 ' + progressing.seconds);              // 2초보다 오래 걸렸어도 끊기지 않음
      assert.equal((await rawRequest(server.port, 'GET', '/api/health')).status, 200);
      assert.ok(!server.output().includes('[서버 오류]'));                 // 끊긴 다운로드는 서버 오류로 남지 않음
    } finally {
      await server.stop();
    }
  });
});
