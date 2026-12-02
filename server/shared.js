// ===== 화면 코드(template_script.js)를 서버에서 같이 쓰기 =====
// 명함 제목·설명·JSON-LD를 만드는 함수(cardHeadline, cardSummary, buildJsonLd), 이메일 검사(isEmail),
// 올릴 수 있는 파일 형식(FILE_TYPES)은 브라우저용 template_script.js에 이미 있다.
// 같은 코드를 서버에 또 쓰면 둘이 달라질 수 있어서, node:vm으로 그 파일을 그대로 실행해 함수를 꺼내 쓴다.
// (template_script.js의 맨 바깥에는 상수·함수 선언만 있어서, 화면(document)이 없어도 실행된다)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './config.js';

const FILE = path.join(ROOT, 'template_script.js');
const CHECK_EVERY = 1000;   // 파일이 바뀌었는지 1초에 한 번만 확인 (고치면 서버를 다시 켜지 않아도 반영)

let loaded = null;          // { mtimeMs: 파일 수정 시각, api: 꺼낸 함수들 }
let checkedAt = 0;
let lastError = '';

// 파일을 vm 안에서 실행하고 필요한 함수·상수를 꺼냄
function load() {
  const stat = fs.statSync(FILE);
  if (loaded && loaded.mtimeMs === stat.mtimeMs) return loaded.api;
  const context = vm.createContext({ URL, TextEncoder, TextDecoder, btoa, atob, console }); // 브라우저에 있던 것 중 필요한 것만 넣어 줌
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), context, { filename: 'template_script.js', timeout: 1000 });
  // const로 만든 값(FILE_TYPES 등)은 전역 객체에 붙지 않아서, 같은 vm 안에서 식을 한 번 더 실행해 꺼냄
  const api = vm.runInContext('({ cardHeadline: cardHeadline, cardSummary: cardSummary, buildJsonLd: buildJsonLd, isEmail: isEmail, FILE_TYPES: FILE_TYPES })', context);
  loaded = { mtimeMs: stat.mtimeMs, api: api };
  lastError = '';
  return api;
}

// 꺼낸 함수 모음 (못 불러오면 마지막으로 성공한 것, 그것도 없으면 null)
function shared() {
  const now = Date.now();
  if (loaded && now - checkedAt < CHECK_EVERY) return loaded.api;
  checkedAt = now;
  try {
    return load();
  } catch (error) {
    if (lastError !== error.message) {    // 같은 오류는 한 번만 알림
      lastError = error.message;
      console.error('[template_script.js] 서버에서 불러오지 못했어요: ' + error.message);
    }
    return loaded ? loaded.api : null;
  }
}

// 서버를 켤 때 한 번 불러 봄 (문제가 있으면 바로 알 수 있게)
export function checkShared() {
  return shared() !== null;
}

// 검색 결과·탭 제목: '김하늘 | 브랜드 디자이너 · 하늘스튜디오'
export function cardHeadline(data) {
  const api = shared();
  return api ? String(api.cardHeadline(data)) : String(data.name || '');
}

// 검색 결과 설명 문장
export function cardSummary(data) {
  const api = shared();
  return api ? String(api.cardSummary(data)) : String(data.name || '') + '의 온라인 명함이에요.';
}

// 검색엔진·AI가 읽는 구조화 데이터 (못 만들면 null)
export function buildJsonLd(data) {
  const api = shared();
  return api ? api.buildJsonLd(data) : null;
}

// 이메일 모양 검사: 화면과 같은 규칙 (template_script.js를 못 읽은 경우에만 같은 모양의 규칙으로 대신 검사)
export function isEmail(text) {
  const api = shared();
  return api ? Boolean(api.isEmail(text)) : /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(String(text));
}

// 올릴 수 있는 파일 확장자 목록: FILE_TYPES의 열쇠 (pdf, jpg, png …)
export function allowedExtensions() {
  const api = shared();
  if (api && api.FILE_TYPES && typeof api.FILE_TYPES === 'object') return Object.keys(api.FILE_TYPES);
  return ['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'ppt', 'pptx', 'hwp', 'hwpx'];
}
