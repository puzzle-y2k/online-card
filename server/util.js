// ===== 여러 파일이 함께 쓰는 작은 도우미 =====
import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';

const DAY_MS = 24 * 60 * 60 * 1000;
const SEOUL_OFFSET = 9 * 60 * 60 * 1000; // 한국 시간 = 세계 표준시 + 9시간 (한국은 서머타임이 없어서 늘 같음)

// 지금 시각을 '2026-11-30T05:12:00.000Z' 모양 글자로
export function nowIso() {
  return new Date().toISOString();
}

// 한국 날짜 '2026-11-30' (통계는 한국 날짜로 하루를 나눔)
export function seoulDate(ms) {
  const time = ms === undefined ? Date.now() : ms;
  return new Date(time + SEOUL_OFFSET).toISOString().slice(0, 10);
}

// 한국 날짜에서 며칠 앞·뒤 날짜: ('2026-11-30', -6) → '2026-11-24'
export function addDays(dateText, days) {
  return new Date(Date.parse(dateText + 'T00:00:00Z') + days * DAY_MS).toISOString().slice(0, 10);
}

// 글자 → SHA-256 해시(16진수 64자). 세션 토큰·방문자 구분에 씀 (원래 값은 저장하지 않음)
export function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

// 겹치지 않는 id: 앞글자 + 무작위 16진수 (예: 'u' + 24자)
export function randomId(prefix, bytes) {
  return prefix + crypto.randomBytes(bytes || 12).toString('hex');
}

// 배열이 아닌 보통 객체인지 ({ ... } 모양)
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// 값을 JSON 글자로 바꿨을 때의 바이트 수 (크기 제한 검사용)
export function jsonBytes(value) {
  return Buffer.byteLength(JSON.stringify(value));
}

// 포트폴리오 목록에서 파일 id만 모음: [{ kind: 'file', id: 'abc' }, { kind: 'link', … }] → Set{'abc'}
export function portfolioFileIds(list) {
  const ids = new Set();
  if (Array.isArray(list)) {
    list.forEach(function (item) {
      if (item && item.kind === 'file' && typeof item.id === 'string') ids.add(item.id);
    });
  }
  return ids;
}

// 명함 정보(화면용 data 또는 공개 정보)가 가리키는 파일 id: 포트폴리오 파일 + 프로필 사진(photo)
export function cardFileIds(data) {
  const ids = portfolioFileIds(data && data.portfolio);
  if (data && typeof data.photo === 'string' && data.photo !== '') ids.add(data.photo); // 사진은 파일 id 글자 하나
  return ids;
}

// 이 컴퓨터 안에서만 쓰는 주소(루프백)인지: localhost(와 *.localhost), 진짜 IPv4 주소 127.x.x.x, IPv6 ::1
// '127.evil.example' 같은 이름은 127로 시작해도 IP 주소가 아니므로 루프백이 아님
export function isLoopbackHost(host) {
  const value = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (value === 'localhost' || value.endsWith('.localhost')) return true;   // .localhost는 늘 이 컴퓨터를 가리키는 이름
  if (net.isIP(value) === 4) return value.startsWith('127.');                // IPv4 주소일 때만 127.x 인정
  if (net.isIP(value) === 6) {
    if (value === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);             // IPv6 안에 넣은 IPv4 (::ffff:127.0.0.1)
    return Boolean(mapped) && net.isIP(mapped[1]) === 4 && mapped[1].startsWith('127.');
  }
  return false;
}

// 모든 주소에서 기다리는지 (HOST가 0.0.0.0, ::, 비어 있음)
export function isWildcardHost(host) {
  const value = String(host || '').trim();
  return value === '' || value === '0.0.0.0' || value === '::' || value === '[::]';
}

// 주소(URL)에 넣을 호스트 글자: IPv6 주소는 [ ]로 감쌈 ('::1' → '[::1]')
export function hostForUrl(host) {
  const value = String(host).replace(/^\[|\]$/g, '');
  return value.includes(':') ? '[' + value + ']' : value;
}

// 같은 와이파이의 다른 기기(휴대폰)에서 이 서버를 여는 주소들: ['http://192.168.0.12:3000']
//   HOST가 루프백(127.0.0.1 등)이면 다른 기기에서 열 수 없으므로 [],
//   0.0.0.0·::이면 이 컴퓨터의 바깥 IPv4 주소 모두, 특정 주소를 정했으면 그 주소 하나
export function lanUrls(host, port) {
  if (isLoopbackHost(host)) return [];
  if (!isWildcardHost(host)) return ['http://' + hostForUrl(host) + ':' + port];
  const result = [];
  Object.values(os.networkInterfaces()).forEach(function (list) {
    (list || []).forEach(function (item) {
      if (item.family === 'IPv4' && !item.internal) result.push('http://' + item.address + ':' + port); // 내부용(127.0.0.1)은 뺌
    });
  });
  return result;
}
