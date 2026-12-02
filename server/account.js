// ===== 내 정보 내려받기 · 회원 탈퇴 =====
// 내보내기: 서버에 있는 내 정보(회원 정보, 명함, 기업 명단, 통계, 파일 목록)를 JSON 파일 하나로 내려받는다.
// 탈퇴: 비밀번호를 한 번 더 확인한 뒤 명함·파일(디스크의 파일까지)·기업 명함·통계·로그인 세션을 모두 지운다.
import { LIMITS } from './config.js';
import { deleteRow, transaction } from './db.js';
import { publicBase, readJson, sendEntity, sendNoContent } from './http.js';
import { clearSessionCookie, confirmPassword, deleteSessionsOf, publicUser, requireUser } from './auth.js';
import { cardsOf, forgetSlugOwner, isSearchable, retireCard, toClient } from './cards.js';
import { companyExport, removeCompanyOf } from './company.js';
import { dropFileRows, filesOf, filesOwnedBy, unlinkFiles } from './files.js';
import { notifyIndexNow } from './indexnow.js';
import { statsBetween } from './stats.js';
import { nowIso, seoulDate } from './util.js';

// GET /api/account/export → JSON 파일 내려받기 (비밀번호 해시와 세션은 넣지 않음)
export function exportAccount(req, res) {
  const user = requireUser(req);
  const base = publicBase(req);
  const all = cardsOf(user.id);
  const stats = {};
  all.forEach(function (record) {
    const days = statsBetween(record.id, '0000-01-01', '9999-12-31'); // 모든 날짜
    if (Object.keys(days).length > 0) stats[record.id] = days;
  });
  const data = {
    service: '온라인 명함',
    exportedAt: nowIso(),
    user: Object.assign(publicUser(user), { agreements: user.agreements || null }), // 언제 무엇에 동의했는지도 함께
    cards: cardsOf(user.id, 'personal').map(function (record) {
      return {
        card: toClient(record),                     // 대시보드가 보낸 명함 그대로
        public: record.public,                      // 방문자에게 보여 주는 정보
        url: base + '/c/' + record.slug,
        oldSlugs: (record.aliases || []).slice(),   // 예전 주소 (지금 주소로 안내됨)
        createdAt: record.createdAt,
        updatedAt: record.updatedAt
      };
    }),
    company: companyExport(req, user.id),
    stats: stats,
    files: filesOf(user.id)
  };
  sendEntity(req, res, 200, { type: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify(data, null, 2)) }, {
    'Cache-Control': 'no-store',
    'Content-Disposition': 'attachment; filename="online-card-export-' + seoulDate() + '.json"' // 파일로 내려받게
  });
}

// DELETE /api/account { password } → 204 (모든 데이터 삭제, 쿠키도 지움)
export async function deleteAccount(req, res) {
  const user = requireUser(req);
  const body = await readJson(req, LIMITS.jsonBody);
  await confirmPassword(req, user, body.password, 'password');

  // 모두 한 번에 지우고 디스크(db.json)에 저장된 뒤에 답함. 저장에 실패하면 전부 되돌리고 503 (계정·파일 그대로)
  const done = await transaction(function () {
    const notify = [];
    cardsOf(user.id, 'personal').forEach(function (record) {
      if (isSearchable(record)) notify.push(record.slug);
      retireCard(record, true);                    // 명함과 통계 삭제, 주소는 아무도 다시 못 쓰게 주인 없이 남김
    });
    cardsOf(user.id, 'employee').forEach(function (record) {
      if (isSearchable(record)) notify.push(record.slug);
    });
    removeCompanyOf(user.id);                      // 직원 명함·회사 정보
    forgetSlugOwner(user.id);                      // 예전에 지운 명함 주소의 주인 기록
    const ids = dropFileRows(filesOwnedBy(user.id)); // 파일 기록 (디스크의 파일은 저장된 뒤에 지움)
    deleteSessionsOf(user.id);                     // 모든 기기에서 로그아웃
    deleteRow('users', user.id);
    return { notify: notify, ids: ids };
  });
  await unlinkFiles(done.ids);                     // 탈퇴가 디스크에 남은 뒤에 파일을 지움
  notifyIndexNow(done.notify);                     // 검색엔진이 지워진 주소를 다시 확인하게
  clearSessionCookie(req, res);
  sendNoContent(res);
}
