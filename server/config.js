// ===== 서버 설정 =====
// 환경 변수를 한곳에서 읽어 두고, 다른 파일은 여기서 가져다 쓴다.
//   PORT(기본 3000) · HOST(기본 0.0.0.0) · DATA_DIR(기본 ./data) · PUBLIC_URL · TRUST_PROXY · INDEXNOW_KEY
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 프로젝트 폴더: server/ 폴더의 한 단계 위 (server.js, index.html이 있는 곳)
export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

// 초 단위 환경 변수 읽기 (1초~1시간, 아니면 기본값)
function readSeconds(text, fallback) {
  const value = Number(text);
  return Number.isInteger(value) && value >= 1 && value <= 3600 ? value : fallback;
}

// 크기·개수 제한 (계약서의 숫자를 한곳에 모아 둠)
export const LIMITS = {
  jsonBody: 1024 * 1024,              // 일반 JSON 요청 본문 최대 1MB
  companyBody: 3 * 1024 * 1024,       // 기업 명단(PUT /api/company)은 3MB까지
  eventBody: 4 * 1024,                // 조회·클릭 기록은 4KB면 충분
  fileSize: 20 * 1024 * 1024,         // 파일 하나 최대 20MB
  userQuota: 200 * 1024 * 1024,       // 한 사람이 올릴 수 있는 파일 합계 200MB
  maxCards: 20,                       // 개인 명함은 한 사람당 20장까지
  cardBytes: 64 * 1024,               // 명함 정보(card) JSON 최대 64KB
  publicBytes: 32 * 1024,             // 공개 정보(public) JSON 최대 32KB
  maxPeople: 500,                     // 기업 명단은 한 번에 500명까지
  maxInactiveEmployees: 1000,         // 비활성 직원 명함은 1000장까지만 남기고 오래된 것부터 정리
  maxSlugsPerAccount: 2500,           // 한 계정이 지금까지 만들 수 있는 명함 주소 수 (개인·직원·직접 정한 주소 모두, 지워도 줄지 않음)
  companyUploadsPerHour: 20,          // 기업 명단 올리기는 한 사람이 1시간에 20번까지
  statsPerIpPerDay: 20,               // 한 IP가 명함 하나에 하루 동안 더할 수 있는 숫자 (조회·버튼 종류마다)
  uploadsAtOnce: 3,                   // 한 사람이 동시에 올릴 수 있는 파일 수
  bodyGraceMs: 5000,                  // 요청 본문을 받을 때 기본으로 기다려 주는 시간 (5초)
  bodyMinBytesPerSec: 32 * 1024,      // 그 뒤로는 1초에 32KB보다 느리게 오면 끊음 (아주 느린 요청으로 연결을 붙잡는 공격 막기)
  uploadIdleMs: 30000,                // 파일을 올리다가 30초 동안 아무것도 안 오면 끊음
  connectionsPerIp: 50,               // 한 IP가 동시에 열 수 있는 연결 수 (프록시 뒤에서는 프록시가 맡음)
  maxConnections: 1000,               // 서버 전체 동시 연결 수
  headersTimeoutMs: 15000,            // 요청 머리(헤더)는 15초 안에 다 와야 함
  requestTimeoutMs: 15 * 60 * 1000,   // 요청 하나는 길어도 15분 안에 다 받아야 함 (큰 파일 올리기 포함)
  keepAliveTimeoutMs: 5000,           // 요청이 끝난 연결은 5초 동안만 다음 요청을 기다림
  socketIdleMs: readSeconds(process.env.SOCKET_IDLE_SECONDS, 60) * 1000, // 주고받는 바이트가 60초 동안 하나도 없으면 연결을 끊음 (받지 않고 버티는 다운로드 막기)
  sessionMs: 12 * 60 * 60 * 1000,     // '로그인 유지'를 안 고르면 12시간 뒤 로그아웃
  rememberMs: 30 * 24 * 60 * 60 * 1000, // '로그인 유지'를 고르면 30일
  statsMaxDays: 365                   // 통계는 최대 365일치까지 한 번에 받음
};

// 포트 번호 읽기: 0~65535 정수가 아니면 기본값을 씀 (0은 '아무 빈 포트')
function readPort(text, fallback) {
  if (text === undefined || text === '') return fallback;
  const port = Number(text);
  if (Number.isInteger(port) && port >= 0 && port <= 65535) return port;
  console.warn('[설정] PORT 값이 올바르지 않아서 ' + fallback + '번 포트를 써요.');
  return fallback;
}

// 공개 주소 읽기: 'https://card.example.com/' → 'https://card.example.com' (끝의 /와 경로는 뗌)
function readPublicUrl(text) {
  if (!text) return '';
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      if (url.pathname !== '/') console.warn('[설정] PUBLIC_URL의 경로(' + url.pathname + ')는 쓰지 않고 도메인까지만 써요.');
      return url.origin;                // 'https://card.example.com' (포트가 있으면 포트까지)
    }
  } catch (error) {
    // 주소 모양이 아님 → 아래에서 안내
  }
  console.warn('[설정] PUBLIC_URL이 올바른 주소가 아니라서 쓰지 않아요. 예: https://card.example.com');
  return '';
}

// 진짜 인터넷 주소인지: https이고 localhost·내부 주소가 아니어야 함 (IndexNow는 이때만 켬)
function isRealHttps(origin) {
  if (!origin.startsWith('https://')) return false;
  const host = new URL(origin).hostname;
  return !(host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.local'));
}

const env = process.env;
const publicUrl = readPublicUrl(env.PUBLIC_URL);
const indexNowKey = /^[A-Za-z0-9-]{8,128}$/.test(env.INDEXNOW_KEY || '') ? env.INDEXNOW_KEY : ''; // IndexNow 키 규칙: 영문·숫자·- 8~128자
if (env.INDEXNOW_KEY && !indexNowKey) console.warn('[설정] INDEXNOW_KEY는 영문·숫자·하이픈 8~128자여야 해요. IndexNow를 끈 채로 시작해요.');

export const config = {
  port: readPort(env.PORT, 3000),                                            // 서버가 기다리는 포트
  host: env.HOST || '0.0.0.0',                                               // 0.0.0.0 = 같은 와이파이의 휴대폰에서도 접속 가능
  dataDir: env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(ROOT, 'data'), // db.json과 올린 파일을 두는 폴더
  publicUrl: publicUrl,                                                      // 명함 주소·QR·sitemap에 쓰는 공개 주소 (없으면 접속한 주소)
  trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',          // 앞에 프록시(Nginx 등)가 있으면 X-Forwarded-* 헤더를 믿음
  indexNowKey: indexNowKey,
  indexNow: Boolean(indexNowKey) && isRealHttps(publicUrl),                  // 키와 진짜 https 공개 주소가 모두 있어야 켜짐
  indexNowEndpoint: env.INDEXNOW_ENDPOINT || 'https://api.indexnow.org/indexnow' // 테스트에서는 내 컴퓨터의 가짜 주소로 바꿔 씀
};

if (indexNowKey && !config.indexNow) console.warn('[설정] IndexNow는 PUBLIC_URL이 https 공개 주소일 때만 켜져요.');
