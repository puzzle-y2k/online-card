// 내 정보 내려받기(export)와 회원 탈퇴(모든 데이터 삭제) 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PEOPLE, makeClient, newId, publicOf, sampleCard, saveCard, seoulToday, signedUpClient, startServer } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

describe('내 정보 내려받기와 탈퇴', function () {
  let server;
  let haneul;
  let bada;
  let card;
  let slug;
  let fileId;
  let employeeSlug;
  let badaSlug;

  before(async function () {
    server = await startServer();
    haneul = await signedUpClient(server.base, PEOPLE.haneul, { headers: { 'User-Agent': 'Mozilla/5.0 Haneul' } });
    bada = await signedUpClient(server.base, PEOPLE.bada);
    fileId = newId();
    await haneul.request('PUT', '/api/files/' + fileId, { body: PNG, headers: { 'X-File-Name': encodeURIComponent('작품.png') } });
    card = sampleCard({ portfolio: [{ kind: 'file', id: fileId, name: '작품.png', size: PNG.length }] });
    slug = (await saveCard(haneul, card)).data.card.slug;
    await haneul.patch('/api/cards/' + card.id + '/slug', { slug: 'haneul-kim' });
    const visitor = makeClient(server.base, { headers: { 'User-Agent': 'Mozilla/5.0 Visitor' } });
    await visitor.request('POST', '/api/public/cards/haneul-kim/events', { json: { type: 'view', src: 'qr' }, csrf: false });
    const company = await haneul.put('/api/company', {
      company: { info: { name: '하늘상사' } },
      people: [{ key: 'seojun@example.com', public: { name: '이서준', company: '하늘상사', email: 'seojun@example.com' } }]
    });
    employeeSlug = company.data.cards[0].slug;
    badaSlug = (await saveCard(bada, sampleCard({ name: '박바다', email: 'bada@example.com' }))).data.card.slug;
  });
  after(async function () {
    await server.stop();
  });

  test('내보내기: 첨부 파일로, 회원·명함·기업·통계·파일 목록 (비밀번호 해시는 없음)', async function () {
    const res = await haneul.get('/api/account/export');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="online-card-export-\d{4}-\d{2}-\d{2}\.json"$/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const data = res.data;
    assert.equal(data.user.email, 'haneul@example.com');
    assert.equal(typeof data.user.agreements.terms, 'string');
    assert.equal(data.user.agreements.marketing, undefined);          // 소식 받기 동의는 받지 않음
    assert.equal(data.cards.length, 1);
    assert.equal(data.cards[0].card.id, card.id);
    assert.equal(data.cards[0].card.slug, 'haneul-kim');
    assert.deepEqual(data.cards[0].public, publicOf(card));
    assert.equal(data.cards[0].url, server.base + '/c/haneul-kim');
    assert.deepEqual(data.cards[0].oldSlugs, [slug]);
    assert.equal(data.company.company.info.name, '하늘상사');
    assert.equal(data.company.employees[0].key, 'seojun@example.com');
    assert.equal(data.stats[card.id][seoulToday()].qr, 1);
    assert.deepEqual(data.files.map(function (file) {
      return [file.id, file.name, file.size];
    }), [[fileId, '작품.png', PNG.length]]);
    assert.ok(!res.text.includes('scrypt$'));
    assert.ok(!JSON.stringify(Object.keys(data.user)).includes('password'));
    assert.equal((await makeClient(server.base).get('/api/account/export')).status, 401);
  });

  test('탈퇴: 비밀번호가 틀리면 400 WRONG_PASSWORD, 아무것도 지우지 않음', async function () {
    const res = await haneul.del('/api/account', { password: 'wrong1234' });
    assert.equal(res.status, 400);
    assert.equal(res.data.error.code, 'WRONG_PASSWORD');
    assert.equal(res.data.error.field, 'password');
    assert.equal((await makeClient(server.base).get('/c/haneul-kim')).status, 200);
    const noCsrf = await haneul.request('DELETE', '/api/account', { json: { password: PEOPLE.haneul.password }, csrf: false });
    assert.equal(noCsrf.status, 403);
  });

  test('탈퇴하면 204, 명함·주소·파일(디스크까지)·기업 명함·통계·세션이 모두 사라진다', async function () {
    const res = await haneul.del('/api/account', { password: PEOPLE.haneul.password });
    assert.equal(res.status, 204);
    assert.match(res.setCookies[0], /^oc_sid=;.*Max-Age=0/);
    assert.equal((await haneul.get('/api/auth/me')).data.user, null);
    const relogin = await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
    assert.equal(relogin.status, 401);
    assert.equal((await makeClient(server.base).get('/c/haneul-kim')).status, 404);
    assert.equal((await makeClient(server.base).get('/c/' + slug)).status, 404);           // 옛 주소도 안내하지 않음
    assert.equal((await makeClient(server.base).get('/c/' + employeeSlug)).status, 404);   // 직원 명함도 삭제 (비활성이 아니라)
    assert.equal((await makeClient(server.base).get('/api/files/' + fileId)).status, 404);
    assert.ok(!fs.existsSync(path.join(server.dataDir, 'files', fileId)));
    const taken = await bada.patch('/api/cards/' + (await bada.get('/api/cards')).data.cards[0].id + '/slug', { slug: 'haneul-kim' });
    assert.equal(taken.status, 409);                                // 탈퇴한 사람의 주소는 아무도 다시 못 씀 (옛 QR이 남의 명함을 열지 않게)
    assert.equal((await makeClient(server.base).get('/c/' + badaSlug)).status, 200); // 다른 사람의 데이터는 그대로

    const dataDir = server.dataDir;
    await server.stop({ keepData: true });                          // 저장된 파일에도 남지 않았는지 확인
    const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
    const text = JSON.stringify(db);
    assert.ok(!text.includes('haneul@example.com'));
    assert.ok(!text.includes('seojun@example.com'));
    assert.ok(!text.includes('김하늘'));
    assert.ok(!text.includes(card.id));
    assert.equal(Object.values(db.users).length, 1);                // 박바다만 남음
    assert.equal(Object.values(db.sessions).every(function (session) {
      return session.userId === bada.user.id;
    }), true);
    assert.deepEqual(Object.keys(db.files), []);
    assert.deepEqual(Object.keys(db.companies), []);
    assert.deepEqual(Object.keys(db.stats), []);
    assert.equal(db.slugs['haneul-kim'], undefined);                // 지금 쓰는 주소 표에서 빠지고
    assert.equal(db.retired['haneul-kim'], '-');                    // 지운 주소 표에 주인 없이('-') 짧게 남음 (누구 주소였는지도 남기지 않음)
    assert.equal(db.retired[slug], '-');
    server = await startServer({}, { dataDir: dataDir });           // after()에서 끌 수 있게 다시 켬
  });
});
