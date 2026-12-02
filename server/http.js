// ===== 요청·응답 도우미 =====
// JSON 응답, 오류 응답, 요청 본문 읽기, 쿠키, 접속 주소, 압축(gzip), ETag(바뀌지 않았으면 304), 보안 헤더를 모아 둔다.
import crypto from 'node:crypto';
import os from 'node:os';
import zlib from 'node:zlib';
import { LIMITS, config } from './config.js';
import { isLoopbackHost, isWildcardHost } from './util.js';

// 화면에 보여 줄 수 있는 오류: 상태 코드 + 오류 코드 + 한국어 안내 + (입력칸 이름)
export class HttpError extends Error {
  constructor(status, code, message, field, headers, extra) {
    super(message);
    this.status = status;          // 예: 400, 401, 404
    this.code = code;              // 예: 'EMAIL_TAKEN' (화면 코드가 경우를 나눌 때 씀)
    this.field = field || '';      // 예: 'email' (어느 입력칸의 문제인지)
    this.headers = headers || {};  // 예: { 'Retry-After': '60' }
    this.extra = extra || null;    // 오류 응답에 함께 실을 내용 (예: 409 CARD_CONFLICT의 { card: 서버의 최신 명함 })
  }
}

// 자주 쓰는 오류
export function notFound(message) {
  return new HttpError(404, 'NOT_FOUND', message || '찾을 수 없어요.');
}
export function badInput(message, field) {
  return new HttpError(400, 'INVALID_INPUT', message, field);
}

// 페이지가 불러와도 되는 곳: 우리 서버 + cdnjs의 '정확히 그 파일'(QR 라이브러리 1.4.4, Font Awesome 7.3.1)만.
// cdnjs 전체를 허락하면 그곳의 다른 옛 라이브러리(AngularJS 등)로 CSP를 우회할 수 있어서 경로까지 고정한다.
// 인라인 스크립트·style 속성은 막음. (버전을 바꾸면 여기 주소도 같이 바꿔야 함)
const QR_LIBRARY = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
const FONT_AWESOME = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/7.3.1/';   // css/와 webfonts/ 폴더
export const CSP = [
  "default-src 'self'",
  "script-src 'self' " + QR_LIBRARY,                  // 우리 .js 파일과 QR 라이브러리 파일 하나만 실행
  "style-src 'self' " + FONT_AWESOME,                 // 우리 .css 파일과 Font Awesome CSS
  "font-src 'self' " + FONT_AWESOME,                  // Font Awesome 글꼴
  "img-src 'self' data: blob:",                       // 로고·QR(canvas)·미리보기(blob:) 이미지
  "connect-src 'self' blob: data:",                   // fetch는 우리 서버(/api)로만
  "object-src 'none'",                                // 플러그인(<object>, <embed>) 금지
  "base-uri 'self'",                                  // <base href="/">는 우리 주소만
  "form-action 'self'",                               // 폼은 우리 서버로만 제출
  "frame-ancestors 'none'"                            // 다른 사이트가 이 페이지를 iframe에 넣지 못하게
].join('; ');

// 모든 응답에 붙이는 보안 헤더
export function setSecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');                         // 형식을 짐작해서 다르게 열지 않게
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');         // 다른 사이트로 갈 때는 도메인만 알려 줌
  res.setHeader('X-Frame-Options', 'DENY');                                    // iframe에 넣기 금지 (옛 브라우저용)
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); // 카메라·마이크·위치 사용 금지
  res.setHeader('Content-Security-Policy', CSP);
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000'); // https로 접속했으면 앞으로도 https로만
}

// 'a, b' 모양 헤더의 첫 값
function firstValue(value) {
  return String(value || '').split(',')[0].trim();
}

// https로 들어온 요청인지 (프록시 뒤라면 TRUST_PROXY=1일 때 X-Forwarded-Proto를 믿음)
export function isHttps(req) {
  if (req.socket && req.socket.encrypted) return true;
  return config.trustProxy && firstValue(req.headers['x-forwarded-proto']).toLowerCase() === 'https';
}

const HOST_PATTERN = /^([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:\d{1,5})?$/; // 'localhost:3000', '192.168.0.5:3000', '[::1]:3000'

// 브라우저가 접속한 주소의 앞부분: 'http://localhost:3000'
export function requestOrigin(req) {
  let host = config.trustProxy && req.headers['x-forwarded-host'] ? firstValue(req.headers['x-forwarded-host']) : String(req.headers.host || '');
  if (!HOST_PATTERN.test(host)) host = 'localhost:' + ((req.socket && req.socket.localPort) || config.port); // 이상한 Host 헤더는 쓰지 않음
  return (isHttps(req) ? 'https' : 'http') + '://' + host.toLowerCase();
}

// 이 컴퓨터를 가리키는 이름·주소들 (10초마다 새로 읽음): localhost, 이 컴퓨터의 IP들, 컴퓨터 이름, 정해 둔 HOST
let ownNames = null;
let ownNamesAt = 0;
function isOwnHost(hostname) {
  const name = String(hostname).toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHost(name)) return true;
  if (!ownNames || Date.now() - ownNamesAt > 10000) {
    ownNames = new Set();
    Object.values(os.networkInterfaces()).forEach(function (list) {
      (list || []).forEach(function (item) {
        ownNames.add(String(item.address).toLowerCase());
      });
    });
    const computer = os.hostname().toLowerCase();
    ownNames.add(computer);
    ownNames.add(computer.endsWith('.local') ? computer : computer + '.local');
    if (!isWildcardHost(config.host)) ownNames.add(String(config.host).toLowerCase().replace(/^\[|\]$/g, ''));
    ownNamesAt = Date.now();
  }
  return ownNames.has(name);
}

// 명함 주소·canonical·sitemap에 쓰는 기준 주소
//   PUBLIC_URL이 있으면 그것. 없으면 접속한 주소를 쓰되, 이 컴퓨터를 가리키는 주소일 때만 믿는다
//   (아무 Host 헤더나 그대로 쓰면 남의 도메인이 canonical·sitemap에 들어갈 수 있어서) → 아니면 localhost
export function publicBase(req) {
  if (config.publicUrl) return config.publicUrl;
  const origin = requestOrigin(req);
  if (config.trustProxy && req.headers['x-forwarded-host']) return origin; // 믿는 프록시가 알려 준 주소
  if (isOwnHost(new URL(origin).hostname)) return origin;
  return (isHttps(req) ? 'https' : 'http') + '://localhost:' + ((req.socket && req.socket.localPort) || config.port);
}

// 요청을 보낸 사람의 IP (프록시 뒤라면 TRUST_PROXY=1일 때 X-Forwarded-For의 마지막 값 = 프록시가 직접 본 주소)
export function clientIp(req) {
  if (config.trustProxy) {
    const list = String(req.headers['x-forwarded-for'] || '').split(',').map(function (item) {
      return item.trim();
    }).filter(Boolean);
    if (list.length > 0) return list[list.length - 1];
  }
  return (req.socket && req.socket.remoteAddress) || '';
}

// 요청의 쿠키를 { 이름: 값 } 객체로
export function readCookies(req) {
  const result = Object.create(null);   // 'constructor' 같은 이름도 안전하게 담기
  String(req.headers.cookie || '').split(';').forEach(function (part) {
    const index = part.indexOf('=');
    if (index < 0) return;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name || name in result) return;  // 같은 이름이 또 오면 첫 값만 씀
    try {
      result[name] = decodeURIComponent(value);
    } catch (error) {
      result[name] = value;
    }
  });
  return result;
}

// Set-Cookie 헤더 글자 만들기 (maxAge: 초, 없으면 브라우저를 닫을 때 사라지는 쿠키)
export function cookieText(name, value, options) {
  const opt = options || {};
  const parts = [name + '=' + encodeURIComponent(value), 'Path=/', 'HttpOnly', 'SameSite=Lax']; // HttpOnly: 스크립트가 못 읽음
  if (opt.maxAge !== undefined) parts.push('Max-Age=' + opt.maxAge);
  if (opt.secure) parts.push('Secure');                                  // https에서만 보냄
  return parts.join('; ');
}

// 아직 다 받지 않은 요청 본문을 버림: 오류로 일찍 답할 때, 올리던 파일을 끝까지 받아 줘야 브라우저가 답을 제대로 읽음
// 너무 크면(32MB 넘게 남았으면) 받지 않고 연결을 끊는다
const DRAIN_LIMIT = 32 * 1024 * 1024;
export function discardBody(req, res) {
  if (req.complete || req.readableEnded || req.destroyed) return Promise.resolve(); // 이미 다 도착했거나(남은 건 Node가 버려 줌) 끊긴 요청
  const declared = Number(req.headers['content-length']);
  if (!(declared <= DRAIN_LIMIT)) {      // 크기를 모르거나 너무 큼 → 답한 뒤 연결을 닫음
    if (!res.headersSent) res.setHeader('Connection', 'close');
    return Promise.resolve();
  }
  return new Promise(function (resolve) {
    const timer = setTimeout(function () {          // 너무 느리면(기본 5초 + 크기만큼) 기다리지 않고 답한 뒤 연결을 끊음
      if (!res.headersSent) res.setHeader('Connection', 'close');
      res.on('finish', function () {
        if (req.socket) req.socket.destroy();
      });
      resolve();
    }, bodyDeadline(declared));
    function done() {
      clearTimeout(timer);
      resolve();
    }
    req.on('end', done);
    req.on('error', done);
    req.on('close', done);
    req.resume();                        // 받은 내용은 그냥 흘려보냄
  });
}

// 브라우저가 요청을 보내다 끊었을 때의 오류 (서버 문제가 아니므로 로그에 남기지 않음)
export function abortedError() {
  return new HttpError(400, 'ABORTED', '요청이 중간에 끊겼어요. 다시 시도해 주세요.');
}

// 요청 본문을 기다려 줄 시간: 기본 5초 + 크기만큼 (1초에 32KB보다 느리면 끊음)
//   아주 느리게 1바이트씩 보내며 연결을 붙잡아 두는 공격(slow body)을 막는다
export function bodyDeadline(bytes) {
  return LIMITS.bodyGraceMs + Math.ceil(bytes / LIMITS.bodyMinBytesPerSec * 1000);
}

// 요청 본문을 Buffer로 다 읽기 (limit 바이트를 넘으면 413, 너무 느리면 408, 중간에 끊기면 400 ABORTED)
export function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    const tooLarge = new HttpError(413, 'PAYLOAD_TOO_LARGE', '보낸 내용이 너무 커요.');
    const declared = Number(req.headers['content-length']);
    if (declared > limit) {              // 미리 알려 준 크기가 이미 넘음 → 읽지 않고 오류 (본문은 나중에 discardBody가 처리)
      reject(tooLarge);
      return;
    }
    const chunks = [];
    let size = 0;
    let done = false;
    function finish(error, value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    }
    const timer = setTimeout(function () {
      const slow = new HttpError(408, 'REQUEST_TIMEOUT', '요청을 받는 데 너무 오래 걸렸어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
      slow.closeConnection = true;       // 남은 본문을 기다리지 않고 답한 뒤 연결을 끊음
      req.pause();
      finish(slow);
    }, bodyDeadline(declared >= 0 ? declared : limit));
    req.on('data', function (chunk) {
      if (done) return;
      size += chunk.length;
      if (size > limit) {                // 크기를 안 알려 주고 많이 보냄 → 그만 받고 오류
        chunks.length = 0;
        finish(tooLarge);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      finish(null, Buffer.concat(chunks));
    });
    req.on('error', function () {
      finish(abortedError());            // 'aborted' 등: 브라우저가 끊음
    });
    req.on('close', function () {
      if (!req.complete) finish(abortedError());
    });
  });
}

// 요청 본문을 JSON 객체로 읽기 (비어 있으면 {})
export async function readJson(req, limit) {
  const buffer = await readBody(req, limit);
  if (buffer.length === 0) return {};
  try {
    const value = JSON.parse(buffer.toString('utf8'));
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (error) {
    // 아래에서 오류로 알림
  }
  throw new HttpError(400, 'INVALID_JSON', '요청 형식이 올바르지 않아요. 페이지를 새로고침한 뒤 다시 시도해 주세요.');
}

// 압축해서 보낼 만한 글자 형식인지
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg\+xml)/;

// 브라우저가 gzip 압축을 받을 수 있는지 (Accept-Encoding: gzip, q=0이면 안 받음)
function acceptsGzip(req) {
  return String(req.headers['accept-encoding'] || '').split(',').some(function (item) {
    const parts = item.trim().split(';');
    if (parts[0].trim().toLowerCase() !== 'gzip') return false;
    const q = /q=([0-9.]+)/.exec(parts.slice(1).join(';'));
    return !q || Number(q[1]) > 0;
  });
}

// If-None-Match에 지금 ETag가 들어 있는지 (브라우저가 가진 것과 같으면 304로 '그대로 써'라고 답함)
function etagMatches(req, etag) {
  const header = String(req.headers['if-none-match'] || '');
  if (!header) return false;
  return header.split(',').some(function (item) {
    const tag = item.trim().replace(/^W\//, '');
    return tag === '*' || tag === etag;
  });
}

// 내용 응답 보내기 (압축·ETag·HEAD 요청까지 한 번에 처리)
//   entity: { type: 'text/html; charset=utf-8', body: Buffer, etag(선택), gzip(선택: 미리 압축해 둔 Buffer) }
//   options.etag: true면 내용으로 ETag를 만들어 304를 지원
export function sendEntity(req, res, status, entity, headers, options) {
  const opt = options || {};
  let body = Buffer.isBuffer(entity.body) ? entity.body : Buffer.from(String(entity.body));
  const compressible = COMPRESSIBLE.test(entity.type) && body.length >= 1024; // 1KB보다 작으면 압축 효과가 거의 없음
  const useGzip = compressible && acceptsGzip(req);
  let etag = entity.etag || (opt.etag ? '"' + crypto.createHash('sha1').update(body).digest('base64url') + '"' : '');
  if (etag && useGzip) etag = etag.slice(0, -1) + '-gz"'; // 압축한 내용은 다른 ETag (같은 주소라도 내용 바이트가 다르므로)

  const head = Object.assign({}, headers || {});
  if (compressible) head['Vary'] = 'Accept-Encoding';      // 압축 여부에 따라 내용이 다르다고 캐시에 알림
  if (etag) head['ETag'] = etag;

  if (etag && status === 200 && etagMatches(req, etag)) {  // 브라우저가 가진 것과 같음 → 내용 없이 304
    res.writeHead(304, head);
    res.end();
    return;
  }
  if (useGzip) {
    body = entity.gzip || zlib.gzipSync(body);
    head['Content-Encoding'] = 'gzip';
  }
  head['Content-Type'] = entity.type;
  head['Content-Length'] = body.length;
  res.writeHead(status, head);
  res.end(req.method === 'HEAD' ? undefined : body);       // HEAD 요청은 헤더만
}

// JSON 응답 (API 응답은 저장하지 않게 no-store)
export function sendJson(req, res, status, value, headers) {
  const body = Buffer.from(JSON.stringify(value));
  sendEntity(req, res, status, { type: 'application/json; charset=utf-8', body: body }, Object.assign({ 'Cache-Control': 'no-store' }, headers || {}));
}

// 내용 없는 성공 응답 (204)
export function sendNoContent(res, headers) {
  res.writeHead(204, Object.assign({ 'Cache-Control': 'no-store' }, headers || {}));
  res.end();
}

// 오류 응답: { error: { code, message, field } }
export function sendError(req, res, error) {
  if (res.headersSent) {                // 이미 보내기 시작했으면 연결만 끊음
    res.destroy();
    return;
  }
  const known = error instanceof HttpError;
  if (!known) console.error('[서버 오류] ' + (error && error.stack ? error.stack : error));
  const status = known ? error.status : 500;
  const body = {
    error: {
      code: known ? error.code : 'SERVER_ERROR',
      message: known ? error.message : '서버에 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.'
    }
  };
  if (known && error.field) body.error.field = error.field;
  if (known && error.extra) Object.assign(body, error.extra);   // 예: { error: {...}, card: {...} }
  sendJson(req, res, status, body, known ? error.headers : {});
}

// HTML 글자 안전하게 (& < > " ' 를 글자 그대로 보이게 바꿈)
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}

const LINE_BREAKS = new RegExp('[\\u2028\\u2029]', 'g'); // 눈에 안 보이는 줄 구분 문자 두 가지

// <script> 안에 넣을 JSON: '</script>'로 태그가 끝나 버리지 않게 < > & 와 줄 구분 문자를 \u 글자로 바꿈
export function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(LINE_BREAKS, function (ch) {
      return '\\u' + ch.charCodeAt(0).toString(16);   // U+2028·U+2029: 자바스크립트가 줄바꿈으로 읽는 글자
    });
}
