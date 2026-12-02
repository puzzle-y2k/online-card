// ===== 포트폴리오 파일과 프로필 사진 =====
// 올린 파일은 DATA_DIR/files/<파일 id>에 그대로 저장하고, 이름·크기·주인은 db.json의 files 표에 적는다.
// 프로필 사진도 같은 방법으로 올린 파일이고, 명함의 photo 칸에 그 파일 id가 들어간다.
// 파일 형식(Content-Type)은 브라우저가 보낸 값이 아니라 서버가 확장자로 정한다 (HTML을 그림이라고 속여 올려도 HTML로 열리지 않게).
// 받기는 주인만, 또는 '주인의 활성 명함 공개 정보에 들어 있는 파일'만 누구나 받을 수 있다.
// (남이 내 파일 id를 자기 명함에 적어도, 그 명함은 파일 주인의 것이 아니라서 공개되지 않는다)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { LIMITS } from './config.js';
import { allRows, deleteRow, filesDirectory, getRow, putRow, transaction } from './db.js';
import { HttpError, badInput, notFound, sendJson, sendNoContent } from './http.js';
import { readSession, requireUser } from './auth.js';
import { allowedExtensions } from './shared.js';
import { cardFileIds, nowIso } from './util.js';

export const FILE_ID = /^[a-z0-9]{4,40}$/;   // 화면의 newId()가 만드는 모양
const ORPHAN_AGE = 24 * 60 * 60 * 1000;      // 어느 명함에도 안 붙은 채 하루가 지난 파일은 정리

// 확장자 → 서버가 정하는 파일 형식
const CONTENT_TYPES = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  hwp: 'application/x-hwp',
  hwpx: 'application/hwp+zip'
};
const INLINE = new Set(['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp']); // 브라우저에서 바로 보여 줘도 되는 형식 (나머지는 내려받기)

// 파일 이름의 확장자 (소문자): '포트폴리오.PDF' → 'pdf' (template_script.js의 fileExt와 같은 규칙)
function fileExt(name) {
  const match = /\.([A-Za-z0-9]+)$/.exec(String(name));
  return match ? match[1].toLowerCase() : '';
}

// X-File-Name 헤더(encodeURIComponent한 이름) → 안전한 파일 이름 (못 읽으면 '')
function readFileName(header) {
  let name = '';
  try {
    name = decodeURIComponent(String(header || ''));
  } catch (error) {
    return '';
  }
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]/g, '_').trim(); // 제어 문자는 빼고, 폴더 구분 기호는 _로
  const letters = Array.from(name);
  if (letters.length > 100) {                              // 너무 긴 이름은 확장자를 살려서 줄임
    const ext = fileExt(name);
    name = letters.slice(0, 90).join('') + (ext ? '.' + ext : '');
  }
  return name;
}

// 한 사람이 올린 파일 크기 합계 (바이트)
function usageOf(userId) {
  return allRows('files').reduce(function (sum, file) {
    return file.ownerId === userId ? sum + (Number(file.size) || 0) : sum;
  }, 0);
}

// 파일 주인의 명함 가운데 이 파일을 가리키는 것이 있는지 (포트폴리오 파일·프로필 사진. onlyPublic: 활성 명함의 공개 정보만 봄)
function isReferenced(file, onlyPublic) {
  return allRows('cards').some(function (record) {
    if (record.ownerId !== file.ownerId) return false;    // 남의 명함에 적힌 id는 따지지 않음
    if (onlyPublic) return record.active !== false && cardFileIds(record.public).has(file.id);
    return cardFileIds(record.data).has(file.id) || cardFileIds(record.public).has(file.id);
  });
}

// 내려받을 때의 파일 이름 헤더: 영문 이름(대신 쓸 이름)과 RFC 5987 방식의 원래 이름(한글 가능)을 함께
function contentDisposition(type, name) {
  const fallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'file'; // 옛 브라우저용: 영문·숫자만
  const encoded = encodeURIComponent(name).replace(/['()*]/g, function (ch) {
    return '%' + ch.charCodeAt(0).toString(16).toUpperCase();
  });
  return type + '; filename="' + fallback + '"; filename*=UTF-8\'\'' + encoded;
}

function diskPath(id) {
  return path.join(filesDirectory(), id);
}

// 파일 지우기는 두 단계: ① 작업(transaction) 안에서 기록만 지우고 ② 저장이 끝난 뒤에 디스크의 파일을 지운다
// (저장에 실패해 기록이 되돌아가도 파일은 그대로 남아 있게)
export function dropFileRows(files) {
  files.forEach(function (file) {
    deleteRow('files', file.id);
  });
  return files.map(function (file) {
    return file.id;
  });
}

// 디스크에서 파일 지우기 (기록을 지운 작업이 저장된 뒤에 부름)
export async function unlinkFiles(ids) {
  for (const id of ids) {
    await fs.promises.rm(diskPath(id), { force: true });
  }
}

// 명함을 지울 때: 그 명함이 가리키던 내 파일 가운데 다른 명함이 안 쓰는 것 (명함 기록을 지운 다음에 부름)
export function unusedFilesOf(ownerId, ids) {
  const result = [];
  ids.forEach(function (id) {
    const file = getRow('files', id);
    if (file && file.ownerId === ownerId && !isReferenced(file, false)) result.push(file);
  });
  return result;
}

// 한 사람의 파일 기록 모두 (탈퇴할 때)
export function filesOwnedBy(ownerId) {
  return allRows('files').filter(function (file) {
    return file.ownerId === ownerId;
  });
}

// 내보내기용 파일 목록
export function filesOf(ownerId) {
  return allRows('files').filter(function (file) {
    return file.ownerId === ownerId;
  }).map(function (file) {
    return { id: file.id, name: file.name, size: file.size, createdAt: file.createdAt, updatedAt: file.updatedAt };
  });
}

// 하루가 지나도 어느 명함에도 안 붙은 파일 정리 (올린 뒤 명함 저장에 실패한 경우 등. 서버가 6시간마다 부름)
// 기록이 없는 디스크 파일(지우는 도중에 서버가 꺼진 경우)도 함께 정리
export async function sweepOrphanFiles() {
  const now = Date.now();
  const old = allRows('files').filter(function (file) {
    return now - Date.parse(file.updatedAt || file.createdAt || 0) > ORPHAN_AGE && !isReferenced(file, false);
  });
  const ids = old.length > 0 ? await transaction(function () {
    return dropFileRows(old);
  }) : [];
  await unlinkFiles(ids);
  const leftovers = fs.readdirSync(filesDirectory()).filter(function (name) {
    return FILE_ID.test(name) && !getRow('files', name);       // 기록 없는 파일 (임시 파일 .upload-*는 이름 모양이 달라서 빠짐)
  });
  await unlinkFiles(leftovers);
}

function tooLarge() {
  return new HttpError(413, 'FILE_TOO_LARGE', '파일은 하나에 20MB까지 올릴 수 있어요.', 'file');
}
function overQuota() {
  return new HttpError(413, 'QUOTA', '올린 파일이 모두 200MB를 넘었어요. 쓰지 않는 파일을 지운 뒤 다시 올려 주세요.', 'file');
}
function idTaken() {
  return new HttpError(409, 'FILE_ID_TAKEN', '같은 번호의 파일이 이미 있어요. 페이지를 새로고침한 뒤 다시 올려 주세요.', 'file');
}

// ----- API -----
// 지금 올리는 중인 파일: 사람마다 { bytes: 예약한 크기 합계, count: 개수 }
// 다 받기 전부터 크기만큼 용량을 '예약'해서, 동시에 여러 개를 올려 200MB를 넘기는 일을 막는다
const inFlight = new Map();

function lengthRequired() {
  return new HttpError(411, 'LENGTH_REQUIRED', '파일 크기를 알 수 없어서 받을 수 없어요. 페이지를 새로고침한 뒤 다시 올려 주세요.', 'file');
}
function tooManyUploads() {
  return new HttpError(429, 'TOO_MANY_UPLOADS', '파일은 한 번에 ' + LIMITS.uploadsAtOnce + '개까지 올릴 수 있어요. 올리던 파일이 끝난 뒤에 다시 시도해 주세요.', 'file', { 'Retry-After': '5' });
}

// PUT /api/files/:id (본문: 파일 바이트, 헤더 X-File-Name, Content-Length 필수) → 201 { file: { id, name, size } }
export async function uploadFile(req, res, params) {
  const user = requireUser(req);
  const id = params[0];
  if (!FILE_ID.test(id)) throw badInput('파일 번호가 올바르지 않아요. 페이지를 새로고침한 뒤 다시 올려 주세요.', 'file');
  const name = readFileName(req.headers['x-file-name']);
  if (!name) throw badInput('파일 이름이 없어요. 파일을 다시 골라 주세요.', 'file');
  const ext = fileExt(name);
  if (!allowedExtensions().includes(ext)) {
    throw new HttpError(415, 'FILE_TYPE', 'PDF, 이미지(JPG·PNG·GIF·WEBP), PPT, 한글 파일만 올릴 수 있어요.', 'file');
  }
  const before = getRow('files', id);
  if (before && before.ownerId !== user.id) throw idTaken();          // 남의 파일 번호로는 덮어쓸 수 없음
  // 크기를 미리 알려 준 요청만 받음 (브라우저는 늘 알려 줌). 크기를 모르는 요청(chunked)은 용량을 미리 셀 수 없어서 거절
  if (req.headers['transfer-encoding'] || !/^\d+$/.test(String(req.headers['content-length'] || ''))) throw lengthRequired();
  const declared = Number(req.headers['content-length']);
  if (declared === 0) throw badInput('빈 파일이에요. 내용이 있는 파일을 올려 주세요.', 'file');
  if (declared > LIMITS.fileSize) throw tooLarge();                   // 받기 전에 거절
  const mine = inFlight.get(user.id) || { bytes: 0, count: 0 };
  if (mine.count >= LIMITS.uploadsAtOnce) throw tooManyUploads();
  if (usageOf(user.id) - (before ? before.size : 0) + mine.bytes + declared > LIMITS.userQuota) throw overQuota(); // 올리는 중인 것까지 셈

  mine.bytes += declared;                                             // 용량 예약
  mine.count += 1;
  inFlight.set(user.id, mine);
  let reserved = true;
  function release() {                                                // 예약 풀기 (한 번만)
    if (!reserved) return;
    reserved = false;
    mine.bytes -= declared;
    mine.count -= 1;
    if (mine.count <= 0) inFlight.delete(user.id);
  }

  const temp = path.join(filesDirectory(), '.upload-' + crypto.randomBytes(8).toString('hex'));
  let size = 0;
  const counter = new Transform({                                     // 받으면서 크기를 셈 (알려 준 크기를 넘으면 멈춤)
    transform: function (chunk, encoding, callback) {
      size += chunk.length;
      if (size > declared || size > LIMITS.fileSize) callback(tooLarge());
      else callback(null, chunk);
    }
  });
  req.setTimeout(LIMITS.uploadIdleMs, function () {                   // 30초 동안 아무것도 안 오면 끊음
    req.destroy(new Error('upload idle timeout'));
  });
  try {
    try {
      await pipeline(req, counter, fs.createWriteStream(temp, { mode: 0o600 }));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, 'UPLOAD_FAILED', '파일을 받는 중에 연결이 끊겼어요. 다시 올려 주세요.', 'file');
    }
    if (size !== declared) throw new HttpError(400, 'UPLOAD_FAILED', '파일을 끝까지 받지 못했어요. 다시 올려 주세요.', 'file');

    // 받는 사이에 바뀐 것이 없는지 다시 확인하고, 예약을 진짜 사용량으로 바꾸고, 기록까지 한 번에 (사이에 await 없이)
    // 기록이 디스크(db.json)에 저장된 뒤에 파일을 제자리로 옮김 → 저장에 실패하면(503) 기록은 되돌아가고 예전 파일도 그대로
    const previous = await transaction(function () {
      const current = getRow('files', id);
      if (current && current.ownerId !== user.id) throw idTaken();
      release();
      if (usageOf(user.id) - (current ? current.size : 0) + mine.bytes + size > LIMITS.userQuota) throw overQuota();
      const now = nowIso();
      putRow('files', id, { id: id, ownerId: user.id, name: name, ext: ext, size: size, createdAt: current ? current.createdAt : now, updatedAt: now });
      return current;                                                 // 예전 기록 (파일을 못 옮기면 되돌리려고)
    });
    try {
      await fs.promises.rename(temp, diskPath(id));                   // 다 받은 파일을 제자리로
    } catch (error) {
      await transaction(function () {                                 // 못 옮겼으면 기록도 예전으로
        if (previous) putRow('files', id, previous);
        else deleteRow('files', id);
      }).catch(function () {});
      throw error;
    }
  } finally {
    release();
    req.setTimeout(LIMITS.socketIdleMs);                              // 서버 전체의 '주고받는 것이 없으면 끊기'(60초)로 되돌림
    await fs.promises.rm(temp, { force: true });                      // 남은 임시 파일 정리 (이름을 바꿨으면 이미 없음)
  }
  sendJson(req, res, 201, { file: { id: id, name: name, size: size } });
}

// GET /api/files/:id (?download=1 이면 내려받기) → 파일 바이트
export async function getFile(req, res, params, query) {
  const id = params[0];
  const file = FILE_ID.test(id) ? getRow('files', id) : null;
  const session = file ? readSession(req) : null;
  const allowed = file && ((session && session.user.id === file.ownerId) || isReferenced(file, true));
  if (!allowed) throw notFound('파일을 찾을 수 없어요.');            // 비공개 파일도 '없음'과 똑같이 답함
  let stat;
  try {
    stat = await fs.promises.stat(diskPath(id));
  } catch (error) {
    throw notFound('파일을 찾을 수 없어요.');
  }

  const download = query.get('download') === '1' || !INLINE.has(file.ext);
  const etag = '"' + file.id + '-' + stat.size + '-' + Math.floor(stat.mtimeMs) + '"';
  const headers = {
    'Content-Type': CONTENT_TYPES[file.ext] || 'application/octet-stream',
    'Content-Disposition': contentDisposition(download ? 'attachment' : 'inline', file.name),
    'Content-Security-Policy': 'sandbox',                  // 파일 안의 스크립트가 우리 사이트 권한으로 실행되지 않게
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-cache',                  // 바뀌었는지 매번 확인 (ETag로 같으면 304)
    'ETag': etag
  };
  if (String(req.headers['if-none-match'] || '').split(',').map(function (tag) {
    return tag.trim().replace(/^W\//, '');
  }).includes(etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await pipeline(fs.createReadStream(diskPath(id)), res);  // 큰 파일도 조금씩 읽어 보냄
}

// DELETE /api/files/:id → 204 (주인만)
export async function deleteFile(req, res, params) {
  const user = requireUser(req);
  const file = FILE_ID.test(params[0]) ? getRow('files', params[0]) : null;
  if (!file || file.ownerId !== user.id) throw notFound('파일을 찾을 수 없어요.');
  const ids = await transaction(function () {                         // 기록을 지우고 저장된 뒤에 (못 하면 503, 아무것도 안 지워짐)
    return dropFileRows([file]);
  });
  await unlinkFiles(ids);                                             // 디스크의 파일을 지움
  sendNoContent(res);
}
