// 가입·로그인·로그아웃·세션·CSRF·횟수 제한·계정 설정 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PEOPLE, makeClient, sampleCard, saveCard, signedUpClient, startServer } from './helpers.js';

describe('가입·로그인·세션', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('가입하면 201, 회원 정보와 30일 로그인 쿠키를 준다', async function () {
    const client = makeClient(server.base);
    const res = await client.post('/api/auth/signup', {
      name: ' 김하늘 ', email: 'Haneul@Example.com', password: 'sky12345', agreeTerms: true, agreePrivacy: true
    });
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.data.user).sort(), ['createdAt', 'email', 'id', 'name']);
    assert.equal(res.data.user.name, '김하늘');
    assert.equal(res.data.user.email, 'haneul@example.com');   // 소문자로 저장
    assert.ok(!res.text.includes('sky12345'));
    const cookie = res.setCookies.find(function (line) {
      return line.startsWith('oc_sid=');
    });
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Path=\//);
    assert.match(cookie, /Max-Age=2592000/);
    assert.doesNotMatch(cookie, /Secure/);                       // http로 접속했으므로
    assert.match(cookie.split(';')[0], /^oc_sid=[A-Za-z0-9_-]{43}$/); // 32바이트 base64url

    const me = await client.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, 'haneul@example.com');
    assert.equal(me.headers.get('cache-control'), 'no-store');
  });

  test('로그인하지 않으면 me는 200 { user: null } (콘솔에 401이 찍히지 않게), 다른 기능은 401 UNAUTHORIZED', async function () {
    const guest = makeClient(server.base);
    const res = await guest.get('/api/auth/me');
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { user: null });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const broken = await guest.get('/api/auth/me', { headers: { Cookie: 'oc_sid=not-a-real-token' } });
    assert.deepEqual(broken.data, { user: null });
    for (const target of ['/api/cards', '/api/stats', '/api/company', '/api/account/export']) {
      const other = await guest.get(target);
      assert.equal(other.status, 401, target);
      assert.equal(other.data.error.code, 'UNAUTHORIZED');
      assert.ok(other.data.error.message.length > 0);
    }
    assert.equal((await guest.patch('/api/account', { name: '누구' })).status, 401);
  });

  test('이미 가입된 이메일은 409 EMAIL_TAKEN (대소문자 무시)', async function () {
    const res = await makeClient(server.base).post('/api/auth/signup', {
      name: '김하늘', email: 'HANEUL@example.com', password: 'other1234', agreeTerms: true, agreePrivacy: true
    });
    assert.equal(res.status, 409);
    assert.deepEqual(res.data.error, { code: 'EMAIL_TAKEN', message: '이미 가입된 이메일이에요. 로그인해 주세요.', field: 'email' });
  });

  test('가입 입력 검사: 칸마다 field와 한국어 안내', async function () {
    const client = makeClient(server.base);
    const good = { name: '박바다', email: 'bada@example.com', password: 'sea12345', agreeTerms: true, agreePrivacy: true };
    const cases = [
      [{ name: '' }, 'name'],
      [{ name: '가'.repeat(21) }, 'name'],
      [{ email: 'bada@example' }, 'email'],
      [{ email: 'bada@exa mple.com' }, 'email'],
      [{ email: 'a'.repeat(95) + '@ex.com' }, 'email'],
      [{ password: 'abcdefgh' }, 'password'],
      [{ password: '12345678' }, 'password'],
      [{ password: 'abc123' }, 'password'],
      [{ password: 'a1'.repeat(33) }, 'password'],
      [{ agreeTerms: false }, 'agreeTerms'],
      [{ agreePrivacy: 'yes' }, 'agreePrivacy']
    ];
    for (const item of cases) {
      const res = await client.post('/api/auth/signup', Object.assign({}, good, item[0]));
      assert.equal(res.status, 400, JSON.stringify(item[0]));
      assert.equal(res.data.error.code, 'INVALID_INPUT');
      assert.equal(res.data.error.field, item[1]);
    }
    const weak = await client.post('/api/auth/signup', Object.assign({}, good, { password: 'abcdefgh' }));
    assert.equal(weak.data.error.message, '비밀번호는 영문과 숫자를 섞어 8자 이상으로 만들어 주세요.');
    const ok = await client.post('/api/auth/signup', Object.assign({}, good, { name: '바'.repeat(20), password: 'a1'.repeat(32) }));
    assert.equal(ok.status, 201);                                 // 20자 이름·64자 비밀번호는 경계 안쪽이라 통과
  });

  test('틀린 비밀번호와 없는 이메일은 똑같이 401 INVALID_CREDENTIALS', async function () {
    const client = makeClient(server.base);
    const wrong = await client.post('/api/auth/login', { email: 'haneul@example.com', password: 'wrong1234' });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.data.error, { code: 'INVALID_CREDENTIALS', message: '이메일 또는 비밀번호가 맞지 않아요.' });
    const missing = await client.post('/api/auth/login', { email: 'nobody@example.com', password: 'wrong1234' });
    assert.deepEqual(missing.data.error, wrong.data.error);
    assert.equal(client.jar.size, 0);
  });

  test('로그인 유지(remember)에 따라 쿠키 기한이 다르다', async function () {
    const short = makeClient(server.base);
    const res = await short.post('/api/auth/login', { email: ' HANEUL@example.com ', password: 'sky12345', remember: false });
    assert.equal(res.status, 200);
    assert.equal(res.data.user.name, '김하늘');
    assert.doesNotMatch(res.setCookies[0], /Max-Age/);          // 브라우저를 닫으면 사라지는 쿠키 (서버에서는 12시간)
    const long = makeClient(server.base);
    const res2 = await long.post('/api/auth/login', { email: 'haneul@example.com', password: 'sky12345', remember: true });
    assert.match(res2.setCookies[0], /Max-Age=2592000/);
    const oldToken = long.jar.get('oc_sid');
    await long.post('/api/auth/login', { email: 'haneul@example.com', password: 'sky12345', remember: true }); // 같은 브라우저에서 다시 로그인
    assert.notEqual(long.jar.get('oc_sid'), oldToken);
    const stale = await makeClient(server.base).get('/api/auth/me', { headers: { Cookie: 'oc_sid=' + oldToken } });
    assert.equal(stale.data.user, null);                           // 예전 세션은 정리됨
  });

  test('로그아웃하면 204, 쿠키를 지우고 그 세션은 다시 못 쓴다', async function () {
    const client = makeClient(server.base);
    await client.post('/api/auth/login', { email: 'haneul@example.com', password: 'sky12345' });
    const token = client.jar.get('oc_sid');
    const res = await client.post('/api/auth/logout');
    assert.equal(res.status, 204);
    assert.match(res.setCookies[0], /^oc_sid=;.*Max-Age=0/);
    assert.equal((await client.get('/api/auth/me')).data.user, null);
    const replay = await makeClient(server.base).get('/api/auth/me', { headers: { Cookie: 'oc_sid=' + token } });
    assert.equal(replay.data.user, null);                        // 서버에서 세션이 지워짐
  });

  test('CSRF: X-Requested-With가 없거나 Origin이 다르면 403', async function () {
    const client = makeClient(server.base);
    const body = { email: 'haneul@example.com', password: 'sky12345' };
    const noHeader = await client.request('POST', '/api/auth/login', { json: body, csrf: false });
    assert.equal(noHeader.status, 403);
    assert.equal(noHeader.data.error.code, 'CSRF');
    const evil = await client.post('/api/auth/login', body, { headers: { Origin: 'https://evil.example.com' } });
    assert.equal(evil.status, 403);
    const nullOrigin = await client.post('/api/auth/login', body, { headers: { Origin: 'null' } });
    assert.equal(nullOrigin.status, 403);
    const same = await client.post('/api/auth/login', body, { headers: { Origin: server.base } });
    assert.equal(same.status, 200);
    const logoutNoHeader = await client.request('POST', '/api/auth/logout', { csrf: false });
    assert.equal(logoutNoHeader.status, 403);                    // 로그아웃도 다른 사이트가 시키지 못함
    assert.equal((await client.get('/api/auth/me')).data.user.email, 'haneul@example.com'); // 아직 로그인돼 있음
  });

  test('이름 바꾸기 (PATCH /api/account)', async function () {
    const client = makeClient(server.base);
    await client.post('/api/auth/login', { email: 'haneul@example.com', password: 'sky12345' });
    const bad = await client.patch('/api/account', { name: '   ' });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.field, 'name');
    const res = await client.patch('/api/account', { name: '김하늘2' });
    assert.equal(res.status, 200);
    assert.equal(res.data.user.name, '김하늘2');
    assert.equal((await client.get('/api/auth/me')).data.user.name, '김하늘2');
    assert.equal((await makeClient(server.base).patch('/api/account', { name: '누구' })).status, 401);
  });

  test('비밀번호 바꾸기: 현재 비밀번호 확인, 다른 기기의 로그인은 풀림', async function () {
    const phone = makeClient(server.base);
    const laptop = makeClient(server.base);
    const person = PEOPLE.seojun;
    await signedUpClient(server.base, person).then(function (client) {
      phone.jar.set('oc_sid', client.jar.get('oc_sid'));
    });
    await laptop.post('/api/auth/login', { email: person.email, password: person.password });

    const wrong = await laptop.post('/api/account/password', { currentPassword: 'nope12345', newPassword: 'newpass123' });
    assert.equal(wrong.status, 400);                              // 401이 아님: 화면이 '로그인이 풀렸다'고 오해하지 않게
    assert.equal(wrong.data.error.code, 'WRONG_PASSWORD');
    assert.equal(wrong.data.error.field, 'currentPassword');
    const weak = await laptop.post('/api/account/password', { currentPassword: person.password, newPassword: 'short' });
    assert.equal(weak.data.error.field, 'newPassword');

    const ok = await laptop.post('/api/account/password', { currentPassword: person.password, newPassword: 'newpass123' });
    assert.equal(ok.status, 204);
    assert.equal((await laptop.get('/api/auth/me')).data.user.email, person.email); // 지금 기기는 그대로
    assert.equal((await phone.get('/api/auth/me')).data.user, null);  // 다른 기기는 로그아웃
    const old = await makeClient(server.base).post('/api/auth/login', { email: person.email, password: person.password });
    assert.equal(old.status, 401);
    const fresh = await makeClient(server.base).post('/api/auth/login', { email: person.email, password: 'newpass123' });
    assert.equal(fresh.status, 200);
  });

  test('서버 기록에 비밀번호·이메일·쿠키가 남지 않는다', function () {
    const log = server.output();
    assert.match(log, /온라인 명함 서버가 켜졌어요/);
    assert.ok(!log.includes('example.com'));
    assert.ok(!log.includes('sky12345'));
    assert.ok(!log.includes('oc_sid'));
  });
});

describe('로그인 횟수 제한', function () {
  let server;
  before(async function () {
    server = await startServer();
    await signedUpClient(server.base, PEOPLE.bada);
  });
  after(async function () {
    await server.stop();
  });

  test('같은 IP+이메일은 15분에 10번까지, 넘으면 429와 Retry-After', async function () {
    const client = makeClient(server.base);
    for (let i = 0; i < 10; i++) {
      const res = await client.post('/api/auth/login', { email: PEOPLE.bada.email, password: 'wrong' + i + 'abc' });
      assert.equal(res.status, 401);
    }
    const blocked = await client.post('/api/auth/login', { email: PEOPLE.bada.email, password: PEOPLE.bada.password });
    assert.equal(blocked.status, 429);                             // 맞는 비밀번호여도 잠시 막힘
    assert.equal(blocked.data.error.code, 'RATE_LIMITED');
    const retry = Number(blocked.headers.get('retry-after'));
    assert.ok(retry > 0 && retry <= 15 * 60);
    assert.match(blocked.data.error.message, /로그인 시도가 너무 많아요/);
  });

  test('같은 IP는 이메일이 달라도 15분에 30번까지', async function () {
    const client = makeClient(server.base);
    let lastStatus = 0;
    for (let i = 0; i < 19; i++) {                                 // 앞 테스트의 11번 + 19번 = 30번
      lastStatus = (await client.post('/api/auth/login', { email: 'user' + i + '@example.com', password: 'wrong1234' })).status;
    }
    assert.equal(lastStatus, 401);
    const blocked = await client.post('/api/auth/login', { email: 'another@example.com', password: 'wrong1234' });
    assert.equal(blocked.status, 429);
  });
});

describe('아주 긴 로그인 값으로 메모리 채우기 막기 (SEC-01)', function () {
  let server;
  before(async function () {
    server = await startServer();
    await signedUpClient(server.base, PEOPLE.seojun);
  });
  after(async function () {
    await server.stop();
  });

  test('100자가 넘는 이메일·64자가 넘는 비밀번호는 횟수 제한기를 쓰기 전에 400, 그 뒤에도 정상 로그인이 됨', async function () {
    const client = makeClient(server.base);
    for (let i = 0; i < 40; i++) {                                      // IP당 30번 제한보다 많이 보내도
      const res = await client.post('/api/auth/login', { email: i + 'a'.repeat(200000) + '@example.com', password: 'x' });
      assert.equal(res.status, 400);
      assert.equal(res.data.error.field, 'email');
    }
    const longPassword = await client.post('/api/auth/login', { email: PEOPLE.seojun.email, password: 'a1'.repeat(40) });
    assert.equal(longPassword.status, 400);
    assert.equal(longPassword.data.error.field, 'password');
    const notEmail = await client.post('/api/auth/login', { email: 'not-an-email', password: 'joon12345' });
    assert.equal(notEmail.data.error.field, 'email');
    const ok = await client.post('/api/auth/login', { email: PEOPLE.seojun.email, password: PEOPLE.seojun.password });
    assert.equal(ok.status, 200);                                       // 위 요청들은 횟수에 들어가지 않았음 (429가 아님)
  });
});

describe('가입 횟수 제한과 프록시 뒤 설정 (TRUST_PROXY=1)', function () {
  let server;
  before(async function () {
    server = await startServer({ TRUST_PROXY: '1' });
  });
  after(async function () {
    await server.stop();
  });

  test('가입은 IP마다 1시간에 20번까지 (X-Forwarded-For로 IP 구분)', async function () {
    const client = makeClient(server.base, { headers: { 'X-Forwarded-For': '203.0.113.7' } });
    for (let i = 0; i < 20; i++) {
      const res = await client.post('/api/auth/signup', { name: '', email: 'x@example.com', password: 'x' });
      assert.equal(res.status, 400);                               // 잘못된 가입 시도도 횟수에 셈
    }
    const blocked = await client.post('/api/auth/signup', { name: '이서준', email: 'seojun@example.com', password: 'joon12345', agreeTerms: true, agreePrivacy: true });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    const other = makeClient(server.base, { headers: { 'X-Forwarded-For': '203.0.113.8' } });
    const ok = await other.post('/api/auth/signup', { name: '이서준', email: 'seojun@example.com', password: 'joon12345', agreeTerms: true, agreePrivacy: true });
    assert.equal(ok.status, 201);                                  // 다른 IP는 괜찮음
  });

  test('https 프록시 뒤에서는 쿠키에 Secure, HSTS 헤더', async function () {
    const client = makeClient(server.base, { headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.9' } });
    const res = await client.post('/api/auth/login', { email: 'seojun@example.com', password: 'joon12345' });
    assert.equal(res.status, 200);
    assert.match(res.setCookies[0], /; Secure/);
    assert.match(res.headers.get('strict-transport-security'), /max-age=/);
  });

  test('프록시가 알려 준 주소(X-Forwarded-Host)를 Origin 확인과 명함 주소에 씀', async function () {
    const headers = { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'card.example.com', 'X-Forwarded-For': '203.0.113.10' };
    const client = makeClient(server.base, { headers: headers });
    const ok = await client.post('/api/auth/login', { email: 'seojun@example.com', password: 'joon12345' }, { headers: { Origin: 'https://card.example.com' } });
    assert.equal(ok.status, 200);
    const card = sampleCard({ name: '이서준' });
    const slug = (await saveCard(client, card)).data.card.slug;
    const page = await client.get('/c/' + slug);
    assert.ok(page.text.includes('<meta property="og:url" content="https://card.example.com/c/' + slug + '">'));
  });
});

describe('세션 기한과 저장', function () {
  test('12시간이 지난 세션은 401, 껐다 켜도 회원 정보는 남는다', async function () {
    let server = await startServer();
    const client = makeClient(server.base);
    await signedUpClient(server.base, PEOPLE.haneul);
    await client.post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password, remember: false });
    assert.equal((await client.get('/api/auth/me')).data.user.email, PEOPLE.haneul.email);
    const dataDir = server.dataDir;
    await server.stop({ keepData: true });                          // SIGTERM → db.json 저장

    const file = path.join(dataDir, 'db.json');
    const db = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(Object.values(db.users).length, 1);
    const sessions = Object.values(db.sessions);
    assert.equal(sessions.length, 2);                               // 가입할 때 하나 + 로그인할 때 하나
    const shortOne = sessions.find(function (session) {
      return session.remember === false;
    });
    assert.ok(shortOne.expiresAt - Date.parse(shortOne.createdAt) === 12 * 60 * 60 * 1000);
    assert.ok(!JSON.stringify(db).includes(client.jar.get('oc_sid'))); // 토큰 자체는 저장하지 않음 (해시만)
    shortOne.expiresAt = Date.now() - 1000;                         // 12시간이 지난 것처럼
    fs.writeFileSync(file, JSON.stringify(db));

    server = await startServer({}, { dataDir: dataDir });
    const again = makeClient(server.base);
    again.jar.set('oc_sid', client.jar.get('oc_sid'));
    assert.equal((await again.get('/api/auth/me')).data.user, null); // 기한이 지난 세션
    const login = await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
    assert.equal(login.status, 200);
    await server.stop();
  });
});
