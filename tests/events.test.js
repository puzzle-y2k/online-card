// 조회·클릭 기록(events)과 통계(stats) 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { classifyView, isBot } from '../server/stats.js';
import { PEOPLE, makeClient, sampleCard, saveCard, seoulToday, signedUpClient, startServer } from './helpers.js';

const ALL_KEYS = ['views', 'qr', 'link', 'search', 'ai', 'saves', 'call', 'sms', 'email', 'sns', 'works'];
let visitorNumber = 0;

// 서로 다른 방문자 (브라우저 정보가 다르면 다른 사람으로 셈)
function visitor(base) {
  visitorNumber++;
  return makeClient(base, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) Safari/605.1 Tester-' + visitorNumber } });
}

// 기록 보내기 (X-Requested-With 없이, 공개 페이지처럼)
function track(client, slug, body, headers) {
  return client.request('POST', '/api/public/cards/' + slug + '/events', { json: body, csrf: false, headers: headers || {} });
}

describe('들어온 길 나누기 (classifyView, isBot)', function () {
  test('qr · ai · search · link', function () {
    assert.equal(classifyView('qr', 'https://www.google.com/'), 'qr');
    assert.equal(classifyView('QR', ''), 'qr');
    assert.equal(classifyView('chatgpt.com', ''), 'ai');            // ChatGPT가 붙이는 utm_source
    assert.equal(classifyView('perplexity', ''), 'ai');
    assert.equal(classifyView('', 'https://chat.openai.com/c/abc'), 'ai');
    assert.equal(classifyView('', 'https://chatgpt.com/'), 'ai');
    assert.equal(classifyView('', 'https://www.perplexity.ai/search'), 'ai');
    assert.equal(classifyView('', 'https://claude.ai/'), 'ai');
    assert.equal(classifyView('', 'https://gemini.google.com/app'), 'ai'); // google.com이지만 AI
    assert.equal(classifyView('', 'https://copilot.microsoft.com/'), 'ai');
    assert.equal(classifyView('', 'https://www.google.com/'), 'search');
    assert.equal(classifyView('', 'https://www.google.co.kr/search?q=x'), 'search');
    assert.equal(classifyView('', 'https://m.search.naver.com/search.naver?query=x'), 'search');
    assert.equal(classifyView('', 'https://search.daum.net/search?q=x'), 'search');
    assert.equal(classifyView('', 'https://www.bing.com/'), 'search');
    assert.equal(classifyView('', 'https://duckduckgo.com/'), 'search');
    assert.equal(classifyView('', 'https://search.yahoo.co.jp/'), 'search');
    assert.equal(classifyView('', ''), 'link');
    assert.equal(classifyView('kakao', 'https://example.com/blog'), 'link');
    assert.equal(classifyView('', 'https://notgoogle.com/'), 'link');
    assert.equal(classifyView('', 'not a url'), 'link');
  });

  test('봇·미리보기·헤드리스 브라우저는 사람이 아님', function () {
    ['Googlebot/2.1', 'Mozilla/5.0 (compatible; bingbot/2.0)', 'facebookexternalhit/1.1;kakaotalk-scrap/1.0', 'Mozilla/5.0 HeadlessChrome/120.0',
      'Slackbot-LinkExpanding', 'Mozilla/5.0 (compatible; Yahoo! Slurp)', 'Twitterbot preview', 'some-crawler', 'spider', ''].forEach(function (ua) {
      assert.equal(isBot(ua), true, ua);
    });
    assert.equal(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1'), false);
  });
});

describe('기록과 통계', function () {
  let server;
  let owner;
  let card;
  let slug;
  before(async function () {
    server = await startServer();
    owner = await signedUpClient(server.base, PEOPLE.haneul, { headers: { 'User-Agent': 'Mozilla/5.0 Owner' } });
    card = sampleCard();
    slug = (await saveCard(owner, card)).data.card.slug;
  });
  after(async function () {
    await server.stop();
  });

  // 지금 내 통계에서 오늘 이 명함의 숫자
  async function todayCounts(client, cardId) {
    const res = await client.get('/api/stats?days=7');
    return res.data.cards[cardId][seoulToday()] || null;
  }

  test('조회는 views와 들어온 길(qr·link·search·ai)을 함께 올린다', async function () {
    const cases = [
      [{ src: 'qr' }, 'qr'],
      [{ src: 'qr', ref: 'https://www.google.com/' }, 'qr'],
      [{ ref: 'https://www.google.co.kr/' }, 'search'],
      [{ ref: 'https://search.naver.com/search.naver?query=김하늘' }, 'search'],
      [{ src: 'chatgpt.com' }, 'ai'],
      [{ ref: 'https://www.perplexity.ai/' }, 'ai'],
      [{}, 'link'],
      [{ ref: 'https://blog.example.com/post' }, 'link']
    ];
    for (const item of cases) {
      const res = await track(visitor(server.base), slug, Object.assign({ type: 'view' }, item[0]));
      assert.equal(res.status, 204);
    }
    const counts = await todayCounts(owner, card.id);
    assert.deepEqual(Object.keys(counts).sort(), ALL_KEYS.slice().sort()); // 11가지 항목이 모두 있음
    assert.equal(counts.views, 8);
    assert.equal(counts.qr, 2);
    assert.equal(counts.search, 2);
    assert.equal(counts.ai, 2);
    assert.equal(counts.link, 2);
    assert.equal(counts.call, 0);
  });

  test('같은 사람이 30분 안에 같은 일을 또 하면 한 번만, 다른 일은 따로 셈', async function () {
    const person = visitor(server.base);
    await track(person, slug, { type: 'view', src: 'qr' });
    await track(person, slug, { type: 'view', src: 'qr' });
    await track(person, slug, { type: 'view' });
    await track(person, slug, { type: 'call' });
    await track(person, slug, { type: 'call' });
    await track(person, slug, { type: 'saves' });
    const counts = await todayCounts(owner, card.id);
    assert.equal(counts.views, 9);
    assert.equal(counts.qr, 3);
    assert.equal(counts.call, 1);
    assert.equal(counts.saves, 1);
  });

  test('주인·봇·다른 사이트·이상한 기록은 세지 않는다 (그래도 늘 204)', async function () {
    const before = await todayCounts(owner, card.id);
    assert.equal((await track(owner, slug, { type: 'view' })).status, 204);           // 주인 (로그인 쿠키)
    await track(makeClient(server.base, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' } }), slug, { type: 'view' });
    await track(makeClient(server.base, { headers: { 'User-Agent': 'facebookexternalhit/1.1;kakaotalk-scrap/1.0' } }), slug, { type: 'view' });
    await track(makeClient(server.base, { headers: { 'User-Agent': 'Mozilla/5.0 HeadlessChrome/131.0' } }), slug, { type: 'view' });
    await track(makeClient(server.base, { headers: { 'User-Agent': '' } }), slug, { type: 'view' });
    await track(visitor(server.base), slug, { type: 'view' }, { Origin: 'https://evil.example.com' }); // 다른 사이트가 부풀리기
    await track(visitor(server.base), slug, { type: 'hack' });
    await track(visitor(server.base), slug, { type: 'views' });
    assert.equal((await track(visitor(server.base), 'nothing1', { type: 'view' })).status, 204);
    const broken = await visitor(server.base).request('POST', '/api/public/cards/' + slug + '/events', { body: '{not json', csrf: false, headers: { 'Content-Type': 'application/json' } });
    assert.equal(broken.status, 204);
    const after = await todayCounts(owner, card.id);
    assert.deepEqual(after, before);
    const same = await track(visitor(server.base), slug, { type: 'email' }, { Origin: server.base }); // 우리 페이지에서 온 기록은 셈
    assert.equal(same.status, 204);
    assert.equal((await todayCounts(owner, card.id)).email, 1);
  });

  test('주소를 바꾼 뒤 옛 주소로 온 기록도 같은 명함에 센다', async function () {
    const old = slug;
    await owner.patch('/api/cards/' + card.id + '/slug', { slug: 'haneul-stats' });
    await track(visitor(server.base), old, { type: 'sns' });
    await track(visitor(server.base), 'haneul-stats', { type: 'sns' });
    assert.equal((await todayCounts(owner, card.id)).sns, 2);
  });

  test('통계 모양: from·to(한국 날짜), 기록 없는 날은 빠짐, 내 개인 명함만', async function () {
    const empty = sampleCard({ name: '김하늘 새 명함' });
    await saveCard(owner, empty);
    const res = await owner.get('/api/stats?days=7');
    assert.equal(res.status, 200);
    assert.equal(res.data.to, seoulToday());
    const from = new Date(Date.parse(res.data.to + 'T00:00:00Z') - 6 * 86400000).toISOString().slice(0, 10);
    assert.equal(res.data.from, from);
    assert.deepEqual(Object.keys(res.data.cards[card.id]), [seoulToday()]);
    assert.deepEqual(res.data.cards[empty.id], {});
    assert.equal((await owner.get('/api/stats?days=9999')).data.from, new Date(Date.parse(seoulToday() + 'T00:00:00Z') - 364 * 86400000).toISOString().slice(0, 10));
    assert.equal((await owner.get('/api/stats')).data.from, new Date(Date.parse(seoulToday() + 'T00:00:00Z') - 89 * 86400000).toISOString().slice(0, 10));
    const other = await signedUpClient(server.base, PEOPLE.bada);
    assert.deepEqual((await other.get('/api/stats')).data.cards, {});
    assert.equal((await makeClient(server.base).get('/api/stats')).status, 401);
  });
});

describe('브라우저 정보를 바꿔 가며 부풀리기 막기 (SEC-04, TRUST_PROXY=1로 IP 흉내)', function () {
  let server;
  before(async function () {
    server = await startServer({ TRUST_PROXY: '1' });
  });
  after(async function () {
    await server.stop();
  });

  test('한 IP는 명함 하나에 하루 동안 항목마다 20번까지만, 다른 IP·다른 명함은 따로 셈', async function () {
    const owner = await signedUpClient(server.base, PEOPLE.haneul);
    const card = sampleCard();
    const other = sampleCard({ name: '김하늘 둘째' });
    const slug = (await saveCard(owner, card)).data.card.slug;
    const otherSlug = (await saveCard(owner, other)).data.card.slug;
    function fromIp(ip, i) {                                              // 같은 IP, 매번 다른 브라우저 정보
      return makeClient(server.base, { headers: { 'X-Forwarded-For': ip, 'User-Agent': 'Mozilla/5.0 Rotating build ' + i } });
    }
    for (let i = 0; i < 30; i++) {
      await track(fromIp('198.51.100.7', i), slug, { type: 'view', src: 'chatgpt.com' });
      await track(fromIp('198.51.100.7', i), slug, { type: 'call' });
    }
    for (let i = 0; i < 3; i++) {
      await track(fromIp('198.51.100.8', i), slug, { type: 'view' });    // 다른 IP
      await track(fromIp('198.51.100.7', 100 + i), otherSlug, { type: 'view' }); // 같은 IP, 다른 명함
    }
    const stats = (await owner.get('/api/stats?days=1')).data.cards;
    const today = stats[card.id][seoulToday()];
    assert.equal(today.views, 23);                                        // 20(첫 IP) + 3(다른 IP)
    assert.equal(today.ai, 20);
    assert.equal(today.call, 20);
    assert.equal(stats[other.id][seoulToday()].views, 3);
  });
});

describe('기록 횟수 제한', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('한 IP에서 1분에 120번까지만 센다 (명함 여러 장에 나눠 보내도)', async function () {
    const owner = await signedUpClient(server.base, PEOPLE.seojun);
    const cards = [];
    for (let i = 0; i < 7; i++) {
      const card = sampleCard({ name: '이서준 ' + i });
      cards.push({ id: card.id, slug: (await saveCard(owner, card)).data.card.slug });
    }
    for (let i = 0; i < 125; i++) {                                     // 명함마다 18번 정도 → 하루 20번 제한에는 안 걸림
      assert.equal((await track(visitor(server.base), cards[i % 7].slug, { type: 'view' })).status, 204);
    }
    const res = await owner.get('/api/stats?days=1');
    const total = cards.reduce(function (sum, card) {
      const day = res.data.cards[card.id][seoulToday()];
      return sum + (day ? day.views : 0);
    }, 0);
    assert.equal(total, 120);
  });
});
