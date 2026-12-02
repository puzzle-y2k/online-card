// ===== 요청 나눠 주기 (라우터) =====
// 들어온 주소를 보고 알맞은 곳으로 보낸다.
//   /api/…        → 아래 ROUTES 표의 함수 (JSON)
//   /c/:slug      → 공개 명함 페이지 (seo.js)
//   /robots.txt, /sitemap.xml, /<IndexNow 키>.txt
//   그 밖         → 정적 파일 (static.js), 없으면 404 페이지
import { LIMITS, config } from './config.js';
import { HttpError, discardBody, notFound, requestOrigin, sendEntity, sendError, sendJson, setSecurityHeaders } from './http.js';
import { ensureStorage, storageError, storageOk } from './db.js';
import * as auth from './auth.js';
import * as account from './account.js';
import * as cards from './cards.js';
import * as company from './company.js';
import * as files from './files.js';
import * as stats from './stats.js';
import { indexNowKeyPath } from './indexnow.js';
import { renderCardPage, robotsTxt, sitemapXml } from './seo.js';
import { sendNotFoundPage, serveStatic } from './static.js';
import { lanUrls } from './util.js';

// GET /api/health → { ok: true } (api_script.js가 '서버가 있는지' 알아볼 때 씀)
function health(req, res) {
  sendJson(req, res, 200, { ok: true });
}

// GET /api/config → 화면이 알아야 할 서버 설정
function getConfig(req, res) {
  const port = (req.socket && req.socket.localPort) || config.port;
  sendJson(req, res, 200, {
    mode: 'server',
    publicUrl: config.publicUrl || null,                // 없으면 화면이 지금 주소(location.origin)를 씀
    lanUrls: config.publicUrl ? [] : lanUrls(config.host, port), // 같은 와이파이의 휴대폰으로 QR을 시험할 때 쓸 주소 (HOST가 127.0.0.1 등이면 [])
    maxFileSize: LIMITS.fileSize,
    maxCards: LIMITS.maxCards,
    indexNow: config.indexNow
  });
}

// API 주소표: [방법, 주소(글자 또는 정규식), 할 일]. 정규식의 ( ) 부분이 params로 들어감
const ROUTES = [
  ['GET', '/api/health', health],
  ['GET', '/api/config', getConfig],
  ['POST', '/api/auth/signup', auth.signup],
  ['POST', '/api/auth/login', auth.login],
  ['POST', '/api/auth/logout', auth.logout],
  ['GET', '/api/auth/me', auth.me],
  ['PATCH', '/api/account', auth.updateAccount],
  ['DELETE', '/api/account', account.deleteAccount],
  ['POST', '/api/account/password', auth.changePassword],
  ['POST', '/api/account/email', auth.changeEmail],
  ['GET', '/api/account/export', account.exportAccount],
  ['GET', '/api/cards', cards.listCards],
  ['PUT', /^\/api\/cards\/([^/]+)$/, cards.putCard],
  ['DELETE', /^\/api\/cards\/([^/]+)$/, cards.deleteCard],
  ['PATCH', /^\/api\/cards\/([^/]+)\/slug$/, cards.changeSlug],
  ['PUT', /^\/api\/files\/([^/]+)$/, files.uploadFile],
  ['GET', /^\/api\/files\/([^/]+)$/, files.getFile],
  ['DELETE', /^\/api\/files\/([^/]+)$/, files.deleteFile],
  ['GET', '/api/stats', stats.getStats],
  ['GET', '/api/company', company.getCompany],
  ['PUT', '/api/company', company.putCompany],
  ['DELETE', '/api/company', company.deleteCompany],
  ['GET', /^\/api\/public\/cards\/([^/]+)$/, cards.getPublicCard],
  ['POST', /^\/api\/public\/cards\/([^/]+)\/events$/, stats.postEvent]
];

// 주소가 표의 주소와 맞으면 params 배열, 아니면 null
function matchPath(pattern, pathname) {
  if (typeof pattern === 'string') return pattern === pathname ? [] : null;
  const match = pattern.exec(pathname);
  return match ? match.slice(1) : null;
}

// 다른 사이트가 몰래 보낸 요청(CSRF) 막기: 우리 화면만 붙이는 X-Requested-With 헤더 + Origin이 있으면 우리 주소여야 함
function checkCsrf(req) {
  const marker = String(req.headers['x-requested-with'] || '').toLowerCase();
  const origin = req.headers.origin;
  const sameSite = !origin || origin === requestOrigin(req) || (config.publicUrl !== '' && origin === config.publicUrl);
  if (marker !== 'onlinecard' || !sameSite) {
    throw new HttpError(403, 'CSRF', '보안 확인에 실패했어요. 페이지를 새로고침한 뒤 다시 시도해 주세요.');
  }
}

// /api/… 요청 처리
async function handleApi(req, res, pathname, query) {
  const method = req.method === 'HEAD' ? 'GET' : req.method;   // HEAD는 GET과 같게 (내용만 안 보냄)
  const allowed = [];
  for (const route of ROUTES) {
    const params = matchPath(route[1], pathname);
    if (!params) continue;
    if (route[0] !== method) {
      allowed.push(route[0]);
      continue;
    }
    if (method !== 'GET' && !pathname.startsWith('/api/public/')) {
      checkCsrf(req);                                   // 공개 기록(/api/public/)은 누구나 보냄
      // 저장이 막혀 있으면 그 자리에서 다시 저장해 보고, 그래도 안 되면 받지 않음 (조용히 잃지 않게). 로그아웃은 언제나 됨
      if (!storageOk() && pathname !== '/api/auth/logout' && !(await ensureStorage())) {
        throw storageError();
      }
    }
    await route[2](req, res, params, query);
    return;
  }
  if (allowed.length > 0) throw new HttpError(405, 'METHOD_NOT_ALLOWED', '지원하지 않는 요청 방식이에요.', '', { Allow: allowed.join(', ') });
  throw notFound('요청한 기능을 찾을 수 없어요.');
}

// 위험한 주소인지: 상위 폴더(..), 인코딩한 점(%2e), 역슬래시, NUL 글자 → 무조건 404
function unsafePath(rawPath) {
  if (!rawPath.startsWith('/')) return true;
  if (/\\|%5c|%00|%2e|\0/i.test(rawPath)) return true;
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch (error) {
    return true;                                 // %가 망가진 주소
  }
  if (/[\\\0]/.test(decoded)) return true;
  return decoded.split('/').some(function (part) {
    return part === '..' || part === '.';
  });
}

// IndexNow 키 파일 (/<키>.txt): 내용은 키 그대로
function indexNowKeyFile(req, res) {
  sendEntity(req, res, 200, { type: 'text/plain; charset=utf-8', body: Buffer.from(config.indexNowKey) }, { 'Cache-Control': 'no-cache' });
}

// 모든 요청이 처음 들어오는 곳 (server.js의 http.createServer에 넘김)
export async function handleRequest(req, res) {
  setSecurityHeaders(req, res);
  const raw = String(req.url || '/');
  const questionMark = raw.indexOf('?');
  const rawPath = questionMark >= 0 ? raw.slice(0, questionMark) : raw;
  const isApi = rawPath === '/api' || rawPath.startsWith('/api/');
  try {
    if (unsafePath(rawPath)) throw notFound();
    const pathname = decodeURIComponent(rawPath);
    const parsed = new URL(raw, 'http://localhost');   // ? 뒤를 읽기 위해서만 씀 (주소 앞부분은 쓰지 않음)
    if (isApi) {
      await handleApi(req, res, pathname, parsed.searchParams);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('지원하지 않는 요청 방식이에요.');
      return;
    }
    if (pathname === '/robots.txt') return robotsTxt(req, res);
    if (pathname === '/sitemap.xml') return sitemapXml(req, res);
    if (indexNowKeyPath() && pathname === indexNowKeyPath()) return indexNowKeyFile(req, res);
    const card = /^\/c\/([^/]+)\/?$/.exec(pathname);
    if (card) return renderCardPage(req, res, card[1], parsed.search);
    await serveStatic(req, res, pathname === '/' ? 'index.html' : pathname.slice(1)); // GET / → index.html
  } catch (error) {
    try {
      if (req.destroyed && !(error instanceof HttpError)) return;  // 브라우저가 이미 끊은 요청: 서버 오류가 아니므로 조용히 끝냄
      if (error && error.closeConnection) {             // 너무 느린 요청: 남은 본문을 기다리지 않고 답한 뒤 연결을 끊음
        if (!res.headersSent) res.setHeader('Connection', 'close');
        res.on('finish', function () {
          if (req.socket) req.socket.destroy();
        });
      } else {
        await discardBody(req, res);                    // 다 받지 않은 본문(올리던 파일 등)을 먼저 정리해야 브라우저가 답을 읽음
      }
      if (isApi) {
        sendError(req, res, error);
      } else if (error instanceof HttpError && error.status === 404) {
        await sendNotFoundPage(req, res);
      } else {
        console.error('[서버 오류] ' + (error && error.stack ? error.stack : error));
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('서버에 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.');
        }
      }
    } catch (inner) {
      res.destroy();                                    // 답을 보내는 것조차 실패하면 연결을 끊음
    }
  }
}

// 서버가 켜져 있는 동안 주기적으로 하는 정리 (unref: 이 타이머 때문에 서버가 안 꺼지는 일이 없게)
export function startBackgroundJobs() {
  setInterval(auth.sweepSessions, 60 * 60 * 1000).unref();          // 1시간마다 기한이 지난 세션 지우기
  setInterval(stats.sweepRecent, 5 * 60 * 1000).unref();            // 5분마다 30분이 지난 반복 기록 지우기
  const sweepFiles = function () {
    files.sweepOrphanFiles().catch(function (error) {
      console.error('[파일 정리] ' + error.message);
    });
  };
  setTimeout(sweepFiles, 60 * 1000).unref();                        // 켜고 1분 뒤, 그 뒤로 6시간마다 주인 없는 파일 정리
  setInterval(sweepFiles, 6 * 60 * 60 * 1000).unref();
}
