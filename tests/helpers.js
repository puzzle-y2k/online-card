// ===== 테스트 도우미 =====
// 진짜 server.js를 자식 프로세스로 켜고(빈 포트, 임시 DATA_DIR), 쿠키를 기억하는 작은 '브라우저'로 요청을 보낸다.
// 테스트에 쓰는 사람·연락처는 모두 가짜다 (김하늘·박바다·이서준, *@example.com, 010-0000-0000).
import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

// 켜 둔 서버들: 테스트가 실패해서 stop()을 못 불렀어도 테스트 프로세스가 끝날 때 함께 끄고 임시 데이터 폴더도 지운다
const running = new Map();   // 자식 프로세스 → 데이터 폴더
process.on('exit', function () {
  running.forEach(function (dataDir, child) {
    try {
      child.kill('SIGKILL');
    } catch (error) {
      // 이미 꺼짐
    }
    if (dataDir.startsWith(path.join(os.tmpdir(), 'onlinecard-'))) fs.rmSync(dataDir, { recursive: true, force: true });
  });
});

// 서버 켜기 → { port, base, dataDir, output(), stop() }
//   env: 더 넣을 환경 변수, options.dataDir: 이미 있는 데이터 폴더로 다시 켤 때
export async function startServer(env, options) {
  const opt = options || {};
  const dataDir = opt.dataDir || await mkdtemp(path.join(os.tmpdir(), 'onlinecard-test-'));
  const child = fork(path.join(ROOT, 'server.js'), [], {
    cwd: ROOT,
    execArgv: [],                                  // 테스트 실행기의 옵션을 물려받지 않게
    env: Object.assign({}, process.env, {
      PORT: '0', HOST: '127.0.0.1', DATA_DIR: dataDir, PUBLIC_URL: '', TRUST_PROXY: '', INDEXNOW_KEY: '', INDEXNOW_ENDPOINT: ''
    }, env || {}),
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });
  let output = '';
  child.stdout.on('data', function (chunk) {
    output += chunk;
  });
  child.stderr.on('data', function (chunk) {
    output += chunk;
  });
  const port = await new Promise(function (resolve, reject) {
    const timer = setTimeout(function () {
      reject(new Error('서버가 10초 안에 켜지지 않았어요.\n' + output));
    }, 10000);
    child.on('message', function (message) {
      if (message && message.type === 'ready') {
        clearTimeout(timer);
        resolve(message.port);
      }
    });
    child.on('exit', function (code) {
      clearTimeout(timer);
      reject(new Error('서버가 꺼졌어요 (' + code + ')\n' + output));
    });
  });
  const exited = new Promise(function (resolve) {
    child.on('exit', resolve);
  });
  running.set(child, dataDir);
  child.unref();                                   // 서버가 켜져 있다는 이유만으로 테스트 프로세스가 기다리지 않게 (실패한 테스트가 멈추지 않게)
  if (child.channel) child.channel.unref();
  child.stdout.unref();
  child.stderr.unref();
  return {
    pid: child.pid,
    port: port,
    base: 'http://127.0.0.1:' + port,
    dataDir: dataDir,
    output: function () {
      return output;
    },
    // 서버를 갑자기 죽이기 (kill -9: 저장할 틈이 없음). 데이터 폴더는 남김
    crash: async function () {
      running.delete(child);
      child.ref();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited;
    },
    // 서버 끄기 (SIGTERM → 저장 후 종료). keepData면 데이터 폴더를 남김
    stop: async function (stopOptions) {
      running.delete(child);
      child.ref();                                 // 꺼질 때까지는 기다림
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await exited;
      if (!(stopOptions && stopOptions.keepData)) await rm(dataDir, { recursive: true, force: true });
    }
  };
}

// 쿠키를 기억하는 요청 도우미 (브라우저 한 개처럼 동작)
//   defaults.headers: 모든 요청에 붙일 헤더 (예: User-Agent)
export function makeClient(base, defaults) {
  const jar = new Map();
  const baseHeaders = (defaults && defaults.headers) || {};

  async function request(method, urlPath, options) {
    const opt = options || {};
    const headers = Object.assign({}, baseHeaders, opt.headers || {});
    const names = Object.keys(headers).map(function (name) {
      return name.toLowerCase();
    });
    if (method !== 'GET' && method !== 'HEAD' && opt.csrf !== false && !names.includes('x-requested-with')) {
      headers['X-Requested-With'] = 'onlinecard';  // 우리 화면(api_script.js)처럼
    }
    if (jar.size > 0 && !names.includes('cookie')) {
      headers.Cookie = Array.from(jar).map(function (pair) {
        return pair[0] + '=' + pair[1];
      }).join('; ');
    }
    let body = opt.body;
    if (opt.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opt.json);
    }
    const response = await fetch(base + urlPath, { method: method, headers: headers, body: body, redirect: 'manual' });
    const setCookies = response.headers.getSetCookie();
    setCookies.forEach(function (line) {
      const first = line.split(';')[0];
      const index = first.indexOf('=');
      const name = first.slice(0, index);
      const value = first.slice(index + 1);
      if (/max-age=0/i.test(line) || value === '') jar.delete(name);
      else jar.set(name, value);
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    const text = buffer.toString('utf8');
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (error) {
      data = null;
    }
    return { status: response.status, headers: response.headers, text: text, data: data, buffer: buffer, setCookies: setCookies };
  }

  return {
    jar: jar,
    request: request,
    get: function (urlPath, options) {
      return request('GET', urlPath, options);
    },
    post: function (urlPath, json, options) {
      return request('POST', urlPath, Object.assign({ json: json }, options || {}));
    },
    put: function (urlPath, json, options) {
      return request('PUT', urlPath, Object.assign({ json: json }, options || {}));
    },
    patch: function (urlPath, json, options) {
      return request('PATCH', urlPath, Object.assign({ json: json }, options || {}));
    },
    del: function (urlPath, json, options) {
      return request('DELETE', urlPath, Object.assign(json === undefined ? {} : { json: json }, options || {}));
    }
  };
}

// 주소를 고치지 않고 그대로 보내는 요청 (/../ 같은 주소 시험용 — fetch는 ..를 미리 정리해 버림)
export function rawRequest(port, method, urlPath, options) {
  const opt = options || {};
  return new Promise(function (resolve, reject) {
    const req = http.request({ host: '127.0.0.1', port: port, method: method, path: urlPath, headers: opt.headers || {} }, function (res) {
      const chunks = [];
      res.on('data', function (chunk) {
        chunks.push(chunk);
      });
      res.on('end', function () {
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      });
    });
    req.on('error', reject);
    if (opt.body) req.write(opt.body);
    req.end();
  });
}

// 가짜 회원 정보
export const PEOPLE = {
  haneul: { name: '김하늘', email: 'haneul@example.com', password: 'sky12345' },
  bada: { name: '박바다', email: 'bada@example.com', password: 'sea12345' },
  seojun: { name: '이서준', email: 'seojun@example.com', password: 'joon12345' }
};

// 가입하고 로그인된 클라이언트 돌려주기
export async function signedUpClient(base, person, defaults) {
  const client = makeClient(base, defaults);
  const res = await client.post('/api/auth/signup', {
    name: person.name, email: person.email, password: person.password, agreeTerms: true, agreePrivacy: true, agreeMarketing: false
  });
  if (res.status !== 201) throw new Error('가입 실패: ' + res.status + ' ' + res.text);
  client.user = res.data.user;
  return client;
}

// 화면의 newId()처럼 생긴 명함·파일 id
let counter = 0;
export function newId() {
  counter++;
  return Date.now().toString(36) + counter.toString(36) + Math.random().toString(36).slice(2, 6);
}

// 대시보드의 normalizeCard() 결과처럼 생긴 명함
export function sampleCard(overrides) {
  return Object.assign({
    id: newId(), template: 'basic', name: '김하늘', title: '브랜드 디자이너', company: '하늘스튜디오',
    intro: '브랜드를 만드는 디자이너', phone: '010-0000-0000', email: 'haneul@example.com',
    sns: [{ url: 'https://instagram.com/haneul.example' }], portfolio: [],
    showPhone: true, showEmail: true, showSns: true, showPortfolio: true, searchable: true,
    consents: [{ on: true, at: '2026.11.30' }], publishedAt: '2026.11.30', updatedAt: '2026.11.30'
  }, overrides || {});
}

// 대시보드의 publicData(card)와 같은 규칙으로 공개 정보 만들기
export function publicOf(card) {
  const data = { template: card.template, name: card.name };
  if (card.photo) data.photo = card.photo;
  ['title', 'company', 'intro'].forEach(function (key) {
    if (card[key]) data[key] = card[key];
  });
  if (card.phone && card.showPhone !== false) data.phone = card.phone;
  if (card.email && card.showEmail !== false) data.email = card.email;
  if (card.sns.length > 0 && card.showSns !== false) data.sns = card.sns;
  if (card.portfolio.length > 0 && card.showPortfolio !== false) {
    data.portfolio = card.portfolio.map(function (work) {
      if (work.kind === 'link') return { kind: 'link', title: work.title, url: work.url };
      const file = { kind: 'file', id: work.id, name: work.name, size: work.size };
      if (work.title) file.title = work.title;
      return file;
    });
  }
  if (card.searchable === false) data.searchable = false;
  data.updatedAt = card.updatedAt;
  return data;
}

// 명함 저장 (PUT /api/cards/:id)
export function saveCard(client, card) {
  return client.put('/api/cards/' + card.id, { card: card, public: publicOf(card) });
}

// template_script.js를 서버와 똑같이 vm에서 실행해서 함수 꺼내기 (기대값 계산용)
export function templateFunctions() {
  const context = vm.createContext({ URL, TextEncoder, TextDecoder, btoa, atob });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'template_script.js'), 'utf8'), context);
  return vm.runInContext('({ cardHeadline, cardSummary, buildJsonLd })', context);
}

// HTML에서 <script id="cardData"> 같은 JSON 칸을 꺼내 읽기
export function scriptJson(html, attribute) {
  const escaped = attribute.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // 'ld+json'의 + 같은 기호를 글자 그대로 찾게
  const match = new RegExp('<script[^>]*' + escaped + '[^>]*>([\\s\\S]*?)</script>').exec(html);
  return match ? JSON.parse(match[1]) : null;
}

// 한국 날짜 'YYYY-MM-DD'
export function seoulToday() {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// 잠깐 기다리기
export function wait(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}
