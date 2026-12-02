// api_script.js(브라우저용 SDK)의 모드 판단 테스트: node:vm 안에 가짜 브라우저(location·document·fetch)를 만들어 실행한다
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.js';

const SOURCE = fs.readFileSync(path.join(ROOT, 'api_script.js'), 'utf8');

// 가짜 응답
function jsonResponse(status, body) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status: status,
    headers: { get: function (name) { return name.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null; } },
    json: function () { return Promise.resolve(body); },
    text: function () { return Promise.resolve(JSON.stringify(body)); }
  });
}
function htmlResponse(status) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status: status,
    headers: { get: function (name) { return name.toLowerCase() === 'content-type' ? 'text/html' : null; } },
    json: function () { return Promise.reject(new Error('not json')); },
    text: function () { return Promise.resolve('<!DOCTYPE html>'); }
  });
}
// 답하지 않다가 abort되면 실패하는 요청 (느린 인터넷·멈춘 서버)
function hangingResponse(init) {
  return new Promise(function (resolve, reject) {
    if (init && init.signal) init.signal.addEventListener('abort', function () {
      reject(new Error('aborted'));
    });
  });
}
// 진짜 서버처럼 답하는 fetch
function serverFetch(url) {
  if (url === '/api/health') return jsonResponse(200, { ok: true });
  if (url === '/api/config') return jsonResponse(200, { mode: 'server', publicUrl: 'https://card.example.com', lanUrls: [] });
  return jsonResponse(204, null);
}

// 가짜 브라우저에서 api_script.js 실행
//   options: { protocol, cardData(글자 또는 null), canonical, fetch, timeScale(타이머 빠르게) }
function browser(options) {
  const opt = options || {};
  const state = { cardData: opt.cardData === undefined ? null : opt.cardData, calls: [] };
  const origin = opt.protocol === 'file:' ? 'null' : 'http://192.168.0.12:3000';
  const document = {
    getElementById: function (id) {
      if (id !== 'cardData' || state.cardData === null) return null;
      return { tagName: 'SCRIPT', type: 'application/json', textContent: state.cardData };
    },
    querySelector: function (selector) {
      return selector === 'link[rel="canonical"]' && opt.canonical ? { href: opt.canonical } : null;
    }
  };
  const context = vm.createContext({
    location: { protocol: opt.protocol || 'http:', origin: origin },
    document: document,
    fetch: function (url, init) {
      state.calls.push({ url: url, init: init });
      return (opt.fetch || serverFetch)(url, init);
    },
    setTimeout: function (fn, ms) {
      return setTimeout(fn, ms * (opt.timeScale || 1));
    },
    clearTimeout: clearTimeout,
    AbortController: AbortController,
    URL: URL,
    XMLHttpRequest: function () {},
    console: console
  });
  vm.runInContext(SOURCE, context, { filename: 'api_script.js' });
  state.API = vm.runInContext('API', context);
  return state;
}

const CARD = JSON.stringify({ status: 'ok', slug: 'k3x9a2q', kind: 'personal', card: { name: '김하늘' } });

describe('API.detect() 모드 판단', function () {
  test('file:// → 요청 없이 바로 local', async function () {
    const page = browser({ protocol: 'file:', cardData: CARD });
    const pending = page.API.detect();
    assert.equal(page.API.mode, 'local');                       // 기다리기 전에 이미 정해짐
    assert.equal(await pending, 'local');
    assert.equal(page.calls.length, 0);
    assert.equal(page.API.isServer(), false);
  });

  test('서버가 그려 준 공개 명함 페이지 → 요청 없이 처음부터 server (설정은 기다리지 않음)', async function () {
    const page = browser({ cardData: CARD, canonical: 'https://card.example.com/c/k3x9a2q', fetch: hangingResponse });
    assert.equal(page.API.mode, 'server');                      // 스크립트를 불러오자마자
    assert.equal(page.API.isServer(), true);
    assert.equal(await page.API.detect(), 'server');
    assert.equal(page.calls.length, 0);                         // /api/health·/api/config 요청 없음 (느린 인터넷이어도 바로)
    assert.equal(page.API.config, null);
    assert.equal(page.API.cardUrl('k3x9a2q', 'qr'), 'https://card.example.com/c/k3x9a2q?src=qr'); // canonical의 앞부분(PUBLIC_URL)
    page.API.track('k3x9a2q', 'view', { src: 'qr', ref: '' });
    assert.equal(page.calls.length, 1);                         // 기다리지 않고 바로 보냄
    assert.equal(page.calls[0].url, '/api/public/cards/k3x9a2q/events');
    assert.equal(page.calls[0].init.keepalive, true);
    assert.deepEqual(JSON.parse(page.calls[0].init.body), { type: 'view', src: 'qr', ref: '' });
  });

  test('없는·비활성 명함 페이지도 서버가 그려 준 페이지라 server', async function () {
    for (const data of [{ status: 'missing' }, { status: 'inactive', company: '하늘상사' }]) {
      const page = browser({ cardData: JSON.stringify(data), fetch: hangingResponse });
      assert.equal(await page.API.detect(), 'server');
      assert.equal(page.calls.length, 0);
    }
  });

  test('loadConfig(): 필요할 때만 한 번 읽어서 API.config를 채움', async function () {
    const page = browser({ cardData: CARD, canonical: 'http://192.168.0.12:3000/c/k3x9a2q' });
    assert.equal(page.API.cardUrl('k3x9a2q'), 'http://192.168.0.12:3000/c/k3x9a2q');
    const config = await page.API.loadConfig();
    assert.equal(config.publicUrl, 'https://card.example.com');
    assert.equal(page.API.config.publicUrl, 'https://card.example.com');
    await page.API.loadConfig();
    assert.deepEqual(page.calls.map(function (call) { return call.url; }), ['/api/config']); // 두 번째는 요청하지 않음
    assert.equal(page.API.cardUrl('k3x9a2q'), 'https://card.example.com/c/k3x9a2q');
    const local = browser({ protocol: 'file:' });
    await local.API.detect();
    assert.equal(await local.API.loadConfig(), null);           // 데모 모드에는 설정이 없음
    assert.equal(local.calls.length, 0);
  });

  test('빈 자리·status 없는 cardData는 믿지 않고 평소처럼 서버에 물어봄', async function () {
    for (const text of ['', '{}', '{"slug":"x"}', 'not json', 'null']) {
      const page = browser({ cardData: text, fetch: function () { return htmlResponse(404); } });
      assert.equal(page.API.mode, 'unknown', text);
      assert.equal(await page.API.detect(), 'local', text);
      assert.equal(page.calls[0].url, '/api/health');
    }
  });

  test('보통 페이지: 서버가 답하면 server와 설정, 단순 파일 서버(404·HTML)면 local', async function () {
    const server = browser();
    assert.equal(server.API.mode, 'unknown');
    assert.equal(await server.API.detect(), 'server');
    assert.equal(server.API.config.publicUrl, 'https://card.example.com');
    assert.deepEqual(server.calls.map(function (call) { return call.url; }), ['/api/health', '/api/config']);
    assert.equal(await browser({ fetch: function () { return htmlResponse(404); } }).API.detect(), 'local');
    assert.equal(await browser({ fetch: function () { return htmlResponse(200); } }).API.detect(), 'local');
    assert.equal(await browser({ fetch: function () { return jsonResponse(200, { ok: false }); } }).API.detect(), 'local');
    assert.equal(await browser({ fetch: function () { return Promise.reject(new Error('offline')); } }).API.detect(), 'local');
  });

  test('응답이 없으면 3초 뒤 local — 그사이 공개 명함 페이지였다는 걸 알게 되면 server', async function () {
    const slow = browser({ fetch: hangingResponse, timeScale: 0.01 }); // 3초 → 30ms로
    const started = Date.now();
    assert.equal(await slow.API.detect(), 'local');
    assert.ok(Date.now() - started >= 25);
    const early = browser({ fetch: hangingResponse, timeScale: 0.01 }); // <head>에서 너무 일찍 부른 경우
    const pending = early.API.detect();
    early.cardData = CARD;                                       // 그 뒤에 페이지를 마저 읽음
    assert.equal(await pending, 'server');
  });

  test('detect() 전에도: 공개 명함 페이지면 isServer()·track()이 바로 서버로 동작', async function () {
    const page = browser({ cardData: null });                   // 스크립트를 불러올 때는 아직 cardData가 없었음
    assert.equal(page.API.mode, 'unknown');
    page.cardData = CARD;
    assert.equal(page.API.isServer(), true);                    // template_script.js의 loadFile이 서버에서 받게
    assert.equal(page.API.mode, 'server');
    const other = browser({ cardData: null });
    other.cardData = CARD;
    other.API.track('k3x9a2q', 'call');
    assert.equal(other.calls.length, 1);
    assert.equal(other.calls[0].url, '/api/public/cards/k3x9a2q/events');
  });

  test('saveCard(): card.rev가 숫자일 때만 baseRev를 보내고, 409면 error.data.card에 서버의 최신 명함', async function () {
    const page = browser({
      fetch: function (url, init) {
        if (url.indexOf('/api/cards/') === 0) {
          const body = JSON.parse(init.body);
          if (body.baseRev === 1) {
            return jsonResponse(409, { error: { code: 'CARD_CONFLICT', message: '다른 기기에서 먼저 고친 내용이 있어요.' }, card: { id: 'c1', name: '김하늘', rev: 2, slug: 'abc1234' } });
          }
          return jsonResponse(201, { card: Object.assign({}, body.card, { rev: 1, slug: 'abc1234' }) });
        }
        return serverFetch(url);
      }
    });
    const saved = await page.API.saveCard({ id: 'c1', name: '김하늘' }, { name: '김하늘' });
    assert.equal(saved.rev, 1);
    assert.equal('baseRev' in JSON.parse(page.calls[0].init.body), false); // rev가 없는 새 명함 → baseRev 없음
    await page.API.saveCard({ id: 'c1', name: '김하늘', rev: '1' }, { name: '김하늘' });
    assert.equal('baseRev' in JSON.parse(page.calls[1].init.body), false); // 숫자가 아니면 보내지 않음
    await assert.rejects(page.API.saveCard({ id: 'c1', name: '김하늘', rev: 1 }, { name: '김하늘' }), function (error) {
      return error instanceof page.API.ApiError && error.status === 409 && error.code === 'CARD_CONFLICT' &&
        error.message === '다른 기기에서 먼저 고친 내용이 있어요.' && error.data.card.rev === 2 && error.data.card.slug === 'abc1234';
    });
    assert.equal(JSON.parse(page.calls[2].init.body).baseRev, 1);
    const network = browser({ fetch: function () { return Promise.reject(new Error('offline')); } });
    await assert.rejects(network.API.listCards(), function (error) {
      return error.code === 'NETWORK' && error.data === null;           // 응답이 없으면 data는 null
    });
  });

  test('me(): 로그인 안 했으면 null (200 { user: null }, 예전 서버의 401도), onUnauthorized는 다른 기능의 401에서만', async function () {
    let unauthorized = 0;
    const page = browser({
      fetch: function (url) {
        if (url === '/api/auth/me') return jsonResponse(200, { user: null });
        if (url === '/api/cards') return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: '로그인이 필요해요. 다시 로그인해 주세요.' } });
        return serverFetch(url);
      }
    });
    page.API.onUnauthorized(function () {
      unauthorized++;
    });
    assert.equal(await page.API.me(), null);
    assert.equal(page.API.user, null);
    assert.equal(unauthorized, 0);
    await assert.rejects(page.API.listCards(), function (error) {
      return error.status === 401 && error.code === 'UNAUTHORIZED';
    });
    assert.equal(unauthorized, 1);                               // 로그인이 필요한 기능의 401에서는 알림
    const oldServer = browser({ fetch: function () { return jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'x' } }); } });
    let oldCalls = 0;
    oldServer.API.onUnauthorized(function () {
      oldCalls++;
    });
    assert.equal(await oldServer.API.me(), null);
    assert.equal(oldCalls, 0);
    const signedIn = browser({ fetch: function (url) { return url === '/api/auth/me' ? jsonResponse(200, { user: { id: 'u1', name: '김하늘' } }) : serverFetch(url); } });
    assert.equal((await signedIn.API.me()).name, '김하늘');
    assert.equal(signedIn.API.user.name, '김하늘');
  });

  test('보통 페이지의 track()은 detect()가 server로 끝난 뒤에 보내고, local이면 보내지 않음', async function () {
    const server = browser();
    server.API.track('k3x9a2q', 'saves');
    assert.equal(server.calls.length, 1);                        // 먼저 /api/health
    await server.API.detect();
    await new Promise(function (resolve) { setTimeout(resolve, 0); });
    assert.deepEqual(server.calls.map(function (call) { return call.url; }), ['/api/health', '/api/config', '/api/public/cards/k3x9a2q/events']);
    const local = browser({ fetch: function () { return htmlResponse(404); } });
    local.API.track('k3x9a2q', 'saves');
    await local.API.detect();
    await new Promise(function (resolve) { setTimeout(resolve, 0); });
    assert.deepEqual(local.calls.map(function (call) { return call.url; }), ['/api/health']);
  });
});
