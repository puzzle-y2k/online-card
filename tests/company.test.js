// 기업 일괄 등록: 직원 명함 만들기·주소 유지·비활성(410)·다시 활성·삭제 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PEOPLE, makeClient, sampleCard, saveCard, scriptJson, signedUpClient, startServer } from './helpers.js';

const COMPANY = { info: { name: '하늘상사', intro: '하늘을 닮은 회사', template: 'minimal', locks: ['company'] }, employees: [], inactive: [], generatedAt: '2026.11.30' };

// 직원 한 명의 공개 정보 (card_script.js의 employeeData와 같은 모양)
function employee(name, email, title) {
  return {
    key: email,
    public: { template: 'minimal', name: name, title: title, company: '하늘상사', intro: '하늘을 닮은 회사', phone: '010-0000-0000', email: email, updatedAt: '2026.11.30' }
  };
}

describe('기업 일괄 등록', function () {
  let server;
  let admin;
  let first;
  before(async function () {
    server = await startServer();
    admin = await signedUpClient(server.base, PEOPLE.haneul);
  });
  after(async function () {
    await server.stop();
  });

  test('처음 올리면 직원마다 주소를 만들고, 명함 페이지가 열린다', async function () {
    const people = [employee('박바다', 'bada@example.com', '영업팀 팀장'), employee('이서준', 'seojun@example.com', '개발팀'), employee('김하늘', 'haneul@example.com', '대표')];
    const res = await admin.put('/api/company', { company: COMPANY, people: people });
    assert.equal(res.status, 200);
    assert.equal(res.data.cards.length, 3);
    res.data.cards.forEach(function (item, index) {
      assert.equal(item.key, people[index].key);
      assert.match(item.slug, /^[a-z0-9]{7}$/);
      assert.equal(item.url, server.base + '/c/' + item.slug);
      assert.equal(item.active, true);
    });
    first = res.data.cards;
    const page = await makeClient(server.base).get('/c/' + first[0].slug);
    assert.equal(page.status, 200);
    const data = scriptJson(page.text, 'id="cardData"');
    assert.equal(data.kind, 'employee');
    assert.deepEqual(data.card, people[0].public);
    assert.ok((await makeClient(server.base).get('/sitemap.xml')).text.includes('/c/' + first[0].slug));
    const company = await admin.get('/api/company');
    assert.deepEqual(company.data.company, COMPANY);                 // 화면이 보낸 회사 정보 그대로
    assert.equal(company.data.cards.length, 3);
  });

  test('다시 올리면 같은 사람은 같은 주소, 빠진 사람은 비활성(410, 회사 이름만), 새 사람은 새 주소', async function () {
    const people = [employee('박바다', 'bada@example.com', '영업팀 부장'), employee('김하늘', 'haneul@example.com', '대표'), employee('최새봄', 'saebom@example.com', '디자인팀')];
    const res = await admin.put('/api/company', { company: COMPANY, people: people });
    assert.equal(res.status, 200);
    const byKey = {};
    res.data.cards.forEach(function (item) {
      byKey[item.key] = item;
    });
    assert.equal(byKey['bada@example.com'].slug, first[0].slug);     // 같은 사람 → 같은 주소 (이미 나눠 준 QR 그대로)
    assert.equal(byKey['haneul@example.com'].slug, first[2].slug);
    assert.notEqual(byKey['saebom@example.com'].slug, first[1].slug);
    assert.equal(byKey['seojun@example.com'].active, false);         // 명단에서 빠짐
    assert.equal(byKey['seojun@example.com'].slug, first[1].slug);
    assert.deepEqual(res.data.cards.slice(0, 3).map(function (item) {
      return item.key;
    }), people.map(function (person) {
      return person.key;
    }));                                                              // 올린 순서가 앞, 비활성은 뒤

    const updated = await makeClient(server.base).get('/c/' + first[0].slug);
    assert.match(updated.text, /영업팀 부장/);
    const gone = await makeClient(server.base).get('/c/' + first[1].slug);
    assert.equal(gone.status, 410);
    assert.deepEqual(scriptJson(gone.text, 'id="cardData"'), { status: 'inactive', company: '하늘상사' });
    assert.match(gone.text, /<meta name="robots" content="noindex">/);
    assert.ok(!gone.text.includes('seojun@example.com'));            // 연락처는 남지 않음
    assert.ok(!gone.text.includes('이서준'));
    const api = await makeClient(server.base).get('/api/public/cards/' + first[1].slug);
    assert.equal(api.status, 410);
    assert.equal(api.data.status, 'inactive');
    assert.equal(api.data.company, '하늘상사');
    assert.ok(!(await makeClient(server.base).get('/sitemap.xml')).text.includes('/c/' + first[1].slug));
  });

  test('빠졌던 사람이 다시 들어오면 같은 주소로 다시 활성', async function () {
    const people = [employee('이서준', 'seojun@example.com', '개발팀 리드')];
    const res = await admin.put('/api/company', { company: COMPANY, people: people });
    assert.equal(res.data.cards[0].slug, first[1].slug);
    assert.equal(res.data.cards[0].active, true);
    const page = await makeClient(server.base).get('/c/' + first[1].slug);
    assert.equal(page.status, 200);
    assert.match(page.text, /개발팀 리드/);
  });

  test('직원 명함은 개인 명함 목록·20장 제한·통계에 들어가지 않는다', async function () {
    assert.deepEqual((await admin.get('/api/cards')).data.cards, []);
    assert.deepEqual((await admin.get('/api/stats')).data.cards, {});
    assert.equal((await saveCard(admin, sampleCard())).status, 201);
  });

  test('입력 검사: 중복·빈 이름·500명 초과·회사 정보 없음', async function () {
    const dup = await admin.put('/api/company', { company: COMPANY, people: [employee('가', 'a@example.com', ''), employee('나', 'a@example.com', '')] });
    assert.equal(dup.status, 400);
    assert.equal(dup.data.error.field, 'people');
    const noName = await admin.put('/api/company', { company: COMPANY, people: [{ key: 'k1', public: { name: ' ' } }] });
    assert.equal(noName.status, 400);
    const many = [];
    for (let i = 0; i < 501; i++) many.push({ key: 'k' + i, public: { name: '직원' + i } });
    const tooMany = await admin.put('/api/company', { company: COMPANY, people: many });
    assert.equal(tooMany.status, 413);
    assert.equal(tooMany.data.error.code, 'TOO_MANY_PEOPLE');
    assert.equal((await admin.put('/api/company', { people: [] })).status, 400);
    assert.equal((await makeClient(server.base).put('/api/company', { company: COMPANY, people: [] })).status, 401);
  });

  test('남의 회사 정보는 보이지 않는다', async function () {
    const other = await signedUpClient(server.base, PEOPLE.bada);
    assert.deepEqual((await other.get('/api/company')).data, { company: null, cards: [] });
  });

  test('기업 정보를 지우면 204, 회사 정보는 null, 직원 명함은 모두 비활성(410)', async function () {
    const res = await admin.del('/api/company');
    assert.equal(res.status, 204);
    const after = await admin.get('/api/company');
    assert.equal(after.data.company, null);
    assert.ok(after.data.cards.length > 0);
    after.data.cards.forEach(function (item) {
      assert.equal(item.active, false);
    });
    assert.equal((await makeClient(server.base).get('/c/' + first[0].slug)).status, 410);
  });
});
