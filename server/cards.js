// ===== 명함 저장과 명함 주소(slug) =====
// 명함을 처음 저장하면 서버가 영원히 바뀌지 않는 짧은 주소(/c/k3x9a2q)를 붙여 준다.
// 정보를 고쳐도 주소는 그대로라서, 이미 나눠 준 QR과 링크가 계속 같은 명함을 연다.
// 주소를 직접 정하면(예: /c/kim-haneul) 옛 주소는 새 주소로 안내(301)하고, 다른 사람이 가져가지 못하게 계속 잡아 둔다.
import crypto from 'node:crypto';
import { LIMITS } from './config.js';
import { allRows, changed, deleteRow, getRow, putRow, retiredSlugsOf, touch, transaction } from './db.js';
import { HttpError, badInput, notFound, publicBase, readJson, sendJson, sendNoContent } from './http.js';
import { requireUser } from './auth.js';
import { dropFileRows, unlinkFiles, unusedFilesOf } from './files.js';
import { notifyIndexNow } from './indexnow.js';
import { createLimiter, tooManyRequests } from './ratelimit.js';
import { cardFileIds, isPlainObject, jsonBytes, nowIso } from './util.js';

export const CARD_ID = /^[a-z0-9]{4,40}$/;                 // 화면의 newId()가 만드는 모양 (영문 소문자·숫자)
const CUSTOM_SLUG = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;   // 직접 정하는 주소: 3~30자, 처음·끝은 영문·숫자
const SLUG_CHARS = /^[a-z0-9-]{1,40}$/;                    // 주소로 찾아볼 만한 글자인지 (그 밖은 바로 '없음')
const SLUG_LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';
// 서비스 주소와 헷갈리거나 공식처럼 보이는 낱말은 주소로 못 씀
const RESERVED = new Set([
  'api', 'c', 'admin', 'administrator', 'login', 'logout', 'signin', 'signup', 'register', 'join', 'auth', 'account',
  'card', 'cards', 'view', 'index', 'home', 'policy', 'privacy', 'terms', 'assets', 'logos', 'static', 'server',
  'data', 'tests', 'files', 'file', 'company', 'public', 'stats', 'health', 'config', 'sitemap', 'robots', 'notfound',
  'help', 'support', 'about', 'settings', 'dashboard', 'www', 'mail', 'root', 'system', 'official', 'onlinecard',
  'online-card', 'new', 'edit', 'me', 'null', 'undefined'
]);
const slugChanges = createLimiter(20, 60 * 60 * 1000);     // 주소 바꾸기는 한 사람이 1시간에 20번까지

// ----- 주소(slug) -----
// 새 주소: 영문 소문자·숫자 7자를 무작위로 (이미 있으면 다시 뽑음, 36^7 ≈ 780억 가지라 거의 겹치지 않음)
export function generateSlug() {
  for (let i = 0; i < 50; i++) {
    let slug = '';
    for (let j = 0; j < 7; j++) slug += SLUG_LETTERS[crypto.randomInt(SLUG_LETTERS.length)]; // 암호용 난수로 한 글자씩
    if (!getRow('slugs', slug) && getRow('retired', slug) === null && !RESERVED.has(slug)) return slug; // 지운 명함의 주소도 피함
  }
  throw new Error('명함 주소를 만들지 못했어요.');
}

// 한 계정이 지금까지 만든 주소 수 (예전에 만든 계정은 처음 한 번 세어 둠)
function mintedSlugs(user) {
  if (!Number.isInteger(user.slugsMinted)) {
    let count = 0;
    allRows('slugs').forEach(function (row) {
      if (row.ownerId === user.id) count++;
    });
    count += retiredSlugsOf(user.id).length;        // 지운 주소는 색인으로 바로 셈 (표 전체를 훑지 않음)
    user.slugsMinted = count;
  }
  return user.slugsMinted;
}

// 주소를 n개 더 만들 수 있는지 확인 (지운 명함의 주소도 남기 때문에, 한 계정이 끝없이 주소를 만들어 저장소를 부풀리지 못하게)
export function ensureSlugQuota(ownerId, n) {
  const user = getRow('users', ownerId);
  if (user && mintedSlugs(user) + n > LIMITS.maxSlugsPerAccount) {
    throw new HttpError(409, 'SLUG_LIMIT', '이 계정으로 만들 수 있는 명함 주소(' + LIMITS.maxSlugsPerAccount.toLocaleString('ko-KR') + '개)를 모두 썼어요. 운영자에게 문의해 주세요.');
  }
}

// 주소를 n개 만들었다고 셈
function countMintedSlugs(ownerId, n) {
  const user = getRow('users', ownerId);
  if (!user) return;
  touch('users', ownerId);                          // 저장에 실패하면 되돌릴 수 있게 고치기 전 모습을 기억
  user.slugsMinted = mintedSlugs(user) + n;
  changed();
}

// 명함 기록 만들기 (개인 명함·직원 명함 공용). fields: { id, ownerId, kind, public, data?, companyKey? }
export function createCardRecord(fields) {
  ensureSlugQuota(fields.ownerId, 1);
  countMintedSlugs(fields.ownerId, 1);
  const now = nowIso();
  const record = Object.assign({ slug: generateSlug(), aliases: [], active: true, rev: 1, createdAt: now, updatedAt: now }, fields); // rev: 판 번호 1부터
  putRow('cards', record.id, record);
  putRow('slugs', record.slug, { cardId: record.id, ownerId: record.ownerId, createdAt: now }); // 주소 → 명함
  return record;
}

// 주소로 명함 찾기 → { status, record, slug }
//   ok: 지금 주소 · moved: 예전 주소(→ slug가 지금 주소) · inactive: 비활성 직원 명함 · missing: 없음(지운 명함 포함)
export function resolveSlug(slug) {
  const entry = SLUG_CHARS.test(slug) ? getRow('slugs', slug) : null;
  const record = entry && entry.cardId ? getRow('cards', entry.cardId) : null;
  if (!record) return { status: 'missing', record: null, slug: slug };
  if (record.slug !== slug) return { status: 'moved', record: record, slug: record.slug };
  if (record.active === false) return { status: 'inactive', record: record, slug: slug };
  return { status: 'ok', record: record, slug: slug };
}

// 방문자에게 보낼 내용 (공개 페이지의 #cardData, GET /api/public/cards/:slug)
export function publicPayload(found) {
  const record = found.record;
  if (!record) return { status: 'missing' };
  if (record.active === false) return { status: 'inactive', company: String((record.public && record.public.company) || '') };
  return { status: 'ok', slug: record.slug, kind: record.kind, card: record.public };
}

// 명함 페이지 주소: 'https://card.example.com/c/k3x9a2q'
export function cardPageUrl(req, slug) {
  return publicBase(req) + '/c/' + slug;
}

// ----- 명함 기록 -----
// 한 사람의 명함 (kind: 'personal' 개인 / 'employee' 직원, 없으면 모두). 최근에 만든 것이 앞
export function cardsOf(ownerId, kind) {
  return allRows('cards').filter(function (record) {
    return record.ownerId === ownerId && (!kind || record.kind === kind);
  }).sort(function (a, b) {
    return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
  });
}

// 검색엔진에 보여 줄 명함인지 (활성 + 공개 정보의 searchable이 false가 아님)
export function isSearchable(record) {
  return record.active !== false && isPlainObject(record.public) && record.public.searchable !== false;
}

// 명함의 판(revision) 번호: 처음 저장하면 1, 고칠 때마다 1씩 늘어남 (예전 기록에 없으면 1)
export function revOf(record) {
  return Number.isInteger(record.rev) && record.rev > 0 ? record.rev : 1;
}

// 화면에 돌려줄 명함: 화면이 보낸 객체 그대로 + 서버가 정한 slug와 rev
export function toClient(record) {
  return Object.assign({}, record.data, { slug: record.slug, rev: revOf(record) });
}

// 명함이 가리키는 파일 id: 포트폴리오 파일과 프로필 사진 (화면용 정보와 공개 정보 모두에서)
export function fileIdsOf(record) {
  const ids = cardFileIds(record.data);
  cardFileIds(record.public).forEach(function (id) {
    ids.add(id);
  });
  return ids;
}

// 명함 지우기: 주소는 retired 표에 '지운 명함'으로 짧게 남겨 다른 사람이 못 가져가게 함 → 열면 '찾을 수 없어요'
//   anonymous: 탈퇴라서 주인 기록도 지움('-': 아무도 다시 못 씀). 지운 명함의 통계도 함께 지운다
export function retireCard(record, anonymous) {
  [record.slug].concat(record.aliases || []).forEach(function (slug) {
    deleteRow('slugs', slug);
    putRow('retired', slug, anonymous ? '-' : record.ownerId);   // 주소 → 주인 id (행 하나가 아주 작음)
  });
  deleteRow('cards', record.id);
  deleteRow('stats', record.id);
}
// 지운 명함의 주소는 다시 쓰이게 풀어 주는 일이 없다 (오래전에 인쇄한 QR이 남의 명함을 열지 않게).
// 그 대신 한 계정이 만들 수 있는 주소 수(2,500개)와 가입 횟수 제한으로 늘어나는 양을 묶어 둔다.

// 탈퇴: 예전에 지운 명함의 주소에 남은 주인 기록도 지움 (색인으로 그 사람의 주소만 바로 찾음)
export function forgetSlugOwner(ownerId) {
  retiredSlugsOf(ownerId).forEach(function (slug) {
    putRow('retired', slug, '-');
  });
}

// 내 개인 명함 하나 (없거나 남의 것이면 404 — 남의 명함이 있는지조차 알려 주지 않음)
function ownPersonalCard(user, id) {
  const record = CARD_ID.test(String(id)) ? getRow('cards', id) : null;
  if (!record || record.ownerId !== user.id || record.kind !== 'personal') throw notFound('명함을 찾을 수 없어요.');
  return record;
}

// ----- API -----
// GET /api/cards → { cards: [명함…] } 최근에 만든 것이 앞
export function listCards(req, res) {
  const user = requireUser(req);
  sendJson(req, res, 200, { cards: cardsOf(user.id, 'personal').map(toClient) });
}

// PUT /api/cards/:id { card, public, baseRev } → { card } (처음 저장이면 201과 새 주소)
//   baseRev: 화면이 고치기 시작한 판 번호. 그사이 다른 기기가 먼저 고쳤으면(서버의 rev와 다르면)
//   덮어쓰지 않고 409 CARD_CONFLICT + 서버의 최신 명함(card)을 돌려줌. baseRev가 없으면(옛 화면) 그대로 저장
export async function putCard(req, res, params) {
  const user = requireUser(req);
  const id = params[0];
  if (!CARD_ID.test(id)) throw badInput('명함 id가 올바르지 않아요. 페이지를 새로고침한 뒤 다시 시도해 주세요.', 'id');
  const body = await readJson(req, LIMITS.jsonBody);
  const card = body.card;
  const pub = body.public;
  if (!isPlainObject(card) || card.id !== id) throw badInput('명함 정보가 올바르지 않아요. 페이지를 새로고침한 뒤 다시 시도해 주세요.', 'card');
  if (typeof card.name !== 'string' || card.name.trim() === '') throw badInput('이름을 입력해 주세요.', 'name');
  if (!isPlainObject(pub) || typeof pub.name !== 'string' || pub.name.trim() === '') {
    throw badInput('공개 정보가 올바르지 않아요. 페이지를 새로고침한 뒤 다시 시도해 주세요.', 'public');
  }
  if (jsonBytes(card) > LIMITS.cardBytes || jsonBytes(pub) > LIMITS.publicBytes) {
    throw new HttpError(413, 'CARD_TOO_LARGE', '명함 정보가 너무 길어요. 소개 글이나 포트폴리오 제목을 줄여 주세요.', 'card');
  }

  const data = Object.assign({}, card);
  delete data.slug;                                   // 주소는 서버가 정함 (화면이 보낸 slug는 무시)
  delete data.rev;                                    // 판 번호도 서버가 정함

  // 확인과 바꾸기를 한 번에 (사이에 await 없이). 저장에 실패하면 transaction이 되돌리고 503 → 다시 보내도 충돌로 착각하지 않음
  const result = await transaction(function () {
    let record = getRow('cards', id);
    if (record && (record.ownerId !== user.id || record.kind !== 'personal')) throw notFound('명함을 찾을 수 없어요.'); // 남의 명함 id
    if (record && typeof body.baseRev === 'number' && body.baseRev !== revOf(record)) {
      throw new HttpError(409, 'CARD_CONFLICT', '다른 기기에서 먼저 고친 내용이 있어요.', '', {}, { card: toClient(record) }); // 덮어쓰지 않음
    }
    const wasSearchable = record ? isSearchable(record) : false;
    if (record) {                                     // 고친 명함: 내용만 바꾸고 주소는 그대로, 판 번호 +1
      touch('cards', id);
      record.data = data;
      record.public = pub;
      record.rev = revOf(record) + 1;
      record.updatedAt = nowIso();
      changed();
      return { record: record, status: 200, notify: wasSearchable || isSearchable(record) };
    }
    if (cardsOf(user.id, 'personal').length >= LIMITS.maxCards) { // 새 명함: 장수 확인 후 새 주소를 붙여 저장
      throw new HttpError(409, 'CARD_LIMIT', '명함은 ' + LIMITS.maxCards + '장까지 만들 수 있어요. 쓰지 않는 명함을 지운 뒤 다시 만들어 주세요.');
    }
    record = createCardRecord({ id: id, ownerId: user.id, kind: 'personal', data: data, public: pub });
    return { record: record, status: 201, notify: isSearchable(record) };
  });
  if (result.notify) notifyIndexNow([result.record.slug]); // 검색에 나오는(나오던) 명함이면 검색엔진에 알림
  sendJson(req, res, result.status, { card: toClient(result.record) });
}

// DELETE /api/cards/:id → 204 (이 명함에만 쓰던 내 포트폴리오 파일도 지움)
export async function deleteCard(req, res, params) {
  const user = requireUser(req);
  const done = await transaction(function () {
    const record = ownPersonalCard(user, params[0]);
    const searchable = isSearchable(record);
    const fileIds = fileIdsOf(record);
    retireCard(record, false);
    const ids = dropFileRows(unusedFilesOf(user.id, fileIds)); // 다른 명함이 아직 쓰는 파일은 남김
    return { slug: record.slug, searchable: searchable, ids: ids };
  });
  await unlinkFiles(done.ids);                        // 저장된 뒤에야 디스크의 파일을 지움 (503이면 아무것도 안 지워짐)
  if (done.searchable) notifyIndexNow([done.slug]);
  sendNoContent(res);
}

// PATCH /api/cards/:id/slug { slug } → { slug, url } (옛 주소는 계속 새 주소로 안내)
export async function changeSlug(req, res, params) {
  const user = requireUser(req);
  const record = ownPersonalCard(user, params[0]);
  const body = await readJson(req, LIMITS.jsonBody);
  const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
  if (!CUSTOM_SLUG.test(slug)) {
    throw new HttpError(400, 'SLUG_INVALID', '주소는 영문 소문자·숫자·하이픈(-)으로 3~30자까지 만들 수 있어요. 처음과 끝에는 하이픈을 쓸 수 없어요.', 'slug');
  }
  if (RESERVED.has(slug)) throw new HttpError(400, 'SLUG_INVALID', '서비스에서 쓰는 낱말이라 주소로 쓸 수 없어요. 다른 주소를 입력해 주세요.', 'slug');

  if (slug !== record.slug) {
    const limit = slugChanges.hit(user.id);
    if (!limit.ok) throw tooManyRequests(limit.retryAfter, '주소를 너무 자주 바꿨어요.');
    const oldSlug = await transaction(function () {   // 확인과 바꾸기를 한 번에 (저장에 실패하면 되돌리고 503)
      const card = ownPersonalCard(user, params[0]);  // 기다리는 사이에 지워졌을 수도 있어서 다시 찾음
      const entry = getRow('slugs', slug);            // 지금 쓰는 주소 (다른 명함의 주소·옛 주소 포함)
      const retiredOwner = getRow('retired', slug);   // 지운 명함의 주소였다면 그 주인 ('-'면 탈퇴한 사람)
      // 쓸 수 있는 주소: 처음 보는 주소 · 이 명함의 옛 주소 · 내가 지운 명함의 주소
      const free = entry ? entry.cardId === card.id : (retiredOwner === null || retiredOwner === user.id);
      if (!free) throw new HttpError(409, 'SLUG_TAKEN', '이미 다른 명함이 쓰고 있는 주소예요. 다른 주소를 입력해 주세요.', 'slug');
      const isNew = !entry && retiredOwner === null;  // 처음 만드는 주소만 계정의 주소 수에 셈
      if (isNew) ensureSlugQuota(user.id, 1);

      const now = nowIso();
      const previous = card.slug;
      touch('cards', card.id);                        // 저장에 실패하면 되돌릴 수 있게 고치기 전 모습을 기억
      card.aliases = (card.aliases || []).filter(function (item) {
        return item !== slug;                         // 옛 주소로 되돌리는 경우: 그 주소는 다시 '지금 주소'가 됨
      }).concat(previous);                            // 바로 전 주소는 옛 주소 목록으로 (계속 새 주소로 안내)
      card.slug = slug;
      card.updatedAt = now;
      if (retiredOwner !== null) deleteRow('retired', slug); // 내가 지웠던 주소를 다시 씀
      if (isNew) countMintedSlugs(user.id, 1);
      putRow('slugs', slug, { cardId: card.id, ownerId: user.id, createdAt: (entry && entry.createdAt) || now });
      changed();
      return previous;
    });
    if (isSearchable(record)) notifyIndexNow([oldSlug, slug]);
  }
  sendJson(req, res, 200, { slug: record.slug, url: cardPageUrl(req, record.slug) });
}

// GET /api/public/cards/:slug → { status:'ok', slug, kind, card } · 404 { status:'missing' } · 410 { status:'inactive', company }
// 예전 주소로 물어봐도 지금 주소(slug)와 함께 명함을 돌려줌
export function getPublicCard(req, res, params) {
  const payload = publicPayload(resolveSlug(String(params[0]).toLowerCase()));
  if (payload.status === 'ok') {
    sendJson(req, res, 200, payload);
  } else if (payload.status === 'inactive') {
    sendJson(req, res, 410, Object.assign(payload, { error: { code: 'INACTIVE', message: '더 이상 사용하지 않는 명함이에요.' } }));
  } else {
    sendJson(req, res, 404, Object.assign(payload, { error: { code: 'NOT_FOUND', message: '명함을 찾을 수 없어요.' } }));
  }
}
