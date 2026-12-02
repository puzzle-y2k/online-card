// ===== 조회·클릭 기록과 통계 =====
// 공개 명함 페이지가 '열렸다(view)', '전화 버튼을 눌렀다(call)' 같은 일을 알려 오면 명함별·날짜별(한국 날짜) 숫자만 1씩 올린다.
// 누가 봤는지(IP·브라우저 정보·어디서 왔는지)는 저장하지 않는다. 같은 사람의 반복을 거르는 데만 메모리에서 잠깐 쓴다.
// 세지 않는 것: 명함 주인 자신, 검색엔진 로봇·미리보기 봇, 같은 사람이 30분 안에 같은 일을 다시 한 것,
// 한 IP가 명함 하나에 하루 동안 항목마다 LIMITS.statsPerIpPerDay번(20번)을 넘게 더하려는 것 (브라우저 정보를 바꿔 가며 부풀리기 막기).
// 들어온 길(QR·검색·AI)은 방문자의 브라우저가 알려 주는 값(?src=, 이전 페이지)이라 꾸밀 수 있다 → 통계는 '대략적인 숫자'다.
import crypto from 'node:crypto';
import { LIMITS, config } from './config.js';
import { changed, getRow, putRow } from './db.js';
import { clientIp, discardBody, readJson, requestOrigin, sendJson, sendNoContent } from './http.js';
import { readSession, requireUser } from './auth.js';
import { cardsOf, resolveSlug } from './cards.js';
import { createLimiter } from './ratelimit.js';
import { addDays, seoulDate, sha256 } from './util.js';

// 통계 항목 (card_script.js의 STAT_KEYS와 같음): 조회수, 들어온 길 4가지, 버튼 6가지
export const STAT_KEYS = ['views', 'qr', 'link', 'search', 'ai', 'saves', 'call', 'sms', 'email', 'sns', 'works'];
const EVENT_TYPES = ['view', 'saves', 'call', 'sms', 'email', 'sns', 'works'];         // 페이지가 보낼 수 있는 일
const BOT_PATTERN = /bot|crawl|spider|slurp|facebookexternalhit|kakaotalk-scrap|HeadlessChrome|preview/i; // 사람이 아닌 방문
const AI_HOSTS = ['chatgpt.com', 'chat.openai.com', 'perplexity.ai', 'claude.ai', 'gemini.google.com', 'copilot.microsoft.com'];
const AI_WORDS = ['chatgpt', 'openai', 'perplexity', 'claude', 'gemini', 'copilot'];  // ?src=chatgpt 처럼 이름만 온 경우
const SEARCH_HOSTS = [                                                                 // 검색엔진 주소 (google.co.kr, search.naver.com 등)
  /(^|\.)google(\.[a-z]{2,3}){1,2}$/,
  /(^|\.)bing\.com$/,
  /(^|\.)naver\.com$/,
  /(^|\.)daum\.net$/,
  /(^|\.)duckduckgo\.com$/,
  /(^|\.)yahoo(\.[a-z]{2,3}){1,2}$/
];
const REPEAT_MS = 30 * 60 * 1000;                 // 같은 사람의 같은 일은 30분에 한 번만 셈

const MAX_MEMORY_KEYS = 200000;                    // 아래 두 기록의 최대 개수 (넘으면 새 기록은 세지 않음: 메모리 지키기)
const eventsPerIp = createLimiter(120, 60 * 1000); // 한 IP에서 1분에 120번까지만 받음
const recent = new Map();                          // '방문자|명함|일' → 다시 셀 수 있는 시각 (메모리에만)
const ipDaily = new Map();                         // 해시('IP|명함|항목') → 오늘 더한 횟수 (메모리에만, 날이 바뀌면 비움)
let salt = { day: '', value: '' };                 // 방문자 구분용 무작위 값: 날마다 새로 만들어서 날이 바뀌면 같은 사람도 알아볼 수 없음

// 도메인이 같거나 그 하위 도메인인지 (www.claude.ai → claude.ai 인정)
function hostMatches(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

// 주소나 낱말에서 도메인만: 'https://www.google.com/search?q=…' → 'www.google.com', 'chatgpt.com' → 'chatgpt.com'
function hostOf(text) {
  const value = String(text || '').trim().toLowerCase();
  if (!value) return '';
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(value) ? value : 'https://' + value).hostname;
  } catch (error) {
    return '';
  }
}

// 조회가 어디서 왔는지 4가지로 나눔: qr · ai · search · link
//   src: 주소의 ?src= 값(QR은 'qr', AI 서비스가 붙이는 utm_source 등), ref: 이 페이지로 오기 전 페이지 주소
export function classifyView(src, ref) {
  const source = String(src || '').trim().toLowerCase();
  if (source === 'qr') return 'qr';
  const srcHost = hostOf(source);
  const refHost = hostOf(ref);
  const fromAi = AI_HOSTS.some(function (domain) {
    return hostMatches(srcHost, domain) || hostMatches(refHost, domain);
  }) || (srcHost !== '' && AI_WORDS.includes(srcHost.split('.')[0]));
  if (fromAi) return 'ai';                         // (gemini.google.com이 google 검색으로 잡히지 않게 AI를 먼저 봄)
  if (SEARCH_HOSTS.some(function (pattern) {
    return pattern.test(refHost);
  })) return 'search';
  return 'link';
}

// 사람이 아닌 방문(검색엔진 로봇, 카카오톡·페이스북 미리보기 봇 등)인지
export function isBot(userAgent) {
  return !userAgent || BOT_PATTERN.test(userAgent);
}

// 방문자 구분 값: SHA-256(오늘의 무작위 값 + IP + 브라우저 정보). 원래 IP·브라우저 정보는 남지 않음
function visitorId(req, userAgent) {
  const day = seoulDate();
  if (salt.day !== day) {
    salt = { day: day, value: crypto.randomBytes(32).toString('hex') };
    recent.clear();                                // 어제 기록은 오늘 방문자와 비교할 수 없으니 비움
    ipDaily.clear();
  }
  return sha256(salt.value + '|' + clientIp(req) + '|' + userAgent);
}

// 다른 사이트가 보낸 기록인지 (Origin 헤더가 있고 우리 주소가 아니면 숫자 부풀리기로 보고 세지 않음)
function fromOtherSite(req) {
  const origin = req.headers.origin;
  return Boolean(origin) && origin !== requestOrigin(req) && origin !== config.publicUrl;
}

// 30분이 지난 반복 기록 정리 (서버가 5분마다 부름)
export function sweepRecent() {
  const now = Date.now();
  recent.forEach(function (until, key) {
    if (until <= now) recent.delete(key);
  });
}

// 명함 하나의 하루 숫자를 올림
function addCounts(cardId, day, keys) {
  const byDay = getRow('stats', cardId) || putRow('stats', cardId, {}); // { '2026-11-30': { views: 3, qr: 2 } }
  const counts = byDay[day] || (byDay[day] = {});
  keys.forEach(function (key) {
    counts[key] = (counts[key] || 0) + 1;
  });
  changed();
}

// 기록 하나를 셀지 정하고 셈 (세지 않는 경우는 조용히 무시)
function recordEvent(req, slug, body) {
  if (!body || !EVENT_TYPES.includes(body.type)) return;
  if (!eventsPerIp.hit(clientIp(req)).ok) return;  // 너무 많이 보내는 IP
  const userAgent = String(req.headers['user-agent'] || '');
  if (isBot(userAgent) || fromOtherSite(req)) return;
  const found = resolveSlug(slug);                 // 예전 주소로 온 기록도 지금 명함에 셈
  const record = found.record;
  if (!record || record.active === false) return;
  const session = readSession(req);
  if (session && session.user.id === record.ownerId) return; // 주인이 자기 명함을 본 것은 세지 않음

  const now = Date.now();
  const key = visitorId(req, userAgent) + '|' + record.id + '|' + body.type;
  if (recent.get(key) > now) return;               // 30분 안에 같은 일을 또 함
  const ipKey = sha256(salt.value + '|' + clientIp(req) + '|' + record.id + '|' + body.type); // 브라우저 정보와 상관없이 IP 기준
  const ipCount = ipDaily.get(ipKey) || 0;
  if (ipCount >= LIMITS.statsPerIpPerDay) return;  // 한 IP가 오늘 이 명함에 이 항목을 이미 많이 더함
  if (recent.size >= MAX_MEMORY_KEYS || (!ipDaily.has(ipKey) && ipDaily.size >= MAX_MEMORY_KEYS)) return; // 기록이 꽉 참
  recent.set(key, now + REPEAT_MS);
  ipDaily.set(ipKey, ipCount + 1);
  const keys = body.type === 'view' ? ['views', classifyView(body.src, body.ref)] : [body.type]; // 조회는 '조회수'와 '들어온 길'을 함께
  addCounts(record.id, seoulDate(now), keys);
}

// 명함 하나의 날짜별 통계 (from~to, 기록이 없는 날은 뺌, 항목은 11가지 모두 채움)
export function statsBetween(cardId, from, to) {
  const byDay = getRow('stats', cardId) || {};
  const result = {};
  Object.keys(byDay).sort().forEach(function (day) {
    if (day < from || day > to) return;
    const counts = {};
    STAT_KEYS.forEach(function (key) {
      counts[key] = Number(byDay[day][key]) || 0;
    });
    result[day] = counts;
  });
  return result;
}

// ----- API -----
// POST /api/public/cards/:slug/events { type, src, ref } → 언제나 204 (셌는지는 알려 주지 않음)
export async function postEvent(req, res, params) {
  let body = null;
  let slow = false;
  try {
    body = await readJson(req, LIMITS.eventBody);   // 다른 작은 요청과 같은 시간 제한 (기본 5초 + 크기만큼)
  } catch (error) {
    body = null;                                   // 망가진 요청은 무시
    slow = Boolean(error && error.closeConnection);
  }
  try {
    recordEvent(req, String(params[0]).toLowerCase(), body);
  } catch (error) {
    console.error('[통계] 기록하지 못했어요: ' + error.message);
  }
  if (slow) {                                      // 너무 느린 요청: 남은 본문을 기다리지 않고 답한 뒤 연결을 끊음
    res.setHeader('Connection', 'close');
    res.on('finish', function () {
      if (req.socket) req.socket.destroy();
    });
  } else {
    await discardBody(req, res);
  }
  sendNoContent(res);
}

// GET /api/stats?days=90 → { from, to, cards: { 명함 id: { 날짜: { views, qr, … } } } } (내 개인 명함만)
export function getStats(req, res, params, query) {
  const user = requireUser(req);
  let days = parseInt(query.get('days'), 10);
  if (!Number.isFinite(days)) days = 90;
  days = Math.min(LIMITS.statsMaxDays, Math.max(1, days));   // 1~365일
  const to = seoulDate();
  const from = addDays(to, -(days - 1));
  const cards = {};
  cardsOf(user.id, 'personal').forEach(function (record) {
    cards[record.id] = statsBetween(record.id, from, to);
  });
  sendJson(req, res, 200, { from: from, to: to, cards: cards });
}
