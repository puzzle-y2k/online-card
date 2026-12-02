// 명함 저장·목록·삭제, 남의 명함 막기, 20장 제한, 주소(slug) 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PEOPLE, makeClient, newId, publicOf, sampleCard, saveCard, signedUpClient, startServer } from './helpers.js';

describe('명함 저장과 목록', function () {
  let server;
  let haneul;
  let bada;
  before(async function () {
    server = await startServer();
    haneul = await signedUpClient(server.base, PEOPLE.haneul);
    bada = await signedUpClient(server.base, PEOPLE.bada);
  });
  after(async function () {
    await server.stop();
  });

  test('처음 저장하면 201과 서버가 정한 7자 주소, 고쳐도 주소는 그대로', async function () {
    const card = sampleCard({ slug: 'my-own-slug' });             // 화면이 보낸 slug는 무시
    const first = await saveCard(haneul, card);
    assert.equal(first.status, 201);
    assert.match(first.data.card.slug, /^[a-z0-9]{7}$/);
    assert.equal(first.data.card.name, '김하늘');
    assert.deepEqual(first.data.card.consents, card.consents);    // 화면의 명함 객체를 그대로 보관
    const slug = first.data.card.slug;

    const edited = Object.assign({}, card, { title: '아트 디렉터', slug: 'changed' });
    const second = await saveCard(haneul, edited);
    assert.equal(second.status, 200);
    assert.equal(second.data.card.slug, slug);                     // 정보를 고쳐도 주소·QR은 그대로
    assert.equal(second.data.card.title, '아트 디렉터');
    const page = await haneul.get('/c/' + slug);
    assert.equal(page.status, 200);
    assert.match(page.text, /아트 디렉터/);
  });

  test('목록은 최근에 만든 명함이 앞, 각 명함에 slug', async function () {
    const older = sampleCard({ name: '김하늘 A' });
    const newer = sampleCard({ name: '김하늘 B' });
    await saveCard(haneul, older);
    await saveCard(haneul, newer);
    const res = await haneul.get('/api/cards');
    assert.equal(res.status, 200);
    const names = res.data.cards.map(function (card) {
      return card.name;
    });
    assert.ok(names.indexOf('김하늘 B') < names.indexOf('김하늘 A'));
    res.data.cards.forEach(function (card) {
      assert.match(card.slug, /^[a-z0-9-]{3,30}$/);
    });
  });

  test('입력 검사: id·이름·공개 정보·크기', async function () {
    const card = sampleCard();
    const wrongId = await haneul.put('/api/cards/' + card.id, { card: Object.assign({}, card, { id: 'other123' }), public: publicOf(card) });
    assert.equal(wrongId.status, 400);
    assert.equal(wrongId.data.error.field, 'card');
    const badId = await haneul.put('/api/cards/BAD_ID!', { card: Object.assign({}, card, { id: 'BAD_ID!' }), public: publicOf(card) });
    assert.equal(badId.status, 400);
    const noName = await haneul.put('/api/cards/' + card.id, { card: Object.assign({}, card, { name: ' ' }), public: publicOf(card) });
    assert.equal(noName.data.error.field, 'name');
    const noPublic = await haneul.put('/api/cards/' + card.id, { card: card });
    assert.equal(noPublic.data.error.field, 'public');
    const big = sampleCard({ intro: '가'.repeat(30000) });          // UTF-8로 90KB → 64KB 넘음
    const tooBig = await saveCard(haneul, big);
    assert.equal(tooBig.status, 413);
    assert.equal(tooBig.data.error.code, 'CARD_TOO_LARGE');
    const notLoggedIn = await saveCard(makeClient(server.base), sampleCard());
    assert.equal(notLoggedIn.status, 401);
    const noCsrf = await haneul.request('PUT', '/api/cards/' + card.id, { json: { card: card, public: publicOf(card) }, csrf: false });
    assert.equal(noCsrf.status, 403);
  });

  test('남의 명함은 보이지도, 고치거나 지우지도 못한다 (404)', async function () {
    const card = sampleCard({ name: '김하늘 비밀' });
    const saved = await saveCard(haneul, card);
    const list = await bada.get('/api/cards');
    assert.ok(!list.data.cards.some(function (item) {
      return item.id === card.id;
    }));
    const hijack = await saveCard(bada, Object.assign({}, card, { name: '박바다' }));
    assert.equal(hijack.status, 404);
    assert.equal((await bada.del('/api/cards/' + card.id)).status, 404);
    assert.equal((await bada.patch('/api/cards/' + card.id + '/slug', { slug: 'bada-took' })).status, 404);
    const page = await makeClient(server.base).get('/c/' + saved.data.card.slug);
    assert.match(page.text, /김하늘 비밀/);                          // 그대로 김하늘의 명함
  });

  test('지우면 204, 목록과 공개 페이지에서 사라진다', async function () {
    const card = sampleCard({ name: '지울 명함' });
    const slug = (await saveCard(haneul, card)).data.card.slug;
    const res = await haneul.del('/api/cards/' + card.id);
    assert.equal(res.status, 204);
    assert.ok(!(await haneul.get('/api/cards')).data.cards.some(function (item) {
      return item.id === card.id;
    }));
    assert.equal((await haneul.get('/c/' + slug)).status, 404);
    assert.equal((await haneul.del('/api/cards/' + card.id)).status, 404);
  });
});

describe('명함 판 번호(rev)와 다른 기기의 덮어쓰기 막기 (P1)', function () {
  let server;
  let laptop;
  let phone;
  before(async function () {
    server = await startServer();
    laptop = await signedUpClient(server.base, PEOPLE.bada);
    phone = makeClient(server.base);
    await phone.post('/api/auth/login', { email: PEOPLE.bada.email, password: PEOPLE.bada.password });
  });
  after(async function () {
    await server.stop();
  });

  test('처음 저장하면 rev 1, 고칠 때마다 1씩, 목록에도 rev (화면이 보낸 rev는 무시)', async function () {
    const card = sampleCard({ name: '박바다', rev: 99 });
    const first = await laptop.put('/api/cards/' + card.id, { card: card, public: publicOf(card), baseRev: 7 }); // 새 명함은 baseRev 무시
    assert.equal(first.status, 201);
    assert.equal(first.data.card.rev, 1);
    const second = await laptop.put('/api/cards/' + card.id, { card: Object.assign({}, card, { title: '바다 사진작가' }), public: publicOf(card), baseRev: 1 });
    assert.equal(second.status, 200);
    assert.equal(second.data.card.rev, 2);
    const list = await phone.get('/api/cards');
    assert.equal(list.data.cards.find(function (item) {
      return item.id === card.id;
    }).rev, 2);
  });

  test('다른 기기가 먼저 고쳤으면 409 CARD_CONFLICT + 서버의 최신 명함, 덮어쓰지 않음', async function () {
    const card = sampleCard({ name: '박바다', intro: '처음 소개' });
    const created = (await saveCard(laptop, card)).data.card;           // rev 1
    const onLaptop = Object.assign({}, created, { intro: '노트북에서 고친 소개' });
    const fromLaptop = await laptop.put('/api/cards/' + card.id, { card: onLaptop, public: publicOf(onLaptop), baseRev: created.rev });
    assert.equal(fromLaptop.data.card.rev, 2);

    const onPhone = Object.assign({}, created, { showPhone: false });   // 휴대폰은 아직 rev 1을 들고 있음
    const stale = await phone.put('/api/cards/' + card.id, { card: onPhone, public: publicOf(onPhone), baseRev: created.rev });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.error.code, 'CARD_CONFLICT');
    assert.equal(stale.data.error.message, '다른 기기에서 먼저 고친 내용이 있어요.');
    assert.equal(stale.data.card.rev, 2);                               // 지금 서버에 있는 명함
    assert.equal(stale.data.card.slug, created.slug);
    assert.equal(stale.data.card.intro, '노트북에서 고친 소개');
    const page = await makeClient(server.base).get('/api/public/cards/' + created.slug);
    assert.equal(page.data.card.intro, '노트북에서 고친 소개');         // 노트북에서 고친 내용이 그대로

    const retry = Object.assign({}, stale.data.card, { showPhone: false });  // 최신본에 다시 적용해서 저장
    const ok = await phone.put('/api/cards/' + card.id, { card: retry, public: publicOf(retry), baseRev: stale.data.card.rev });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.card.rev, 3);
    assert.equal(ok.data.card.intro, '노트북에서 고친 소개');
  });

  test('baseRev가 없거나 숫자가 아니면(옛 화면) 그대로 저장', async function () {
    const card = sampleCard({ name: '박바다 옛 화면' });
    await saveCard(laptop, card);
    await saveCard(laptop, card);                                         // rev 2
    const noBase = await phone.put('/api/cards/' + card.id, { card: card, public: publicOf(card) });
    assert.equal(noBase.status, 200);
    assert.equal(noBase.data.card.rev, 3);
    const textBase = await phone.put('/api/cards/' + card.id, { card: card, public: publicOf(card), baseRev: '1' });
    assert.equal(textBase.status, 200);
    assert.equal(textBase.data.card.rev, 4);
  });

  test('주소 바꾸기는 판 번호를 올리지 않음 (주소는 서버가 관리)', async function () {
    const card = sampleCard({ name: '박바다 주소' });
    const created = (await saveCard(laptop, card)).data.card;
    await laptop.patch('/api/cards/' + card.id + '/slug', { slug: 'bada-park-rev' });
    const after = await laptop.put('/api/cards/' + card.id, { card: created, public: publicOf(created), baseRev: 1 });
    assert.equal(after.status, 200);
    assert.equal(after.data.card.slug, 'bada-park-rev');
    assert.equal(after.data.card.rev, 2);
  });
});

describe('명함 20장 제한', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('21번째 새 명함은 409 CARD_LIMIT, 고치기는 계속 된다', async function () {
    const client = await signedUpClient(server.base, PEOPLE.seojun);
    const cards = [];
    for (let i = 0; i < 20; i++) {
      const card = sampleCard({ name: '이서준 ' + i });
      cards.push(card);
      assert.equal((await saveCard(client, card)).status, 201);
    }
    const extra = await saveCard(client, sampleCard({ name: '이서준 21' }));
    assert.equal(extra.status, 409);
    assert.equal(extra.data.error.code, 'CARD_LIMIT');
    assert.equal((await saveCard(client, Object.assign({}, cards[0], { title: '개발자' }))).status, 200);
    await client.del('/api/cards/' + cards[1].id);
    assert.equal((await saveCard(client, sampleCard({ name: '이서준 새 명함' }))).status, 201);
    const other = await signedUpClient(server.base, PEOPLE.bada);
    assert.equal((await saveCard(other, sampleCard())).status, 201); // 장수는 사람마다 따로 셈
  });
});

describe('명함 주소 직접 정하기', function () {
  let server;
  let haneul;
  let bada;
  let card;
  let generated;
  before(async function () {
    server = await startServer();
    haneul = await signedUpClient(server.base, PEOPLE.haneul);
    bada = await signedUpClient(server.base, PEOPLE.bada);
    card = sampleCard();
    generated = (await saveCard(haneul, card)).data.card.slug;
  });
  after(async function () {
    await server.stop();
  });

  test('규칙에 맞지 않거나 예약된 낱말은 400 SLUG_INVALID', async function () {
    for (const slug of ['ab', '-abc', 'abc-', 'kim haneul', 'kim_haneul', 'a'.repeat(31), '김하늘', '']) {
      const res = await haneul.patch('/api/cards/' + card.id + '/slug', { slug: slug });
      assert.equal(res.status, 400, slug);
      assert.equal(res.data.error.code, 'SLUG_INVALID');
      assert.equal(res.data.error.field, 'slug');
    }
    for (const slug of ['admin', 'api', 'login', 'policy']) {
      const res = await haneul.patch('/api/cards/' + card.id + '/slug', { slug: slug });
      assert.equal(res.status, 400, slug);
      assert.equal(res.data.error.code, 'SLUG_INVALID');
    }
  });

  test('주소를 바꾸면 { slug, url }, 옛 주소는 ?src=까지 그대로 301로 안내', async function () {
    const res = await haneul.patch('/api/cards/' + card.id + '/slug', { slug: ' Kim-Haneul ' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { slug: 'kim-haneul', url: server.base + '/c/kim-haneul' });
    const old = await makeClient(server.base).get('/c/' + generated + '?src=qr');
    assert.equal(old.status, 301);
    assert.equal(old.headers.get('location'), '/c/kim-haneul?src=qr');
    assert.equal(old.headers.get('cache-control'), 'no-store');    // 되돌릴 수도 있어서 브라우저가 저장하지 않게
    assert.equal((await makeClient(server.base).get('/c/kim-haneul')).status, 200);
    const upper = await makeClient(server.base).get('/c/KIM-HANEUL?src=qr');
    assert.equal(upper.status, 301);
    assert.equal(upper.headers.get('location'), '/c/kim-haneul?src=qr');
    const list = await haneul.get('/api/cards');
    assert.equal(list.data.cards.find(function (item) {
      return item.id === card.id;
    }).slug, 'kim-haneul');
    const api = await makeClient(server.base).get('/api/public/cards/' + generated);
    assert.equal(api.status, 200);
    assert.equal(api.data.slug, 'kim-haneul');                     // 옛 주소로 물어봐도 지금 주소를 알려 줌
  });

  test('다른 명함이 쓰는 주소·옛 주소는 409 SLUG_TAKEN', async function () {
    const badaCard = sampleCard({ name: '박바다' });
    await saveCard(bada, badaCard);
    const taken = await bada.patch('/api/cards/' + badaCard.id + '/slug', { slug: 'kim-haneul' });
    assert.equal(taken.status, 409);
    assert.deepEqual(taken.data.error, { code: 'SLUG_TAKEN', message: '이미 다른 명함이 쓰고 있는 주소예요. 다른 주소를 입력해 주세요.', field: 'slug' });
    const oldOne = await bada.patch('/api/cards/' + badaCard.id + '/slug', { slug: generated });
    assert.equal(oldOne.status, 409);                              // 김하늘의 옛 주소도 계속 김하늘 것
    const mine = sampleCard({ name: '김하늘 둘째' });
    await saveCard(haneul, mine);
    assert.equal((await haneul.patch('/api/cards/' + mine.id + '/slug', { slug: 'kim-haneul' })).status, 409); // 내 다른 명함도 못 가져감
  });

  test('옛 주소로 되돌리면 그 주소가 다시 지금 주소가 된다', async function () {
    const res = await haneul.patch('/api/cards/' + card.id + '/slug', { slug: generated });
    assert.equal(res.status, 200);
    assert.equal(res.data.slug, generated);
    assert.equal((await makeClient(server.base).get('/c/' + generated)).status, 200);
    const back = await makeClient(server.base).get('/c/kim-haneul');
    assert.equal(back.status, 301);
    assert.equal(back.headers.get('location'), '/c/' + generated);
    const same = await haneul.patch('/api/cards/' + card.id + '/slug', { slug: generated });
    assert.equal(same.status, 200);                                // 같은 주소로 바꾸면 그대로
  });

  test('지운 명함의 주소는 남이 못 쓰고, 주인은 다른 명함에 다시 쓸 수 있다', async function () {
    const temp = sampleCard({ name: '김하늘 임시' });
    await saveCard(haneul, temp);
    assert.equal((await haneul.patch('/api/cards/' + temp.id + '/slug', { slug: 'haneul-temp' })).status, 200);
    await haneul.del('/api/cards/' + temp.id);
    assert.equal((await makeClient(server.base).get('/c/haneul-temp')).status, 404);
    const badaCard = sampleCard({ id: newId(), name: '박바다 둘째' });
    await saveCard(bada, badaCard);
    assert.equal((await bada.patch('/api/cards/' + badaCard.id + '/slug', { slug: 'haneul-temp' })).status, 409);
    const again = sampleCard({ name: '김하늘 다시' });
    await saveCard(haneul, again);
    assert.equal((await haneul.patch('/api/cards/' + again.id + '/slug', { slug: 'haneul-temp' })).status, 200);
    assert.equal((await makeClient(server.base).get('/c/haneul-temp')).status, 200);
  });
});
