// ===== 기업 일괄 등록 =====
// 회사 담당자가 직원 명단을 올리면 직원마다 명함 주소를 만든다. 같은 사람(열쇠 key)은 명단을 다시 올려도 같은 주소를 쓴다.
// 명단에서 빠진 사람의 명함은 지우지 않고 '비활성'으로 바꿔서, 이미 나눠 준 QR을 열면 '더 이상 쓰지 않는 명함'이라고 안내한다.
// 비활성 명함에는 회사 이름만 남기고 연락처 같은 개인 정보는 지운다.
// 회사 정보(company)는 화면이 정한 모양 그대로 보관만 한다 (서버는 내용을 해석하지 않음).
import { LIMITS } from './config.js';
import { changed, deleteRow, getRow, putRow, touch, transaction } from './db.js';
import { HttpError, badInput, publicBase, readJson, sendJson, sendNoContent } from './http.js';
import { requireUser } from './auth.js';
import { cardsOf, createCardRecord, ensureSlugQuota, isSearchable, retireCard } from './cards.js';
import { createLimiter, tooManyRequests } from './ratelimit.js';
import { notifyIndexNow } from './indexnow.js';
import { isPlainObject, jsonBytes, nowIso, randomId } from './util.js';

const uploads = createLimiter(LIMITS.companyUploadsPerHour, 60 * 60 * 1000); // 명단 올리기는 한 사람이 1시간에 20번까지

// 직원 명함 id: 'co' + 무작위 (개인 명함 id와 겹치지 않게)
function newEmployeeId() {
  let id = randomId('co', 10);
  while (getRow('cards', id)) id = randomId('co', 10);
  return id;
}

// 비활성으로 바꿈: 회사 이름만 남기고 직원 정보는 지움
function deactivate(record, now) {
  touch('cards', record.id);                       // 저장에 실패하면 되돌릴 수 있게 고치기 전 모습을 기억
  record.active = false;
  record.public = { company: String((record.public && record.public.company) || '') };
  record.updatedAt = now;
  record.deactivatedAt = now;
}

// 비활성 명함이 너무 많이 쌓이면 오래된 것부터 정리 (주소는 '지운 명함'으로 남음)
function pruneInactive(userId) {
  const inactive = cardsOf(userId, 'employee').filter(function (record) {
    return record.active === false;
  }).sort(function (a, b) {
    return String(a.deactivatedAt).localeCompare(String(b.deactivatedAt)); // 오래전에 빠진 사람이 앞
  });
  inactive.slice(0, Math.max(0, inactive.length - LIMITS.maxInactiveEmployees)).forEach(function (record) {
    retireCard(record, false);
  });
}

// 화면에 돌려줄 직원 명함 목록: [{ key, slug, url, active }] (first: 이 순서를 앞에 둠)
function cardList(req, userId, first) {
  const base = publicBase(req);
  let records = cardsOf(userId, 'employee').sort(function (a, b) {
    return Number(b.active !== false) - Number(a.active !== false) || a.createdAt.localeCompare(b.createdAt); // 활성 먼저, 만든 순서
  });
  if (first) {
    records = first.concat(records.filter(function (record) {
      return !first.includes(record);
    }));
  }
  return records.map(function (record) {
    return { key: record.companyKey, slug: record.slug, url: base + '/c/' + record.slug, active: record.active !== false };
  });
}

// 명단 검사: [{ key, public }] (key: 같은 사람을 알아보는 글자, public: 그 직원 명함의 공개 정보)
function checkPeople(people) {
  if (!Array.isArray(people)) throw badInput('직원 명단이 올바르지 않아요. 명단을 다시 올려 주세요.', 'people');
  if (people.length > LIMITS.maxPeople) {
    throw new HttpError(413, 'TOO_MANY_PEOPLE', '직원 명함은 한 번에 ' + LIMITS.maxPeople + '명까지 만들 수 있어요. 명단을 나눠서 올려 주세요.', 'people');
  }
  const seen = new Set();
  people.forEach(function (person, index) {
    const line = (index + 1) + '번째 직원';
    if (!isPlainObject(person) || typeof person.key !== 'string' || person.key === '' || person.key.length > 200) {
      throw badInput(line + ' 정보가 올바르지 않아요. 명단을 다시 올려 주세요.', 'people');
    }
    if (seen.has(person.key)) throw badInput(line + '이 명단에 한 번 더 들어 있어요. 중복을 지운 뒤 다시 올려 주세요.', 'people');
    seen.add(person.key);
    if (!isPlainObject(person.public) || typeof person.public.name !== 'string' || person.public.name.trim() === '') {
      throw badInput(line + '의 이름이 비어 있어요.', 'people');
    }
    if (jsonBytes(person.public) > LIMITS.publicBytes) throw badInput(line + '의 정보가 너무 길어요.', 'people');
  });
}

// 탈퇴할 때: 직원 명함과 회사 정보를 모두 지움
export function removeCompanyOf(userId) {
  cardsOf(userId, 'employee').forEach(function (record) {
    retireCard(record, true);
  });
  deleteRow('companies', userId);
}

// 내보내기용
export function companyExport(req, userId) {
  const saved = getRow('companies', userId);
  const employees = cardsOf(userId, 'employee');
  if (!saved && employees.length === 0) return null;
  const base = publicBase(req);
  return {
    company: saved ? saved.company : null,
    updatedAt: saved ? saved.updatedAt : null,
    employees: employees.map(function (record) {
      return {
        key: record.companyKey, slug: record.slug, url: base + '/c/' + record.slug, active: record.active !== false,
        public: record.public, createdAt: record.createdAt, updatedAt: record.updatedAt
      };
    })
  };
}

// ----- API -----
// GET /api/company → { company: 객체 또는 null, cards: [{ key, slug, url, active }] }
export function getCompany(req, res) {
  const user = requireUser(req);
  const saved = getRow('companies', user.id);
  sendJson(req, res, 200, { company: saved ? saved.company : null, cards: cardList(req, user.id) });
}

// PUT /api/company { company, people: [{ key, public }] } → { cards: [{ key, slug, url, active }] }
export async function putCompany(req, res) {
  const user = requireUser(req);
  const limit = uploads.hit(user.id);
  if (!limit.ok) throw tooManyRequests(limit.retryAfter, '명단을 너무 자주 올렸어요.');
  const body = await readJson(req, LIMITS.companyBody);
  if (!isPlainObject(body.company)) throw badInput('회사 정보가 올바르지 않아요. 1단계부터 다시 해 주세요.', 'company');
  checkPeople(body.people);

  // 확인과 바꾸기를 한 번에 (사이에 await 없이). 저장에 실패하면 transaction이 모두 되돌리고 503
  const done = await transaction(function () {
    const now = nowIso();
    const byKey = new Map();                       // 이미 있는 직원 명함: 열쇠 → 명함
    cardsOf(user.id, 'employee').forEach(function (record) {
      byKey.set(record.companyKey, record);
    });
    const newPeople = body.people.filter(function (person) {
      return !byKey.has(person.key);
    }).length;
    ensureSlugQuota(user.id, newPeople);           // 새 주소를 다 만들 수 있을 때만 시작 (중간에 멈춰 반쯤 바뀌지 않게)
    const notify = [];                             // 검색엔진에 알릴 주소
    const listed = body.people.map(function (person) {
      let record = byKey.get(person.key);
      if (record) {                                // 전에 만든 사람: 같은 주소에 새 정보 (비활성이었으면 다시 활성)
        const was = isSearchable(record);
        touch('cards', record.id);
        record.public = person.public;
        record.active = true;
        delete record.deactivatedAt;
        record.updatedAt = now;
        byKey.delete(person.key);
        if (was || isSearchable(record)) notify.push(record.slug);
      } else {                                     // 새로 온 사람: 새 주소
        record = createCardRecord({ id: newEmployeeId(), ownerId: user.id, kind: 'employee', companyKey: person.key, public: person.public });
        if (isSearchable(record)) notify.push(record.slug);
      }
      return record;
    });
    byKey.forEach(function (record) {              // 명단에서 빠진 사람: 비활성
      if (record.active === false) return;
      if (isSearchable(record)) notify.push(record.slug);
      deactivate(record, now);
    });
    pruneInactive(user.id);
    putRow('companies', user.id, { company: body.company, updatedAt: now });
    changed();
    return { listed: listed, notify: notify };
  });
  notifyIndexNow(done.notify);
  sendJson(req, res, 200, { cards: cardList(req, user.id, done.listed) });
}

// DELETE /api/company → 204 (회사 정보를 지우고 직원 명함은 모두 비활성)
export async function deleteCompany(req, res) {
  const user = requireUser(req);
  const notify = await transaction(function () {   // 저장에 실패하면 되돌리고 503
    const now = nowIso();
    const slugs = [];
    cardsOf(user.id, 'employee').forEach(function (record) {
      if (record.active === false) return;
      if (isSearchable(record)) slugs.push(record.slug);
      deactivate(record, now);
    });
    deleteRow('companies', user.id);
    changed();
    return slugs;
  });
  notifyIndexNow(notify);
  sendNoContent(res);
}
