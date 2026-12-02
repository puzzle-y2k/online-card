// ===== 공개 명함 페이지(/c/주소)와 검색엔진용 파일 =====
// /c/k3x9a2q 를 열면 view.html에 그 명함의 제목·설명·공유 미리보기(OG)·구조화 데이터(JSON-LD)를 미리 넣어서 보낸다.
// 그래서 자바스크립트를 실행하지 않는 검색엔진·카카오톡 미리보기도 이름과 직함을 읽을 수 있다.
// 명함 정보 자체는 <script type="application/json" id="cardData">에 넣어 주고, 화면은 view_script.js가 그린다.
// 제목·설명·JSON-LD는 화면과 똑같이 template_script.js의 함수로 만든다 (shared.js).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { allRows } from './db.js';
import { escapeHtml, jsonForScript, publicBase, sendEntity } from './http.js';
import { isSearchable, publicPayload, resolveSlug } from './cards.js';
import { buildJsonLd, cardHeadline, cardSummary } from './shared.js';
import { seoulDate } from './util.js';

const VIEW_FILE = path.join(ROOT, 'view.html');
const OG_IMAGE = path.join(ROOT, 'assets', 'og-image.png');
const SITE_NAME = '온라인 명함';
const DESCRIPTION_TAG = /<meta\s[^>]*name\s*=\s*["']description["'][^>]*>/i;

let viewCache = null;   // { mtimeMs, html } view.html을 고치면 다음 요청부터 반영

function viewHtml() {
  const stat = fs.statSync(VIEW_FILE);
  if (!viewCache || viewCache.mtimeMs !== stat.mtimeMs) viewCache = { mtimeMs: stat.mtimeMs, html: fs.readFileSync(VIEW_FILE, 'utf8') };
  return viewCache.html;
}

// <meta> 태그 한 줄 (값은 HTML 글자로 안전하게)
function metaTag(attr, key, content) {
  return '<meta ' + attr + '="' + key + '" content="' + escapeHtml(content) + '">';
}

// view.html의 <head>를 이 명함에 맞게 바꿈
//   지금 있는 같은 종류의 태그(제목·설명·OG·robots·canonical·JSON-LD·cardData)는 지우고 새로 넣는다
function injectHead(html, title, description, tags) {
  let out = html
    .replace(/<base\b[^>]*>\s*/gi, '')
    .replace(/<meta\s[^>]*(?:name|property)\s*=\s*["'](?:robots|og:[^"']*|twitter:[^"']*)["'][^>]*>\s*/gi, '')
    .replace(/<link\s[^>]*rel\s*=\s*["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi, '')
    .replace(/<script\b[^>]*id\s*=\s*["']cardData["'][^>]*>[\s\S]*?<\/script>\s*/gi, '');
  const extra = tags.slice();
  const titleTag = '<title>' + escapeHtml(title) + '</title>';
  const descriptionTag = metaTag('name', 'description', description);
  // 바꿔 넣을 때는 함수로 넘김: 명함 글자에 '$&' 같은 기호가 있어도 replace가 특수 기호로 읽지 않게
  if (/<title>[\s\S]*?<\/title>/i.test(out)) {
    out = out.replace(/<title>[\s\S]*?<\/title>/i, function () {
      return titleTag;                          // 원래 제목 자리에 새 제목
    });
  } else {
    extra.unshift(titleTag);
  }
  if (DESCRIPTION_TAG.test(out)) {
    out = out.replace(DESCRIPTION_TAG, function () {
      return descriptionTag;                    // 원래 설명 자리에 새 설명
    });
  } else {
    extra.unshift(descriptionTag);
  }
  out = out.replace(/<head\b[^>]*>/i, function (head) {
    return head + '\n    <base href="/">';     // <head>의 맨 첫 칸: /c/ 아래에서도 상대 주소(template_style.css 등)가 맨 위 폴더를 가리키게
  });
  return out.replace(/<\/head>/i, function () {
    return '    ' + extra.join('\n    ') + '\n</head>';
  });
}

// 명함 페이지 HTML 만들기 (payload: { status, … } — cards.js의 publicPayload)
function buildPage(req, payload) {
  const base = publicBase(req);
  const tags = [];
  let title;
  let description;
  let noindex = true;

  if (payload.status === 'ok') {
    const card = payload.card;
    const headline = cardHeadline(card);            // '김하늘 | 브랜드 디자이너 · 하늘스튜디오'
    const url = base + '/c/' + payload.slug;
    title = headline + ' - ' + SITE_NAME;
    description = cardSummary(card);
    noindex = card.searchable === false;            // 검색 노출을 끈 명함은 '수집하지 마세요'
    tags.push(metaTag('property', 'og:title', headline));
    tags.push(metaTag('property', 'og:description', description));
    tags.push(metaTag('property', 'og:type', 'profile'));
    tags.push(metaTag('property', 'og:url', url));
    tags.push(metaTag('property', 'og:site_name', SITE_NAME));
    tags.push(metaTag('property', 'og:locale', 'ko_KR'));
    if (fs.existsSync(OG_IMAGE)) tags.push(metaTag('property', 'og:image', base + '/assets/og-image.png'));
    tags.push(metaTag('name', 'twitter:card', 'summary_large_image'));
    tags.push('<link rel="canonical" href="' + escapeHtml(url) + '">');
    const jsonLd = buildJsonLd(card);
    if (jsonLd) tags.push('<script type="application/ld+json">' + jsonForScript(jsonLd) + '</script>');
  } else if (payload.status === 'inactive') {
    title = '더 이상 사용하지 않는 명함이에요 - ' + SITE_NAME;
    description = (payload.company ? payload.company + '에서 ' : '') + '더 이상 사용하지 않는 명함이에요.';
  } else {
    title = '명함을 찾을 수 없어요 - ' + SITE_NAME;
    description = '주소가 바뀌었거나 지워진 명함이에요. 받은 주소를 다시 확인해 주세요.';
  }
  if (noindex) tags.push(metaTag('name', 'robots', 'noindex'));
  tags.push('<script type="application/json" id="cardData">' + jsonForScript(payload) + '</script>'); // 화면이 읽을 명함 정보
  return { html: injectHead(viewHtml(), title, description, tags), noindex: noindex };
}

// 다른 주소로 보내기 (301: 영구 이동). 브라우저가 이 안내를 저장해 두지 않게 no-store
//  (옛 주소로 되돌리는 경우에 저장된 안내 때문에 주소가 빙빙 도는 일을 막음)
function redirect(res, location) {
  res.writeHead(301, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

// GET /c/:slug → 명함 페이지 (200 · 없으면 404 · 비활성 직원 명함은 410 · 예전 주소는 301)
//   search: 주소의 ? 뒤 ('?src=qr' 처럼, 옮겨 갈 때 그대로 붙여 줌)
export function renderCardPage(req, res, rawSlug, search) {
  const slug = rawSlug.toLowerCase();
  if (slug !== rawSlug && /^[a-z0-9-]{1,40}$/.test(slug)) {
    redirect(res, '/c/' + slug + search);           // 대문자로 친 주소 → 소문자 주소
    return;
  }
  const found = resolveSlug(slug);
  if (found.status === 'moved') {
    redirect(res, '/c/' + found.slug + search);     // 예전 주소 → 지금 주소 (?src=qr 등은 그대로)
    return;
  }
  const payload = publicPayload(found);
  const status = payload.status === 'ok' ? 200 : payload.status === 'inactive' ? 410 : 404;
  const page = buildPage(req, payload);
  const headers = { 'Cache-Control': 'no-cache' };
  if (page.noindex) headers['X-Robots-Tag'] = 'noindex';
  sendEntity(req, res, status, { type: 'text/html; charset=utf-8', body: Buffer.from(page.html) }, headers, { etag: true });
}

// GET /robots.txt: 명함 페이지는 수집해도 되고, API와 대시보드는 수집하지 말라고 알림
export function robotsTxt(req, res) {
  const body = [
    'User-agent: *',
    'Allow: /c/',
    'Disallow: /api/',
    'Disallow: /card.html',
    '',
    'Sitemap: ' + publicBase(req) + '/sitemap.xml',
    ''
  ].join('\n');
  sendEntity(req, res, 200, { type: 'text/plain; charset=utf-8', body: Buffer.from(body) }, { 'Cache-Control': 'no-cache' }, { etag: true });
}

// XML 글자 안전하게
function xmlEscape(text) {
  return String(text).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch];
  });
}

// GET /sitemap.xml: 검색 노출을 켠 활성 명함의 주소 목록 (lastmod = 마지막으로 고친 날)
export function sitemapXml(req, res) {
  const base = publicBase(req);
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
  allRows('cards').filter(isSearchable).sort(function (a, b) {
    return b.updatedAt.localeCompare(a.updatedAt);  // 최근에 고친 명함이 위
  }).forEach(function (record) {
    lines.push('  <url><loc>' + xmlEscape(base + '/c/' + record.slug) + '</loc><lastmod>' + seoulDate(Date.parse(record.updatedAt)) + '</lastmod></url>');
  });
  lines.push('</urlset>', '');
  sendEntity(req, res, 200, { type: 'application/xml; charset=utf-8', body: Buffer.from(lines.join('\n')) }, { 'Cache-Control': 'no-cache' }, { etag: true });
}
