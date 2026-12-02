// 계정 설정: 마케팅 수신 동의 바꾸기(PATCH /api/account)와 이메일 바꾸기(POST /api/account/email) 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PEOPLE, makeClient, signedUpClient, startServer } from './helpers.js';

describe('마케팅 수신 동의', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('가입할 때 agreeMarketing을 안 보내면 false, true로 보내면 true', async function () {
    const plain = makeClient(server.base);
    const res = await plain.post('/api/auth/signup', { name: '박바다', email: 'bada@example.com', password: 'sea12345', agreeTerms: true, agreePrivacy: true });
    assert.equal(res.status, 201);
    assert.equal(res.data.user.marketing, false);
    const yes = makeClient(server.base);
    const res2 = await yes.post('/api/auth/signup', { name: '이서준', email: 'seojun@example.com', password: 'joon12345', agreeTerms: true, agreePrivacy: true, agreeMarketing: true });
    assert.equal(res2.data.user.marketing, true);
    assert.equal((await yes.get('/api/auth/me')).data.user.marketing, true);
    const login = await makeClient(server.base).post('/api/auth/login', { email: 'seojun@example.com', password: 'joon12345' });
    assert.equal(login.data.user.marketing, true);
  });

  test('PATCH /api/account { marketing }: 바꾼 시각과 기록을 agreements에 남긴다', async function () {
    const client = await signedUpClient(server.base, PEOPLE.haneul);   // agreeMarketing: false로 가입
    const signupAgreements = (await client.get('/api/account/export')).data.user.agreements;
    assert.equal(signupAgreements.marketing, null);
    assert.equal(typeof signupAgreements.marketingChangedAt, 'string');
    assert.deepEqual(signupAgreements.marketingHistory.map(function (item) {
      return item.on;
    }), [false]);

    const on = await client.patch('/api/account', { marketing: true });
    assert.equal(on.status, 200);
    assert.equal(on.data.user.marketing, true);
    assert.equal(on.data.user.name, '김하늘');                          // 보내지 않은 칸은 그대로
    const afterOn = (await client.get('/api/account/export')).data.user.agreements;
    assert.equal(typeof afterOn.marketing, 'string');                    // 동의한 시각
    assert.ok(afterOn.marketingChangedAt >= signupAgreements.marketingChangedAt);
    assert.deepEqual(afterOn.marketingHistory.map(function (item) {
      return item.on;
    }), [false, true]);
    assert.equal(afterOn.terms, signupAgreements.terms);                 // 필수 동의 기록은 그대로

    await client.patch('/api/account', { marketing: true });             // 같은 값: 기록이 늘지 않음
    assert.equal((await client.get('/api/account/export')).data.user.agreements.marketingHistory.length, 2);

    const both = await client.patch('/api/account', { name: '김하늘 새이름', marketing: false });
    assert.equal(both.data.user.name, '김하늘 새이름');
    assert.equal(both.data.user.marketing, false);
    const afterOff = (await client.get('/api/account/export')).data.user.agreements;
    assert.equal(afterOff.marketing, null);
    assert.equal(afterOff.marketingHistory.length, 3);
  });

  test('입력 검사: 바꿀 칸이 없거나 marketing이 true/false가 아니면 400 (아무것도 바꾸지 않음)', async function () {
    const client = makeClient(server.base);
    await client.post('/api/auth/login', { email: 'haneul@example.com', password: PEOPLE.haneul.password });
    const empty = await client.patch('/api/account', {});
    assert.equal(empty.status, 400);
    assert.equal(empty.data.error.code, 'INVALID_INPUT');
    const wrongType = await client.patch('/api/account', { name: '바뀌면 안 됨', marketing: 'yes' });
    assert.equal(wrongType.status, 400);
    assert.equal(wrongType.data.error.field, 'marketing');
    assert.equal((await client.get('/api/auth/me')).data.user.name, '김하늘 새이름');
    assert.equal((await makeClient(server.base).patch('/api/account', { marketing: true })).status, 401);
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
