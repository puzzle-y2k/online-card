// ===== 정적 파일 (HTML·CSS·JS·이미지) =====
// 허락한 파일만 보낸다: 맨 위 폴더의 *.html *.css *.js *.png *.svg *.ico *.webmanifest *.txt (server.js 빼고), logos/와 assets/ 안의 파일.
// server/, tests/, data/, 점(.)으로 시작하는 파일, *.md, *.docx, package.json은 절대 보내지 않는다.
// 이름은 폴더 목록에 있는 이름과 글자 하나까지(대소문자 포함) 같아야 한다.
// (macOS 디스크는 대소문자를 가리지 않아서, 그냥 열면 /SERVER.JS 같은 주소로 server.js가 열릴 수 있기 때문)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT } from './config.js';
import { sendEntity } from './http.js';

const ROOT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(html|css|js|png|svg|ico|webmanifest|txt)$/; // 맨 위 폴더에서 보낼 수 있는 이름
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;          // 폴더·파일 이름 한 칸: 점으로 시작 금지(숨김 파일), 한글·공백 없음
const OPEN_FOLDERS = ['logos', 'assets'];                  // 안의 파일을 모두 보낼 수 있는 폴더
const NEVER = /\.(md|docx)$/i;                             // 어디에 있든 보내지 않는 형식
const BLOCKED = ['server.js'];                             // 맨 위 폴더에 있어도 보내지 않는 파일 (서버 코드)
const NOINDEX = ['card.html', 'view.html'];                // 검색 결과에 나오면 안 되는 페이지 (대시보드, # 뒤에 정보가 있는 옛 명함 주소)
const REAL_ROOT = fs.realpathSync(ROOT);                   // 바로가기(심볼릭 링크)로 밖의 파일을 열지 못하게 비교할 진짜 경로

// 확장자 → 파일 형식
const TYPES = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  png: 'image/png',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  webmanifest: 'application/manifest+json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  woff2: 'font/woff2',
  woff: 'font/woff',
  json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8'
};
const COMPRESSIBLE = /^(text\/|application\/(json|xml|manifest\+json)|image\/svg\+xml)/;

const fileCache = new Map();  // 경로 → { mtimeMs, size, entity } (같은 파일을 매번 읽고 압축하지 않게)
const listCache = new Map();  // 폴더 → { at: 읽은 시각, names: 이름 목록 }

// 내장 404 페이지 (notfound.html이 아직 없을 때)
const BUILTIN_404 = Buffer.from([
  '<!DOCTYPE html>',
  '<html lang="ko">',
  '<head>',
  '    <meta charset="UTF-8">',
  '    <meta name="viewport" content="width=device-width, initial-scale=1.0">',
  '    <meta name="robots" content="noindex">',
  '    <title>페이지를 찾을 수 없어요 - 온라인 명함</title>',
  '</head>',
  '<body>',
  '    <main>',
  '        <h1>페이지를 찾을 수 없어요</h1>',
  '        <p>주소가 바뀌었거나 없는 페이지예요. 주소를 다시 확인해 주세요.</p>',
  '        <p><a href="/">온라인 명함 처음 화면으로 가기</a></p>',
  '    </main>',
  '</body>',
  '</html>',
  ''
].join('\n'));

// 보내도 되는 경로인지 (이름 규칙만 봄)
function allowedPath(rel) {
  const parts = rel.split('/');
  if (!parts.every(function (part) {
    return SAFE_NAME.test(part);
  })) return false;
  if (NEVER.test(rel)) return false;
  if (parts.length === 1) return ROOT_FILE.test(rel) && !BLOCKED.includes(rel);
  return OPEN_FOLDERS.includes(parts[0]);
}

// 폴더 안의 이름 목록 (2초 동안은 읽어 둔 것을 씀)
async function namesIn(dir) {
  const hit = listCache.get(dir);
  if (hit && Date.now() - hit.at < 2000) return hit.names;
  let names;
  try {
    names = new Set(await fs.promises.readdir(dir));
  } catch (error) {
    names = new Set();
  }
  listCache.set(dir, { at: Date.now(), names: names });
  return names;
}

// 경로의 모든 칸이 폴더 목록의 이름과 글자 그대로 같은지
async function existsExactly(rel) {
  let dir = ROOT;
  for (const part of rel.split('/')) {
    if (!(await namesIn(dir)).has(part)) return false;
    dir = path.join(dir, part);
  }
  return true;
}

// 보낼 파일 읽기 (바뀌지 않았으면 읽어 둔 것). → entity 또는 null
async function loadFile(rel) {
  if (!allowedPath(rel) || !(await existsExactly(rel))) return null;
  const full = path.join(ROOT, rel);
  let stat;
  try {
    stat = await fs.promises.stat(full);
    if (!stat.isFile()) return null;                                  // 폴더 등
    const real = await fs.promises.realpath(full);
    if (!real.startsWith(REAL_ROOT + path.sep)) return null;          // 바로가기로 프로젝트 밖을 가리킴
  } catch (error) {
    return null;
  }
  const hit = fileCache.get(rel);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit;

  const body = await fs.promises.readFile(full);
  const type = TYPES[path.extname(rel).slice(1).toLowerCase()] || 'application/octet-stream';
  const entity = {
    type: type,
    body: body,
    etag: '"' + crypto.createHash('sha1').update(body).digest('base64url') + '"',   // 내용이 같으면 같은 ETag
    gzip: COMPRESSIBLE.test(type) && body.length >= 1024 ? zlib.gzipSync(body) : null // 미리 압축해 둠
  };
  const result = { mtimeMs: stat.mtimeMs, size: stat.size, entity: entity, modified: stat.mtime.toUTCString() };
  fileCache.set(rel, result);
  return result;
}

// 정적 파일 보내기 (rel: 'index.html', 'logos/x.png' 처럼 앞의 /를 뗀 경로)
export async function serveStatic(req, res, rel) {
  const file = await loadFile(rel);
  if (!file) {
    await sendNotFoundPage(req, res);
    return;
  }
  const headers = { 'Cache-Control': 'no-cache', 'Last-Modified': file.modified }; // no-cache: 쓰기 전에 매번 ETag로 바뀌었는지 확인
  if (NOINDEX.includes(rel)) headers['X-Robots-Tag'] = 'noindex';
  sendEntity(req, res, 200, file.entity, headers);
}

// 404 페이지 (static 팀의 notfound.html, 없으면 내장 페이지)
export async function sendNotFoundPage(req, res) {
  const file = await loadFile('notfound.html');
  const body = file ? file.entity.body : BUILTIN_404;
  sendEntity(req, res, 404, { type: 'text/html; charset=utf-8', body: body }, { 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' });
}
