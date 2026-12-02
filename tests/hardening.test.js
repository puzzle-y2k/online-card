// QA 1차 수정의 회귀 테스트: 저장 보장(P2), 저장 실패 알림·주소 수 제한(SEC-02), 파일 용량 예약(SEC-03),
// Host 헤더(SEC-07), 느린 요청·연결 수(SEC-08), 끊긴 요청 로그(SEC-09)
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { PEOPLE, makeClient, newId, publicOf, rawRequest, sampleCard, saveCard, signedUpClient, startServer, wait } from './helpers.js';

const MB = 1024 * 1024;

// 파일 올리기를 '마지막 1바이트만 남기고' 보내 둠 → finish()를 부르면 마저 보내고 상태 줄을 받음 (동시에 끝나는 경쟁 흉내)
function heldUpload(port, cookie, id, size) {
  return new Promise(function (resolve, reject) {
    const socket = net.connect(port, '127.0.0.1', function () {
      socket.write('PUT /api/files/' + id + ' HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nX-Requested-With: onlinecard\r\nX-File-Name: ' + id + '.pdf\r\n' +
        'Cookie: ' + cookie + '\r\nContent-Type: application/octet-stream\r\nContent-Length: ' + size + '\r\nConnection: close\r\n\r\n');
      socket.write(Buffer.alloc(size - 1, 0x25));
      let answer = '';
      socket.on('data', function (chunk) {
        answer += chunk;
      });
      const closed = new Promise(function (done) {
        socket.on('close', function () {
          done(answer.split('\r\n')[0]);
        });
      });
      resolve({
        early: function () {
          return answer.split('\r\n')[0];                                  // 마지막 바이트 전에 이미 온 답 (거절된 경우)
        },
        finish: function () {
          if (!socket.destroyed) socket.write(Buffer.from([0x25]));
          return closed;
        }
      });
    });
    socket.on('error', function () {});
    socket.on('timeout', reject);
  });
}

function cookieOf(client) {
  return 'oc_sid=' + client.jar.get('oc_sid');
}

describe('답한 변경은 서버가 갑자기 꺼져도 남는다 (P2, QF-3)', function () {
  test('명함 저장·로그아웃·탈퇴 직후 kill -9 → 다시 켜도 그대로', async function () {
    let server = await startServer();
    const dataDir = server.dataDir;
    try {
      const owner = await signedUpClient(server.base, PEOPLE.haneul);
      const card = sampleCard({ intro: '처음 소개' });
      const slug = (await saveCard(owner, card)).data.card.slug;
      const edited = Object.assign({}, card, { intro: 'kill 직전에 고친 소개', showSns: false });
      assert.equal((await saveCard(owner, edited)).status, 200);
      await server.crash();                                              // 답을 받자마자 kill -9 (0.5초 기다리지 않음)

      server = await startServer({}, { dataDir: dataDir });             // 남은 잠금(server.lock)은 알아서 정리됨
      const page = await makeClient(server.base).get('/api/public/cards/' + slug);
      assert.equal(page.data.card.intro, 'kill 직전에 고친 소개');
      assert.equal(page.data.card.sns, undefined);

      const again = makeClient(server.base);
      await again.post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
      const token = again.jar.get('oc_sid');
      assert.equal((await again.post('/api/auth/logout')).status, 204);
      await server.crash();
      server = await startServer({}, { dataDir: dataDir });
      const replay = await makeClient(server.base).get('/api/auth/me', { headers: { Cookie: 'oc_sid=' + token } });
      assert.equal(replay.data.user, null);                              // 로그아웃한 세션은 되살아나지 않음

      const bye = makeClient(server.base);
      await bye.post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
      assert.equal((await bye.del('/api/account', { password: PEOPLE.haneul.password })).status, 204);
      await server.crash();                                              // '탈퇴가 끝났어요' 직후 kill -9
      server = await startServer({}, { dataDir: dataDir });
      assert.equal((await makeClient(server.base).get('/c/' + slug)).status, 404);
      const login = await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
      assert.equal(login.status, 401);                                   // 탈퇴가 되돌아오지 않음
    } finally {
      await server.stop();
    }
  });
});

describe('저장할 수 없으면 503으로 알림 (SEC-02)', function () {
  test('데이터 폴더에 쓸 수 없으면 바꾸는 요청은 503 STORAGE_UNAVAILABLE, 고치면 회복, 끌 때 로그도 솔직하게', async function () {
    const server = await startServer();
    const dataDir = server.dataDir;
    try {
      const owner = await signedUpClient(server.base, PEOPLE.bada);
      const card = sampleCard({ name: '박바다' });
      assert.equal((await saveCard(owner, card)).status, 201);
      fs.chmodSync(dataDir, 0o500);                                      // 읽기만 되는 폴더 → db.json을 새로 쓸 수 없음
      const failed = await saveCard(owner, Object.assign({}, card, { intro: '저장 안 됨' }));
      assert.equal(failed.status, 503);
      assert.deepEqual(failed.data.error, { code: 'STORAGE_UNAVAILABLE', message: '지금은 저장할 수 없어요. 잠시 뒤에 다시 시도해 주세요.' });
      const blocked = await owner.patch('/api/account', { name: '바뀌면 안 됨' });
      assert.equal(blocked.status, 503);                                 // 막힌 동안은 바꾸기 전에 바로 거절
      assert.equal((await owner.get('/api/auth/me')).data.user.name, '박바다'); // 읽기는 그대로 됨
      assert.equal((await owner.post('/api/auth/logout')).status, 204);  // 로그아웃은 언제나 됨

      fs.chmodSync(dataDir, 0o700);                                      // 고침
      let recovered = null;
      for (let i = 0; i < 30 && !(recovered && recovered.status === 200); i++) {
        await wait(200);
        recovered = await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.bada.email, password: PEOPLE.bada.password });
      }
      assert.equal(recovered.status, 200);                               // 다시 저장되면 바로 정상
      assert.match(server.output(), /\[저장 실패\]/);
      assert.match(server.output(), /\[저장 회복\]/);

      fs.chmodSync(dataDir, 0o500);
      await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.bada.email, password: PEOPLE.bada.password }); // 저장 못 한 변경 남기기
      await server.stop({ keepData: true });
      assert.match(server.output(), /저장하지 못한 변경이 있는 채로 서버를 껐어요/); // '저장하고 껐어요'라고 거짓말하지 않음
      assert.ok(!/데이터를 저장하고 서버를 껐어요/.test(server.output()));
    } finally {
      fs.chmodSync(dataDir, 0o700);
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe('한 계정이 저장소를 끝없이 부풀리지 못함 (SEC-02)', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('계정마다 주소는 2,500개까지 (지운 주소 포함), 넘으면 409 SLUG_LIMIT — 반쯤 만들지 않음', async function () {
    const admin = await signedUpClient(server.base, PEOPLE.haneul);
    for (let round = 0; round < 5; round++) {                           // 500명씩 새 사람 5번 = 주소 2,500개
      const people = [];
      for (let i = 0; i < 500; i++) people.push({ key: round + '-' + i, public: { name: '직원' + i, company: '하늘상사' } });
      const res = await admin.put('/api/company', { company: { info: { name: '하늘상사' } }, people: people });
      assert.equal(res.status, 200, 'round ' + round);
    }
    const before = (await admin.get('/api/company')).data.cards.length;
    const over = await admin.put('/api/company', { company: { info: { name: '하늘상사' } }, people: [{ key: 'one-more', public: { name: '새 직원' } }, { key: '4-0', public: { name: '직원0' } }] });
    assert.equal(over.status, 409);
    assert.equal(over.data.error.code, 'SLUG_LIMIT');
    assert.equal((await admin.get('/api/company')).data.cards.length, before); // 아무것도 바뀌지 않음
    const personal = await saveCard(admin, sampleCard());
    assert.equal(personal.status, 409);                                    // 개인 명함도 새 주소가 필요하므로 같은 제한
    assert.equal(personal.data.error.code, 'SLUG_LIMIT');
    const same = await admin.put('/api/company', { company: { info: { name: '하늘상사' } }, people: [{ key: '4-0', public: { name: '직원0' } }] });
    assert.equal(same.status, 200);                                        // 이미 주소가 있는 사람은 그대로 됨

    await server.stop({ keepData: true });
    const db = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'db.json'), 'utf8'));
    const retired = Object.values(db.retired);
    assert.ok(retired.length >= 1000);                                     // 오래된 비활성 직원 명함은 정리되고 주소는 짧게 남음
    assert.ok(retired.every(function (owner) {
      return typeof owner === 'string';
    }));
    assert.ok(Buffer.byteLength(JSON.stringify(db.retired)) < retired.length * 50); // 주소 하나에 50바이트도 안 씀 (예전 모양은 80바이트 넘음)
    server = await startServer({}, { dataDir: server.dataDir });
  });

  test('기업 명단 올리기는 한 사람이 1시간에 20번까지', async function () {
    const client = await signedUpClient(server.base, PEOPLE.bada);
    for (let i = 0; i < 20; i++) {
      const res = await client.put('/api/company', { company: { info: { name: '바다상사' } }, people: [{ key: 'k1', public: { name: '박바다' } }] });
      assert.equal(res.status, 200);
    }
    const blocked = await client.put('/api/company', { company: { info: { name: '바다상사' } }, people: [] });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.data.error.code, 'RATE_LIMITED');
  });
});

describe('예전 데이터의 지운 주소를 작은 표로 옮김 (SEC-02)', function () {
  test('cardId가 없는 slugs 행은 retired로 옮겨지고, 계속 아무도 못 가져감', async function () {
    const first = await startServer();
    const dataDir = first.dataDir;
    const owner = await signedUpClient(first.base, PEOPLE.seojun);
    const card = sampleCard({ name: '이서준' });
    await saveCard(owner, card);
    await first.stop({ keepData: true });
    const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
    db.slugs['old-tomb'] = { cardId: null, ownerId: owner.user.id, createdAt: '2026-11-01T00:00:00.000Z', deletedAt: '2026-11-02T00:00:00.000Z' };
    db.slugs['gone-tomb'] = { cardId: null, ownerId: null, createdAt: '2026-11-01T00:00:00.000Z' };
    delete db.retired;                                                     // 예전 모양 그대로
    fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(db));
    const server = await startServer({}, { dataDir: dataDir });
    try {
      const again = makeClient(server.base);
      await again.post('/api/auth/login', { email: PEOPLE.seojun.email, password: PEOPLE.seojun.password });
      assert.equal((await makeClient(server.base).get('/c/old-tomb')).status, 404);
      const other = await signedUpClient(server.base, PEOPLE.bada);
      const otherCard = sampleCard({ name: '박바다' });
      await saveCard(other, otherCard);
      assert.equal((await other.patch('/api/cards/' + otherCard.id + '/slug', { slug: 'old-tomb' })).status, 409);
      assert.equal((await other.patch('/api/cards/' + otherCard.id + '/slug', { slug: 'gone-tomb' })).status, 409);
      assert.equal((await again.patch('/api/cards/' + card.id + '/slug', { slug: 'old-tomb' })).status, 200); // 주인은 다시 씀
    } finally {
      await server.stop();
    }
  });
});

describe('파일 용량은 올리는 중인 것까지 셈 (SEC-03)', function () {
  let server;
  let client;
  before(async function () {
    server = await startServer();
    client = await signedUpClient(server.base, PEOPLE.seojun);
  });
  after(async function () {
    await server.stop();
  });

  test('크기를 알려 주지 않는(chunked) 올리기는 411, 임시 파일도 안 생김', async function () {
    const res = await new Promise(function (resolve) {
      const socket = net.connect(server.port, '127.0.0.1', function () {
        socket.write('PUT /api/files/' + newId() + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Requested-With: onlinecard\r\nX-File-Name: a.pdf\r\nCookie: ' + cookieOf(client) +
          '\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n');
        socket.write('100000\r\n' + 'a'.repeat(0x100000) + '\r\n');
      });
      let answer = '';
      socket.on('data', function (chunk) {
        answer += chunk;
      });
      socket.on('close', function () {
        resolve(answer.split('\r\n')[0]);
      });
      socket.on('error', function () {});
    });
    assert.match(res, / 411 /);
    assert.equal(fs.readdirSync(path.join(server.dataDir, 'files')).filter(function (name) {
      return name.startsWith('.upload-');
    }).length, 0);
  });

  test('한 사람이 동시에 올리는 파일은 3개까지 (넷째는 429 TOO_MANY_UPLOADS)', async function () {
    const held = [];
    for (let i = 0; i < 3; i++) held.push(await heldUpload(server.port, cookieOf(client), 'held' + i + newId(), 1000));
    await wait(200);
    const fourth = await client.request('PUT', '/api/files/' + newId(), { body: Buffer.alloc(10, 1), headers: { 'X-File-Name': 'fourth.pdf' } });
    assert.equal(fourth.status, 429);
    assert.equal(fourth.data.error.code, 'TOO_MANY_UPLOADS');
    const done = await Promise.all(held.map(function (item) {
      return item.finish();
    }));
    done.forEach(function (line) {
      assert.match(line, / 201 /);
    });
    assert.equal((await client.request('PUT', '/api/files/' + newId(), { body: Buffer.alloc(10, 1), headers: { 'X-File-Name': 'after.pdf' } })).status, 201);
  });

  test('남은 용량이 1MB일 때 1MB 파일 3개를 동시에 끝내도 1개만 받음 (예약)', async function () {
    const quota = 200 * MB;
    const exportData = (await client.get('/api/account/export')).data;
    let used = exportData.files.reduce(function (sum, file) {
      return sum + file.size;
    }, 0);
    while (used < quota - MB) {                                          // 남은 용량을 정확히 1MB로 맞춤
      const size = Math.min(20 * MB, quota - MB - used);
      const res = await client.request('PUT', '/api/files/' + newId(), { body: Buffer.alloc(size, 7), headers: { 'X-File-Name': 'fill.pdf' } });
      assert.equal(res.status, 201);
      used += size;
    }
    const held = [];
    for (let i = 0; i < 3; i++) held.push(await heldUpload(server.port, cookieOf(client), 'race' + i + newId(), MB));
    await wait(300);
    const lines = await Promise.all(held.map(function (item) {
      return item.finish();
    }));
    const accepted = lines.filter(function (line) {
      return / 201 /.test(line);
    }).length;
    assert.equal(accepted, 1, lines.join(' | '));
    lines.filter(function (line) {
      return !/ 201 /.test(line);
    }).forEach(function (line) {
      assert.match(line, / 413 /);                                         // 나머지는 QUOTA
    });
    const after = (await client.get('/api/account/export')).data.files.reduce(function (sum, file) {
      return sum + file.size;
    }, 0);
    assert.ok(after <= quota, 'usage ' + after);
    assert.equal(fs.readdirSync(path.join(server.dataDir, 'files')).filter(function (name) {
      return name.startsWith('.upload-');
    }).length, 0);                                                          // 임시 파일이 남지 않음
  });
});

describe('PUBLIC_URL이 없을 때 Host 헤더 (SEC-07)', function () {
  let server;
  let slug;
  before(async function () {
    server = await startServer();
    const owner = await signedUpClient(server.base, PEOPLE.haneul);
    slug = (await saveCard(owner, sampleCard())).data.card.slug;
  });
  after(async function () {
    await server.stop();
  });

  test('이 컴퓨터가 아닌 Host(evil.example)는 canonical·robots·sitemap에 쓰지 않고 localhost로', async function () {
    const evil = { Host: 'evil.example' };
    const page = await rawRequest(server.port, 'GET', '/c/' + slug, { headers: evil });
    assert.match(page.body.toString(), new RegExp('<link rel="canonical" href="http://localhost:' + server.port + '/c/' + slug + '">'));
    assert.ok(!page.body.toString().includes('evil.example'));
    assert.match((await rawRequest(server.port, 'GET', '/robots.txt', { headers: evil })).body.toString(), new RegExp('Sitemap: http://localhost:' + server.port + '/sitemap.xml'));
    assert.ok(!(await rawRequest(server.port, 'GET', '/sitemap.xml', { headers: evil })).body.toString().includes('evil.example'));
    const local = await rawRequest(server.port, 'GET', '/c/' + slug, { headers: { Host: '127.0.0.1:' + server.port } });
    assert.match(local.body.toString(), new RegExp('href="http://127\\.0\\.0\\.1:' + server.port + '/c/' + slug + '"')); // 이 컴퓨터의 주소는 그대로
  });
});

describe('느린 요청·연결 수·끊긴 요청 (SEC-08, SEC-09)', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('본문을 아주 느리게 보내면 몇 초 안에 408로 끊음', async function () {
    const started = Date.now();
    const line = await new Promise(function (resolve) {
      const socket = net.connect(server.port, '127.0.0.1', function () {
        socket.write('POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Requested-With: onlinecard\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"email":');
      });
      let answer = '';
      socket.on('data', function (chunk) {
        answer += chunk;
      });
      socket.on('close', function () {
        resolve(answer.split('\r\n')[0]);
      });
      socket.on('error', function () {});
    });
    const seconds = (Date.now() - started) / 1000;
    assert.match(line, / 408 /);
    assert.ok(seconds < 10, seconds + '초');                                 // 기본 5초 + 크기만큼 (1000바이트면 금방)
  });

  test('한 IP가 동시에 여는 연결은 50개까지, 그 뒤 연결은 바로 끊음', async function () {
    const sockets = [];
    for (let i = 0; i < 60; i++) {
      sockets.push(await new Promise(function (resolve) {
        const socket = net.connect(server.port, '127.0.0.1', function () {
          resolve(socket);
        });
        socket.on('error', function () {});
      }));
    }
    await wait(300);
    const closed = sockets.filter(function (socket) {
      return socket.destroyed || socket.readyState !== 'open';
    }).length;
    assert.ok(closed >= 10, '끊긴 연결 ' + closed);
    sockets.forEach(function (socket) {
      socket.destroy();
    });
    await wait(300);
    assert.equal((await rawRequest(server.port, 'GET', '/api/health')).status, 200);  // 닫힌 뒤에는 다시 정상
  });

  test('보내다 끊은 요청은 서버 오류로 로그에 남기지 않음', async function () {
    for (let i = 0; i < 20; i++) {
      await new Promise(function (resolve) {
        const socket = net.connect(server.port, '127.0.0.1', function () {
          socket.write('POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Requested-With: onlinecard\r\nContent-Type: application/json\r\nContent-Length: 100000\r\n\r\n{"email":"');
          setTimeout(function () {
            socket.destroy();
            resolve();
          }, 20);
        });
        socket.on('error', function () {});
      });
    }
    await wait(300);
    assert.ok(!server.output().includes('[서버 오류]'), server.output());
    assert.equal((await rawRequest(server.port, 'GET', '/api/health')).status, 200);
  });
});
