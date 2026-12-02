// ===== 회원가입·로그인·세션 =====
// 비밀번호는 scrypt로 바꾼 값(해시)만 저장하고, 로그인 상태는 무작위 세션 토큰을 쿠키(oc_sid)에 담아 알아본다.
// 서버에는 토큰 자체가 아니라 토큰의 SHA-256만 저장해서, db.json이 새어 나가도 남의 로그인을 흉내 낼 수 없다.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { LIMITS } from './config.js';
import { allEntries, allRows, changed, deleteRow, getRow, persist, putRow, touch, transaction } from './db.js';
import { HttpError, badInput, clientIp, cookieText, isHttps, readCookies, readJson, sendJson, sendNoContent } from './http.js';
import { createLimiter, tooManyRequests } from './ratelimit.js';
import { isEmail } from './shared.js';
import { nowIso, randomId, sha256 } from './util.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 };  // 계산을 일부러 무겁게 해서 비밀번호를 마구 넣어 보기 어렵게 함
const KEY_LENGTH = 64;
const DUMMY_SALT = crypto.randomBytes(16);        // 없는 이메일로 로그인할 때도 똑같이 계산해서 '가입된 이메일인지'를 시간으로 알 수 없게
const COOKIE = 'oc_sid';                          // 세션 쿠키 이름

// 횟수 제한 (계약서: 로그인 IP+이메일 15분 10번, IP 15분 30번 / 가입 IP 1시간 20번)
const loginPerEmail = createLimiter(10, 15 * 60 * 1000);
const loginPerIp = createLimiter(30, 15 * 60 * 1000);
const signupPerIp = createLimiter(20, 60 * 60 * 1000);
const passwordChecks = createLimiter(10, 15 * 60 * 1000); // 비밀번호 바꾸기·탈퇴에서 현재 비밀번호 확인 (사람마다)

// ----- 비밀번호 -----
// 비밀번호 → 'scrypt$N$r$p$소금$해시' 글자 (소금: 사람마다 다른 무작위 값이라 같은 비밀번호도 해시가 다름)
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(password), salt, KEY_LENGTH, SCRYPT_OPTIONS);
  return ['scrypt', SCRYPT_OPTIONS.N, SCRYPT_OPTIONS.r, SCRYPT_OPTIONS.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

// 비밀번호가 저장된 해시와 맞는지 (같은 시간이 걸리게 timingSafeEqual로 비교)
export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    await scrypt(String(password), DUMMY_SALT, KEY_LENGTH, SCRYPT_OPTIONS); // 없는 계정이어도 같은 시간 계산
    return false;
  }
  const options = { N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) };
  const expected = Buffer.from(parts[5], 'base64');
  const actual = await scrypt(String(password), Buffer.from(parts[4], 'base64'), expected.length, options);
  return crypto.timingSafeEqual(expected, actual);
}

// ----- 입력 검사 (계약서의 규칙과 한국어 안내) -----
export function cleanName(value) {
  const name = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim() : ''; // 줄바꿈 같은 제어 문자는 뺌
  const length = Array.from(name).length;                // 한글·이모지도 한 글자로 셈
  if (length < 1) throw badInput('이름을 입력해 주세요.', 'name');
  if (length > 20) throw badInput('이름은 20자까지 입력할 수 있어요.', 'name');
  return name;
}

export function cleanEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''; // 이메일은 소문자로 저장
  if (!email) throw badInput('이메일을 입력해 주세요.', 'email');
  if (email.length > 100 || !isEmail(email)) throw badInput('이메일 형식이 올바르지 않아요. 예: name@example.com', 'email');
  return email;
}

export function checkNewPassword(value, field) {
  const password = typeof value === 'string' ? value : '';
  if (password.length > 64) throw badInput('비밀번호는 64자까지 만들 수 있어요.', field);
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw badInput('비밀번호는 영문과 숫자를 섞어 8자 이상으로 만들어 주세요.', field);
  }
  return password;
}

// ----- 회원 -----
// 화면에 보내는 회원 정보 (비밀번호 해시 등은 빼고). marketing: 마케팅 정보 수신에 동의했는지
export function publicUser(user) {
  const agreements = user.agreements || {};
  return { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt, marketing: Boolean(agreements.marketing) };
}

// 마케팅 정보 수신 동의를 바꾸고 언제 바꿨는지 남김 (같은 값이면 아무것도 안 함) → 바뀌었으면 true
//   agreements.marketing: 동의한 시각(안 했으면 null) · marketingChangedAt: 마지막으로 바꾼 시각 · marketingHistory: 바꾼 기록(최근 50개)
function setMarketing(user, on, now) {
  const agreements = user.agreements || (user.agreements = { terms: null, privacy: null, marketing: null });
  if (Boolean(agreements.marketing) === on && agreements.marketingChangedAt) return false;
  agreements.marketing = on ? now : null;
  agreements.marketingChangedAt = now;
  const history = Array.isArray(agreements.marketingHistory) ? agreements.marketingHistory : [];
  history.push({ on: on, at: now });
  agreements.marketingHistory = history.slice(-50);
  return true;
}

function findUserByEmail(email) {
  return allRows('users').find(function (user) {
    return user.email === email;
  }) || null;
}

// ----- 세션 -----
// 로그인 시작: 무작위 토큰을 쿠키로 주고, 서버에는 토큰의 해시만 저장
function startSession(req, res, userId, remember) {
  const previous = readSession(req);
  if (previous) deleteRow('sessions', previous.id);              // 이 브라우저의 예전 세션은 정리 (쿠키를 새 것으로 바꾸므로)
  const token = crypto.randomBytes(32).toString('base64url');   // 32바이트 무작위 → 맞히는 건 사실상 불가능
  const now = Date.now();
  putRow('sessions', sha256(token), {
    userId: userId,
    remember: Boolean(remember),
    createdAt: new Date(now).toISOString(),
    expiresAt: now + (remember ? LIMITS.rememberMs : LIMITS.sessionMs) // 로그인 유지: 30일, 아니면 12시간
  });
  res.setHeader('Set-Cookie', cookieText(COOKIE, token, {
    maxAge: remember ? Math.floor(LIMITS.rememberMs / 1000) : undefined, // 로그인 유지가 아니면 브라우저를 닫을 때 사라지는 쿠키
    secure: isHttps(req)
  }));
}

// 작업(transaction)으로 바꾸고 저장될 때까지 기다림. 실패하면(되돌려짐) 방금 붙인 로그인 쿠키도 뗌 (저장되지 않은 세션을 쓰지 않게)
async function transactionWithCookie(res, work) {
  try {
    return await transaction(work);
  } catch (error) {
    res.removeHeader('Set-Cookie');
    throw error;
  }
}

// 모든 로그인 풀기: 지난번에 서버가 저장하지 못한 채(또는 갑자기) 꺼졌을 때 켜면서 부름
// 그사이 한 로그아웃·비밀번호 변경이 디스크에 남지 않았을 수 있어서, 예전 세션이 되살아나지 않게 모두 지운다 (안전 먼저)
export function clearAllSessions() {
  const entries = allEntries('sessions');
  entries.forEach(function (entry) {
    deleteRow('sessions', entry[0]);
  });
  return entries.length;
}

// 쿠키 지우기 (로그아웃·탈퇴)
export function clearSessionCookie(req, res) {
  res.setHeader('Set-Cookie', cookieText(COOKIE, '', { maxAge: 0, secure: isHttps(req) }));
}

// 요청의 쿠키로 로그인한 사람 찾기 → { id: 세션 열쇠, user } 또는 null (한 요청에서 여러 번 불러도 한 번만 계산)
export function readSession(req) {
  if (req.ocSession !== undefined) return req.ocSession;
  let result = null;
  const token = readCookies(req)[COOKIE];
  if (token && token.length <= 100) {
    const id = sha256(token);
    const session = getRow('sessions', id);
    if (session && session.expiresAt > Date.now()) {
      const user = getRow('users', session.userId);
      if (user) result = { id: id, user: user };
      else deleteRow('sessions', id);              // 회원이 없어진 세션
    } else if (session) {
      deleteRow('sessions', id);                   // 기한이 지난 세션
    }
  }
  req.ocSession = result;
  return result;
}

// 로그인한 사람 (안 했으면 401 오류)
export function requireUser(req) {
  const session = readSession(req);
  if (!session) throw new HttpError(401, 'UNAUTHORIZED', '로그인이 필요해요. 다시 로그인해 주세요.');
  return session.user;
}

// 한 사람의 세션 지우기 (keepId: 남길 세션 하나, 예: 비밀번호를 바꾼 지금 브라우저)
export function deleteSessionsOf(userId, keepId) {
  allEntries('sessions').forEach(function (entry) {   // entry: [세션 열쇠, 세션]
    if (entry[1].userId === userId && entry[0] !== keepId) deleteRow('sessions', entry[0]);
  });
}

// 기한이 지난 세션 정리 (서버가 한 시간마다 부름)
export function sweepSessions() {
  const now = Date.now();
  allEntries('sessions').forEach(function (entry) {
    if (!(entry[1].expiresAt > now)) deleteRow('sessions', entry[0]);
  });
}

// 현재 비밀번호 확인 (비밀번호 바꾸기·탈퇴). 틀리면 400 WRONG_PASSWORD — 401로 답하면 화면이 '로그인이 풀렸다'고 오해하므로
export async function confirmPassword(req, user, password, field) {
  const limit = passwordChecks.hit(user.id);
  if (!limit.ok) throw tooManyRequests(limit.retryAfter, '비밀번호 확인 시도가 너무 많아요.');
  const ok = typeof password === 'string' && password !== '' && await verifyPassword(password, user.password);
  if (!ok) throw new HttpError(400, 'WRONG_PASSWORD', '비밀번호가 맞지 않아요. 다시 확인해 주세요.', field);
  passwordChecks.reset(user.id);
}

// ----- API -----
// POST /api/auth/signup { name, email, password, agreeTerms, agreePrivacy, agreeMarketing } → 201 { user }
export async function signup(req, res) {
  const limit = signupPerIp.hit(clientIp(req));
  if (!limit.ok) throw tooManyRequests(limit.retryAfter, '가입 시도가 너무 많아요.');
  const body = await readJson(req, LIMITS.jsonBody);
  const name = cleanName(body.name);
  const email = cleanEmail(body.email);
  const password = checkNewPassword(body.password, 'password');
  if (body.agreeTerms !== true) throw badInput('이용약관에 동의해 주세요.', 'agreeTerms');
  if (body.agreePrivacy !== true) throw badInput('개인정보 수집·이용에 동의해 주세요.', 'agreePrivacy');

  const taken = new HttpError(409, 'EMAIL_TAKEN', '이미 가입된 이메일이에요. 로그인해 주세요.', 'email');
  if (findUserByEmail(email)) throw taken;
  const hash = await hashPassword(password);

  const record = await transactionWithCookie(res, function () { // 확인과 만들기를 한 번에, 저장된 뒤에 답함 (못 하면 되돌리고 503)
    if (findUserByEmail(email)) throw taken;        // 계산하는 사이에 같은 이메일로 먼저 가입한 경우
    const now = nowIso();
    const user = {
      id: randomId('u', 12),
      name: name,
      email: email,
      password: hash,
      createdAt: now,
      agreements: { terms: now, privacy: now, marketing: null } // 언제 무엇에 동의했는지 기록 (필수 동의 2개는 가입한 시각)
    };
    setMarketing(user, body.agreeMarketing === true, now);   // 선택 동의: 안 했으면 null (기본은 동의 안 함)
    putRow('users', user.id, user);
    startSession(req, res, user.id, true);          // 가입하면 바로 로그인 (30일 유지)
    return user;
  });
  sendJson(req, res, 201, { user: publicUser(record) });
}

// POST /api/auth/login { email, password, remember } → { user }
export async function login(req, res) {
  const body = await readJson(req, LIMITS.jsonBody);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email) throw badInput('이메일을 입력해 주세요.', 'email');
  if (!password) throw badInput('비밀번호를 입력해 주세요.', 'password');
  // 길이는 횟수 제한기를 쓰기 전에 검사: 아주 긴 값(최대 1MB)을 계속 보내 서버 메모리를 채우는 공격을 막음
  if (email.length > 100 || !isEmail(email)) throw badInput('이메일 형식이 올바르지 않아요. 예: name@example.com', 'email');
  if (password.length > 64) throw badInput('비밀번호는 64자까지예요. 다시 확인해 주세요.', 'password');

  const ip = clientIp(req);
  const perIp = loginPerIp.hit(ip);                 // IP 제한을 먼저: 넘었으면 이메일 기록은 건드리지도 않음
  if (!perIp.ok) throw tooManyRequests(perIp.retryAfter, '로그인 시도가 너무 많아요.'); // → 한 IP가 만드는 이메일 기록은 15분에 30개까지
  const perEmail = loginPerEmail.hit(ip + '|' + email);
  if (!perEmail.ok) throw tooManyRequests(perEmail.retryAfter, '로그인 시도가 너무 많아요.');

  const user = findUserByEmail(email);
  const ok = await verifyPassword(password, user ? user.password : '');
  if (!user || !ok) throw new HttpError(401, 'INVALID_CREDENTIALS', '이메일 또는 비밀번호가 맞지 않아요.');
  loginPerEmail.reset(ip + '|' + email);            // 성공하면 이 이메일의 시도 횟수는 다시 0부터
  await transactionWithCookie(res, function () {   // 세션이 저장된 뒤에 답함 (못 하면 되돌리고 503)
    startSession(req, res, user.id, body.remember === true);
  });
  sendJson(req, res, 200, { user: publicUser(user) });
}

// POST /api/auth/logout → 204 (세션을 지우고 쿠키도 지움)
// 로그아웃은 저장이 막혀도 되돌리지 않는다 (안전 먼저): 메모리에서 바로 지우고 저장은 계속 다시 시도한다.
// 저장되기 전에 서버가 꺼지면, 다시 켤 때 모든 로그인을 풀어서 이 세션이 되살아나지 않게 한다 (server.js)
export async function logout(req, res) {
  const session = readSession(req);
  if (session) deleteRow('sessions', session.id);
  clearSessionCookie(req, res);
  await persist().catch(function () {});           // 저장을 기다리되, 저장이 막혀도 로그아웃(쿠키 지우기)은 언제나 됨
  sendNoContent(res);
}

// GET /api/auth/me → { user } (로그인하지 않았으면 { user: null })
// 로그인 화면이 '로그인했는지' 물어볼 때 쓰므로 401로 답하지 않음 (브라우저 콘솔에 빨간 오류가 찍히지 않게)
// 다른 기능은 로그인이 필요하면 그대로 401 UNAUTHORIZED
export function me(req, res) {
  const session = readSession(req);
  sendJson(req, res, 200, { user: session ? publicUser(session.user) : null });
}

// PATCH /api/account { name?, marketing? } → { user } (보낸 칸만 바꿈)
export async function updateAccount(req, res) {
  const user = requireUser(req);
  const body = await readJson(req, LIMITS.jsonBody);
  const hasName = body.name !== undefined;
  const hasMarketing = body.marketing !== undefined;
  if (!hasName && !hasMarketing) throw badInput('바꿀 내용이 없어요.', '');
  const name = hasName ? cleanName(body.name) : user.name;    // 모두 검사한 뒤에 한꺼번에 바꿈
  if (hasMarketing && typeof body.marketing !== 'boolean') throw badInput('마케팅 정보 수신 동의 값이 올바르지 않아요.', 'marketing');
  await transaction(function () {                   // 저장된 뒤에 답함 (못 하면 되돌리고 503)
    touch('users', user.id);                        // 고치기 전 모습을 기억 (되돌릴 때 씀)
    user.name = name;
    if (hasMarketing) setMarketing(user, body.marketing, nowIso());
    changed();
  });
  sendJson(req, res, 200, { user: publicUser(user) });
}

// POST /api/account/email { email, password } → { user } (지금 기기만 로그인 유지, 다른 기기는 로그아웃)
export async function changeEmail(req, res) {
  const user = requireUser(req);
  const body = await readJson(req, LIMITS.jsonBody);
  const email = cleanEmail(body.email);                       // 가입할 때와 같은 검사
  if (email === user.email) throw badInput('지금 쓰고 있는 이메일이에요. 새 이메일을 입력해 주세요.', 'email');
  await confirmPassword(req, user, body.password, 'password'); // 비밀번호를 먼저 확인 (그래야 '가입된 이메일인지'를 남이 떠볼 수 없음)
  await transaction(function () {                             // 확인과 바꾸기를 한 번에, 저장된 뒤에 답함 (못 하면 되돌리고 503)
    if (findUserByEmail(email)) throw new HttpError(409, 'EMAIL_TAKEN', '이미 가입된 이메일이에요. 다른 이메일을 입력해 주세요.', 'email');
    touch('users', user.id);
    user.email = email;
    user.emailChangedAt = nowIso();
    changed();
    deleteSessionsOf(user.id, readSession(req).id);           // 다른 기기의 로그인은 풀림
  });
  sendJson(req, res, 200, { user: publicUser(user) });
}

// POST /api/account/password { currentPassword, newPassword } → 204 (다른 기기의 로그인은 모두 풀림)
export async function changePassword(req, res) {
  const user = requireUser(req);
  const body = await readJson(req, LIMITS.jsonBody);
  const next = checkNewPassword(body.newPassword, 'newPassword');
  await confirmPassword(req, user, body.currentPassword, 'currentPassword');
  const hash = await hashPassword(next);
  await transaction(function () {                   // 저장된 뒤에 답함 (못 하면 되돌리고 503: 예전 비밀번호·로그인 그대로)
    touch('users', user.id);
    user.password = hash;
    changed();
    deleteSessionsOf(user.id, readSession(req).id); // 지금 쓰는 브라우저만 로그인 유지
  });
  sendNoContent(res);
}
