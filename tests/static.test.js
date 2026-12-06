// 정적 파일 허용 목록·경로 공격 막기·보안 헤더·ETag·gzip·API 공통 규칙 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT, makeClient, rawRequest, startServer } from './helpers.js';

describe('정적 파일과 공통 규칙', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('허용한 파일은 200 (/ → index.html)', async function () {
    const home = await rawRequest(server.port, 'GET', '/');
    assert.equal(home.status, 200);
    assert.equal(home.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(home.body.toString(), fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
    const files = [
      ['/index.html', 'text/html'], ['/card.html', 'text/html'], ['/view.html', 'text/html'], ['/css/card_style.css', 'text/css'],
      ['/js/template_script.js', 'text/javascript'], ['/js/api_script.js', 'text/javascript'], ['/assets/logos/x.png', 'image/png'],
      ['/assets/logos/instagram.png', 'image/png'], ['/assets/site.webmanifest', 'application/manifest+json']
    ];
    for (const item of files) {
      const res = await rawRequest(server.port, 'GET', item[0]);
      assert.equal(res.status, 200, item[0]);
      assert.ok(res.headers['content-type'].startsWith(item[1]), item[0]);
      assert.equal(res.headers['cache-control'], 'no-cache');
    }
    assert.equal((await rawRequest(server.port, 'GET', '/view.html')).headers['x-robots-tag'], 'noindex'); // # 뒤에 정보가 있는 옛 주소
    assert.equal((await rawRequest(server.port, 'GET', '/card.html')).headers['x-robots-tag'], 'noindex'); // 대시보드
    assert.equal((await rawRequest(server.port, 'GET', '/index.html')).headers['x-robots-tag'], 'noindex'); // 정식 서비스가 아니라서 모든 페이지
    assert.equal((await rawRequest(server.port, 'GET', '/css/card_style.css')).headers['x-robots-tag'], undefined); // 페이지가 아닌 파일에는 붙이지 않음
  });

  test('서버 코드·데이터·문서·숨김 파일과 경로 공격은 모두 404', async function () {
    const blocked = [
      '/server.js', '/SERVER.JS', '/Server.js', '/server.JS', '/server/db.js', '/server/app.js', '/server/', '/data/db.json', '/data/',
      '/tests/helpers.js', '/CLAUDE.md', '/AGENTS.md', '/README.md', '/SERVER.md', '/package.json', '/.gitignore', '/.DS_Store',
      '/docs/SERVER.md', '/docs/' + encodeURIComponent('UXUI_3장_제안서_template.docx'), '/docs/logo-originals/x-logo-black.png',
      '/demo/cards.json', '/card_script.js', '/card_style.css', '/logos/x.png', '/css', '/css/', '/assets/.hidden.png',
      '/../', '/../server.js', '/css/../server.js', '/%2e%2e/server.js', '/%2E%2E/server.js', '/.%2e/server.js',
      '/js/%2e%2e/server.js', '/..%2fserver.js', '/js%2f..%2fserver.js', '/js/..%5cserver.js', '/js\\..\\server.js',
      '/index.html%00.js', '/%00', '/./index.html', '//server.js', '/c/../server.js', '/api/../server.js', '/%', '/index.html/'
    ];
    for (const target of blocked) {
      const res = await rawRequest(server.port, 'GET', target);
      assert.equal(res.status, 404, target);
      const text = res.body.toString();
      assert.ok(!text.includes('import http from'), target);       // server.js 내용이 새지 않음
      assert.ok(!text.includes('"users"'), target);
    }
  });

  test('404 페이지: notfound.html(없으면 내장 한국어 페이지), noindex', async function () {
    const res = await rawRequest(server.port, 'GET', '/no/such/page');
    assert.equal(res.status, 404);
    assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(res.headers['x-robots-tag'], 'noindex');
    const custom = path.join(ROOT, 'notfound.html');
    if (fs.existsSync(custom)) assert.equal(res.body.toString(), fs.readFileSync(custom, 'utf8'));
    else assert.match(res.body.toString(), /페이지를 찾을 수 없어요/);
  });

  test('모든 응답에 보안 헤더와 CSP', async function () {
    for (const target of ['/', '/js/card_script.js', '/no-such', '/api/health', '/api/nothing', '/c/zzzzzzz', '/robots.txt']) {
      const res = await rawRequest(server.port, 'GET', target);
      assert.equal(res.headers['x-content-type-options'], 'nosniff', target);
      assert.equal(res.headers['referrer-policy'], 'strict-origin-when-cross-origin', target);
      assert.equal(res.headers['x-frame-options'], 'DENY', target);
      assert.equal(res.headers['permissions-policy'], 'camera=(), microphone=(), geolocation=()', target);
      const csp = res.headers['content-security-policy'];
      assert.match(csp, /default-src 'self'/, target);
      assert.match(csp, /script-src 'self' https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/qrcode-generator\/1\.4\.4\/qrcode\.min\.js;/); // 정확히 그 파일만 (SEC-05)
      assert.match(csp, /style-src 'self' https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/7\.3\.1\/;/);
      assert.match(csp, /font-src 'self' https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/7\.3\.1\/;/);
      assert.doesNotMatch(csp, /https:\/\/cdnjs\.cloudflare\.com[ ;]/);   // cdnjs 전체를 허락하지 않음
      assert.match(csp, /object-src 'none'/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.match(csp, /base-uri 'self'/);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
      assert.equal(res.headers['strict-transport-security'], undefined); // http에서는 HSTS 없음
    }
  });

  test('ETag가 같으면 304, gzip을 받는 브라우저에는 압축해서 보냄', async function () {
    const first = await rawRequest(server.port, 'GET', '/js/card_script.js');
    const etag = first.headers.etag;
    assert.match(etag, /^"[A-Za-z0-9_-]+"$/);
    const again = await rawRequest(server.port, 'GET', '/js/card_script.js', { headers: { 'If-None-Match': etag } });
    assert.equal(again.status, 304);
    assert.equal(again.body.length, 0);
    const gzip = await rawRequest(server.port, 'GET', '/js/card_script.js', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
    assert.equal(gzip.headers['content-encoding'], 'gzip');
    assert.equal(gzip.headers.vary, 'Accept-Encoding');
    assert.ok(gzip.body.length < first.body.length / 2);
    assert.ok(zlib.gunzipSync(gzip.body).equals(first.body));
    assert.notEqual(gzip.headers.etag, etag);                        // 압축본은 다른 ETag
    assert.equal((await rawRequest(server.port, 'GET', '/js/card_script.js', { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': gzip.headers.etag } })).status, 304);
    const noGzip = await rawRequest(server.port, 'GET', '/js/card_script.js', { headers: { 'Accept-Encoding': 'gzip;q=0' } });
    assert.equal(noGzip.headers['content-encoding'], undefined);
    const png = await rawRequest(server.port, 'GET', '/assets/logos/x.png', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(png.headers['content-encoding'], undefined);        // 이미지는 압축하지 않음
  });

  test('HEAD는 본문 없이, 정적 파일에 POST는 405', async function () {
    const head = await rawRequest(server.port, 'HEAD', '/index.html');
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.equal(Number(head.headers['content-length']), fs.statSync(path.join(ROOT, 'index.html')).size);
    const post = await rawRequest(server.port, 'POST', '/index.html');
    assert.equal(post.status, 405);
    assert.equal(post.headers.allow, 'GET, HEAD');
  });

  test('API 공통: JSON·no-store, 없는 기능 404, 다른 방식 405, 본문 1MB 제한, 망가진 JSON 400', async function () {
    const health = await rawRequest(server.port, 'GET', '/api/health');
    assert.equal(health.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(health.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(health.body), { ok: true });
    const missing = await rawRequest(server.port, 'GET', '/api/nothing');
    assert.equal(missing.status, 404);
    assert.equal(JSON.parse(missing.body).error.code, 'NOT_FOUND');
    const wrongMethod = await rawRequest(server.port, 'DELETE', '/api/health', { headers: { 'X-Requested-With': 'onlinecard' } });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.allow, 'GET');
    const client = makeClient(server.base);
    const big = await client.request('POST', '/api/auth/login', { body: JSON.stringify({ email: 'a'.repeat(1024 * 1024) }), headers: { 'Content-Type': 'application/json' } });
    assert.equal(big.status, 413);
    assert.equal(big.data.error.code, 'PAYLOAD_TOO_LARGE');
    const broken = await client.request('POST', '/api/auth/login', { body: '{"email":', headers: { 'Content-Type': 'application/json' } });
    assert.equal(broken.status, 400);
    assert.equal(broken.data.error.code, 'INVALID_JSON');
    const array = await client.request('POST', '/api/auth/login', { body: '[1,2]', headers: { 'Content-Type': 'application/json' } });
    assert.equal(array.data.error.code, 'INVALID_JSON');
  });

  test('/api/config: 서버 모드 설정 (HOST=127.0.0.1이면 다른 기기 주소는 비어 있고, 시작 안내에도 휴대폰 줄이 없음)', async function () {
    const res = await makeClient(server.base).get('/api/config');
    assert.equal(res.status, 200);
    assert.equal(res.data.mode, 'server');
    assert.equal(res.data.publicUrl, null);
    assert.deepEqual(res.data.lanUrls, []);                          // 테스트 서버는 HOST=127.0.0.1 → 휴대폰에서 못 엶
    assert.ok(!server.output().includes('같은 와이파이의 휴대폰에서 열기'));
    assert.match(server.output(), /이 컴퓨터에서 열기: http:\/\/127\.0\.0\.1:\d+/);
    assert.match(server.output(), /HOST가 이 컴퓨터 전용 주소\(127\.0\.0\.1\)라서 다른 기기에서는 열 수 없어요/);
    assert.equal(res.data.maxFileSize, 20971520);
    assert.equal(res.data.maxCards, 20);
    assert.equal(res.data.indexNow, undefined);                     // 검색엔진 알림 기능은 뺐음
  });
});
