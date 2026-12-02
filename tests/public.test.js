// 공개 명함 페이지(/c/:slug) 서버 렌더링, 공개 API, robots.txt, sitemap.xml 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PEOPLE, ROOT, makeClient, publicOf, rawRequest, sampleCard, saveCard, scriptJson, seoulToday, signedUpClient, startServer, templateFunctions } from './helpers.js';

// <meta name|property="키" content="값">의 값 (HTML 글자 그대로)
function metaContent(html, key) {
  const match = new RegExp('<meta (?:name|property)="' + key.replace(/[.:]/g, '\\$&') + '" content="([^"]*)">').exec(html);
  return match ? match[1] : null;
}

// HTML 글자를 원래 글자로 (테스트 비교용)
function unescapeHtml(text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

describe('공개 명함 페이지 /c/:slug', function () {
  let server;
  let haneul;
  let card;
  let slug;
  const fn = templateFunctions();

  before(async function () {
    server = await startServer();
    haneul = await signedUpClient(server.base, PEOPLE.haneul);
    card = sampleCard();
    slug = (await saveCard(haneul, card)).data.card.slug;
  });
  after(async function () {
    await server.stop();
  });

  test('제목·설명·OG·canonical·JSON-LD·cardData를 view.html에 넣어 보낸다', async function () {
    const res = await makeClient(server.base).get('/c/' + slug);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/html; charset=utf-8/);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    const html = res.text;
    const pub = publicOf(card);
    assert.match(html, /<head>\s*<base href="\/">\s*<meta charset/i); // <base>가 <head>의 맨 첫 칸
    assert.equal((html.match(/<base /g) || []).length, 1);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1];
    assert.equal(unescapeHtml(title), '김하늘 | 브랜드 디자이너 · 하늘스튜디오 - 온라인 명함');
    assert.equal(unescapeHtml(title), fn.cardHeadline(pub) + ' - 온라인 명함');
    assert.equal((html.match(/<title>/g) || []).length, 1);
    assert.equal(unescapeHtml(metaContent(html, 'description')), fn.cardSummary(pub));
    assert.equal(unescapeHtml(metaContent(html, 'description')), '브랜드를 만드는 디자이너. 김하늘(브랜드 디자이너 · 하늘스튜디오)의 온라인 명함이에요. 연락처를 저장하고 바로 연락할 수 있어요.');
    assert.equal((html.match(/name="description"/g) || []).length, 1);
    assert.equal(unescapeHtml(metaContent(html, 'og:title')), fn.cardHeadline(pub));
    assert.equal(unescapeHtml(metaContent(html, 'og:description')), fn.cardSummary(pub));
    assert.equal(metaContent(html, 'og:type'), 'profile');
    assert.equal(metaContent(html, 'og:url'), server.base + '/c/' + slug);
    assert.equal(metaContent(html, 'og:site_name'), '온라인 명함');
    assert.equal(metaContent(html, 'twitter:card'), 'summary_large_image');
    assert.match(html, new RegExp('<link rel="canonical" href="' + server.base.replace(/[.:]/g, '\\$&') + '/c/' + slug + '">'));
    const ogImage = fs.existsSync(path.join(ROOT, 'assets', 'og-image.png'));
    assert.equal(metaContent(html, 'og:image'), ogImage ? server.base + '/assets/og-image.png' : null);
    assert.equal(metaContent(html, 'robots'), null);               // 검색 노출을 켠 명함
    assert.equal(res.headers.get('x-robots-tag'), null);

    const jsonLd = scriptJson(html, 'type="application/ld+json"');
    assert.deepEqual(jsonLd, JSON.parse(JSON.stringify(fn.buildJsonLd(pub))));
    assert.equal(jsonLd['@type'], 'ProfilePage');
    assert.equal(jsonLd.mainEntity.name, '김하늘');
    assert.equal(jsonLd.mainEntity.jobTitle, '브랜드 디자이너');
    assert.equal(jsonLd.mainEntity.worksFor.name, '하늘스튜디오');
    assert.equal(jsonLd.mainEntity.email, 'mailto:haneul@example.com');
    assert.deepEqual(jsonLd.mainEntity.sameAs, ['https://instagram.com/haneul.example']);

    const data = scriptJson(html, 'id="cardData"');
    assert.deepEqual(data, { status: 'ok', slug: slug, kind: 'personal', card: pub });
    assert.match(html, /<script src="template_script\.js"><\/script>/); // 본문은 그대로 (상대 주소는 <base>로 맞춰짐)
  });

  test('HEAD는 헤더만, 같은 내용이면 ETag로 304', async function () {
    const head = await rawRequest(server.port, 'HEAD', '/c/' + slug);
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    const first = await makeClient(server.base).get('/c/' + slug);
    const etag = first.headers.get('etag');
    assert.ok(etag);
    const again = await makeClient(server.base).get('/c/' + slug, { headers: { 'If-None-Match': etag } });
    assert.equal(again.status, 304);
  });

  test('</script>·따옴표·$& 같은 글자는 HTML로 실행되지 않고 글자 그대로 전달된다', async function () {
    const evil = sampleCard({
      name: '</script><script>alert(1)</script>',
      title: '"><img src=x onerror=alert(2)>',
      company: '$& $1 $$',
      intro: 'A & B < C   끝'
    });
    const evilSlug = (await saveCard(haneul, evil)).data.card.slug;
    const html = (await makeClient(server.base).get('/c/' + evilSlug)).text;
    assert.ok(!html.includes('<script>alert(1)'));
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!html.includes('</script><script>'));
    const data = scriptJson(html, 'id="cardData"');
    assert.equal(data.card.name, evil.name);                       // JSON 안에서는 <로 바뀌었다가 읽으면 원래 글자
    assert.equal(data.card.company, '$& $1 $$');
    const jsonLd = scriptJson(html, 'type="application/ld+json"');
    assert.equal(jsonLd.mainEntity.name, evil.name);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1];
    assert.ok(title.includes('&lt;/script&gt;'));
    assert.ok(title.includes('$&amp; $1 $$'));                     // replace의 특수 기호로 읽히지 않음
    assert.equal(unescapeHtml(metaContent(html, 'og:title')), fn.cardHeadline(publicOf(evil)));
  });

  test('검색 노출을 끈 명함은 noindex, sitemap에서 빠짐', async function () {
    const hidden = sampleCard({ name: '김하늘 숨김', searchable: false });
    const hiddenSlug = (await saveCard(haneul, hidden)).data.card.slug;
    const res = await makeClient(server.base).get('/c/' + hiddenSlug);
    assert.equal(res.status, 200);
    assert.equal(metaContent(res.text, 'robots'), 'noindex');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    assert.equal(scriptJson(res.text, 'id="cardData"').card.searchable, false);
    const sitemap = await makeClient(server.base).get('/sitemap.xml');
    assert.ok(!sitemap.text.includes('/c/' + hiddenSlug));
    assert.ok(sitemap.text.includes('/c/' + slug));
  });

  test('없는 주소는 404 + {"status":"missing"} + noindex', async function () {
    for (const missing of ['/c/zzzzzzz', '/c/no-such-card', '/c/%EA%B9%80']) {
      const res = await makeClient(server.base).get(missing);
      assert.equal(res.status, 404, missing);
      assert.deepEqual(scriptJson(res.text, 'id="cardData"'), { status: 'missing' });
      assert.equal(metaContent(res.text, 'robots'), 'noindex');
      assert.match(res.text, /<base href="\/">/);
      assert.equal(metaContent(res.text, 'og:url'), null);
      assert.ok(!res.text.includes('application/ld+json'));
    }
  });

  test('GET /api/public/cards/:slug는 공개 정보만 돌려준다', async function () {
    const hiddenPhone = sampleCard({ name: '김하늘 번호 숨김', showPhone: false, showEmail: false });
    const hiddenSlug = (await saveCard(haneul, hiddenPhone)).data.card.slug;
    const res = await makeClient(server.base).get('/api/public/cards/' + hiddenSlug);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { status: 'ok', slug: hiddenSlug, kind: 'personal', card: publicOf(hiddenPhone) });
    assert.ok(!res.text.includes('010-0000-0000'));                // 숨긴 번호는 방문자에게 가지 않음
    assert.ok(!res.text.includes('consents'));                      // 대시보드 전용 정보도 가지 않음
    const page = await makeClient(server.base).get('/c/' + hiddenSlug);
    assert.ok(!page.text.includes('010-0000-0000'));
    const missing = await makeClient(server.base).get('/api/public/cards/nothing1');
    assert.equal(missing.status, 404);
    assert.equal(missing.data.status, 'missing');
  });

  test('robots.txt와 sitemap.xml', async function () {
    const robots = await makeClient(server.base).get('/robots.txt');
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type'), /^text\/plain/);
    assert.match(robots.text, /^User-agent: \*$/m);
    assert.match(robots.text, /^Allow: \/c\/$/m);
    assert.match(robots.text, /^Disallow: \/api\/$/m);
    assert.match(robots.text, /^Disallow: \/card\.html$/m);
    assert.match(robots.text, new RegExp('^Sitemap: ' + server.base.replace(/[.:]/g, '\\$&') + '/sitemap\\.xml$', 'm'));

    const sitemap = await makeClient(server.base).get('/sitemap.xml');
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type'), /^application\/xml/);
    assert.match(sitemap.text, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    assert.ok(sitemap.text.includes('<url><loc>' + server.base + '/c/' + slug + '</loc><lastmod>' + seoulToday() + '</lastmod></url>'));
    assert.match(sitemap.text, /<\/urlset>\n$/);
    const removed = sampleCard({ name: '지울 명함' });
    const removedSlug = (await saveCard(haneul, removed)).data.card.slug;
    await haneul.del('/api/cards/' + removed.id);
    assert.ok(!(await makeClient(server.base).get('/sitemap.xml')).text.includes(removedSlug));
  });
});

describe('PUBLIC_URL을 정한 서버', function () {
  let server;
  before(async function () {
    server = await startServer({ PUBLIC_URL: 'https://card.example.com/' });
  });
  after(async function () {
    await server.stop();
  });

  test('canonical·og:url·sitemap·robots·주소 응답이 PUBLIC_URL을 쓴다', async function () {
    const client = await signedUpClient(server.base, PEOPLE.bada);
    const card = sampleCard({ name: '박바다' });
    const slug = (await saveCard(client, card)).data.card.slug;
    const html = (await makeClient(server.base).get('/c/' + slug)).text;
    assert.match(html, new RegExp('<link rel="canonical" href="https://card\\.example\\.com/c/' + slug + '">'));
    assert.equal(metaContent(html, 'og:url'), 'https://card.example.com/c/' + slug);
    assert.match((await makeClient(server.base).get('/robots.txt')).text, /Sitemap: https:\/\/card\.example\.com\/sitemap\.xml/);
    assert.ok((await makeClient(server.base).get('/sitemap.xml')).text.includes('https://card.example.com/c/' + slug));
    const changed = await client.patch('/api/cards/' + card.id + '/slug', { slug: 'park-bada' });
    assert.equal(changed.data.url, 'https://card.example.com/c/park-bada');
    const config = await makeClient(server.base).get('/api/config');
    assert.deepEqual(config.data, {
      mode: 'server', publicUrl: 'https://card.example.com', lanUrls: [], maxFileSize: 20971520, maxCards: 20, indexNow: false
    });
  });
});
