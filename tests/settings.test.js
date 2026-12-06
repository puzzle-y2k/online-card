// 계정 설정: 이름 바꾸기(PATCH /api/account)와 이메일 바꾸기(POST /api/account/email) 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PEOPLE, makeClient, signedUpClient, startServer } from './helpers.js';

describe('이름 바꾸기', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('회원 정보에는 소식 받기(마케팅) 동의가 없다', async function () {
    const plain = makeClient(server.base);
    const res = await plain.post('/api/auth/signup', { name: '박바다', email: 'bada@example.com', password: 'sea12345', agreeTerms: true, agreePrivacy: true, agreeMarketing: true });
    assert.equal(res.status, 201);
    assert.equal(res.data.user.marketing, undefined);                    // 예전 화면이 보내도 받지 않음
    const agreements = (await plain.get('/api/account/export')).data.user.agreements;
    assert.deepEqual(Object.keys(agreements).sort(), ['privacy', 'terms']);
  });

  test('PATCH /api/account { name }: 이름만 바꾸고 동의 기록은 그대로', async function () {
    const client = await signedUpClient(server.base, PEOPLE.haneul);
    const before = (await client.get('/api/account/export')).data.user.agreements;
    const res = await client.patch('/api/account', { name: '  김하늘 새이름 ' });
    assert.equal(res.status, 200);
    assert.equal(res.data.user.name, '김하늘 새이름');                    // 앞뒤 빈칸은 뗌
    assert.equal((await client.get('/api/auth/me')).data.user.name, '김하늘 새이름');
    assert.deepEqual((await client.get('/api/account/export')).data.user.agreements, before);
  });

  test('입력 검사: 이름이 없거나 비어 있으면 400 (아무것도 바꾸지 않음), 로그인 안 했으면 401', async function () {
    const client = makeClient(server.base);
    await client.post('/api/auth/login', { email: 'haneul@example.com', password: PEOPLE.haneul.password });
    const empty = await client.patch('/api/account', {});
    assert.equal(empty.status, 400);
    assert.equal(empty.data.error.code, 'INVALID_INPUT');
    const blank = await client.patch('/api/account', { name: '   ' });
    assert.equal(blank.status, 400);
    assert.equal((await client.get('/api/auth/me')).data.user.name, '김하늘 새이름');
    assert.equal((await makeClient(server.base).patch('/api/account', { name: '누구' })).status, 401);
  });
});

describe('이메일 바꾸기', function () {
  let server;
  let phone;
  let laptop;
  before(async function () {
    server = await startServer();
    phone = await signedUpClient(server.base, PEOPLE.haneul);
    laptop = makeClient(server.base);
    await laptop.post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
    await signedUpClient(server.base, PEOPLE.bada);
  });
  after(async function () {
    await server.stop();
  });

  test('로그인·CSRF·입력 검사', async function () {
    assert.equal((await makeClient(server.base).post('/api/account/email', { email: 'new@example.com', password: 'x' })).status, 401);
    const noCsrf = await laptop.request('POST', '/api/account/email', { json: { email: 'new@example.com', password: PEOPLE.haneul.password }, csrf: false });
    assert.equal(noCsrf.status, 403);
    const bad = await laptop.post('/api/account/email', { email: 'not-an-email', password: PEOPLE.haneul.password });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.field, 'email');
    const same = await laptop.post('/api/account/email', { email: ' HANEUL@example.com ', password: PEOPLE.haneul.password });
    assert.equal(same.status, 400);
    assert.equal(same.data.error.field, 'email');
  });

  test('비밀번호가 틀리면 400 WRONG_PASSWORD — 이미 가입된 이메일이어도 먼저 비밀번호를 확인', async function () {
    const wrong = await laptop.post('/api/account/email', { email: 'new@example.com', password: 'wrong1234' });
    assert.equal(wrong.status, 400);
    assert.deepEqual(wrong.data.error, { code: 'WRONG_PASSWORD', message: '비밀번호가 맞지 않아요. 다시 확인해 주세요.', field: 'password' });
    const probe = await laptop.post('/api/account/email', { email: PEOPLE.bada.email, password: 'wrong1234' });
    assert.equal(probe.status, 400);                                      // 409가 아님: 비밀번호 없이 '가입된 이메일인지' 알아낼 수 없음
    const taken = await laptop.post('/api/account/email', { email: PEOPLE.bada.email, password: PEOPLE.haneul.password });
    assert.equal(taken.status, 409);
    assert.equal(taken.data.error.code, 'EMAIL_TAKEN');
    assert.equal(taken.data.error.field, 'email');
  });

  test('바꾸면 { user }, 지금 기기는 그대로 · 다른 기기는 로그아웃, 새 이메일로 로그인', async function () {
    const res = await laptop.post('/api/account/email', { email: 'Haneul.New@Example.com', password: PEOPLE.haneul.password });
    assert.equal(res.status, 200);
    assert.equal(res.data.user.email, 'haneul.new@example.com');          // 소문자로 저장
    assert.equal(res.data.user.name, '김하늘');
    assert.equal((await laptop.get('/api/auth/me')).data.user.email, 'haneul.new@example.com');
    assert.equal((await phone.get('/api/auth/me')).data.user, null);
    const oldLogin = await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
    assert.equal(oldLogin.status, 401);
    const newLogin = await makeClient(server.base).post('/api/auth/login', { email: 'haneul.new@example.com', password: PEOPLE.haneul.password });
    assert.equal(newLogin.status, 200);
    const reuse = await makeClient(server.base).post('/api/auth/signup', { name: '김하늘', email: PEOPLE.haneul.email, password: 'sky12345', agreeTerms: true, agreePrivacy: true });
    assert.equal(reuse.status, 201);                                       // 예전 이메일은 다시 가입에 쓸 수 있음
  });

  test('비밀번호 확인은 비밀번호 바꾸기와 같은 제한(15분 10번)을 함께 쓴다', async function () {
    const client = await signedUpClient(server.base, PEOPLE.seojun);
    for (let i = 0; i < 5; i++) {
      assert.equal((await client.post('/api/account/email', { email: 'x' + i + '@example.com', password: 'nope1234' })).status, 400);
      assert.equal((await client.post('/api/account/password', { currentPassword: 'nope1234', newPassword: 'newpass123' })).status, 400);
    }
    const blocked = await client.post('/api/account/email', { email: 'y@example.com', password: PEOPLE.seojun.password });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.data.error.code, 'RATE_LIMITED');
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  });
});
