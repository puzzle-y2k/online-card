// ===== 온라인 명함 대시보드 (card.html) =====
// 차례
//    1. 공용 도우미          6. 명함 제작        11. 개인정보
//    2. 명함 저장소          7. QR 공유          12. 기업 일괄 등록
//    3. 메뉴 바(화면 바꾸기)  8. 포트폴리오        13. 계정
//    4. 통계 숫자와 그래프    9. 검색·AI 노출      14. 서버 연결 (로그인 만료·저장 표시·인터넷 끊김)
//    5. 홈                 10. 통계            15. 처음 열 때
// api_script.js(API) → template_script.js(renderCard, encodeCard, 파일 보관함 등)를 먼저 불러온 뒤에 실행된다.
//
// 두 가지 모드 (처음 열 때 API.detect()로 한 번 정함)
//   데모 모드(local): 파일을 바로 열었거나 서버가 없음 → 명함은 localStorage, 주소는 view.html#…, 통계는 예시 데이터
//   서버 모드(server): node server.js로 열었음 → 로그인한 사람의 명함을 서버에 저장, 주소는 바뀌지 않는 /c/주소, 통계는 실제 기록
// 모드에 따라 다른 일을 하는 곳은 API.isServer()로 나눈다.


// ===== 1. 공용 도우미 =====
// 태그를 만들어 부모 안에 붙임. 글자는 textContent로 넣어서 HTML로 실행되지 않게 함
function el(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== '') node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}

// 장식용 아이콘 붙이기 (화면 낭독기에서는 숨김): icon(부모, 'fa-solid fa-plus')
function icon(parent, className) {
  const node = el(parent, 'i', className);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

// 작은 보조 버튼 만들기 (label: 화면 낭독기에 알려 줄 이름)
function addButton(parent, text, label, onClick) {
  const button = el(parent, 'button', 'btn btn-ghost btn-sm', text);
  button.type = 'button';
  if (label) button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
  return button;
}

// 숫자에 쉼표: 1284 → '1,284'
function formatNumber(n) {
  return Number(n).toLocaleString('ko-KR');
}

function pad2(n) {
  return String(n).padStart(2, '0'); // 7 → '07'
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function addDays(date, days) {        // 며칠 전·후 날짜
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function dateKey(date) {              // '2026-11-27' (통계에서 날짜를 찾을 때 씀)
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function shortDate(date) {            // '11.27' (그래프 아래 날짜)
  return (date.getMonth() + 1) + '.' + date.getDate();
}

function longDate(date) {             // '11월 27일 (목)' (말풍선·표)
  return (date.getMonth() + 1) + '월 ' + date.getDate() + '일 (' + WEEKDAYS[date.getDay()] + ')';
}

function nowStamp() {                 // '2026.11.27 14:05' (동의 기록)
  return today() + ' ' + clockText(new Date());
}

function clockText(date) {            // '14:05' (통계를 받은 시각)
  return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
}

function koreanDate(text) {           // '2026-11-30T05:12:00.000Z' → '2026년 11월 30일' (가입일)
  const date = new Date(text);
  if (isNaN(date.getTime())) return '-';
  return date.getFullYear() + '년 ' + (date.getMonth() + 1) + '월 ' + date.getDate() + '일';
}

function initialOf(name) {            // 이름 첫 글자 (프로필 동그라미): '김하늘' → '김'
  return Array.from(String(name || '').trim())[0] || '?';
}

// 마지막 글자에 받침이 있는지: '팀장' → true, '디자이너' → false
// 끝의 따옴표·괄호는 건너뛰고(‘작업 영상’ → 상), 숫자는 읽는 소리로 봄(2026 → 육 → 받침 있음)
function hasBatchim(word) {
  const last = String(word).replace(/[\s'"’”)\]]+$/, '').slice(-1); // 끝의 빈칸·따옴표·괄호를 떼고 마지막 글자
  if (/[0-9]/.test(last)) return '013678'.includes(last);            // 영·일·삼·육·칠·팔은 받침이 있음
  const code = last.charCodeAt(0) - 0xAC00;                          // 한글 글자 번호 (가 = 0)
  if (!(code >= 0 && code <= 11171)) return false;                   // 한글이 아니면 받침 없음으로 침
  return code % 28 !== 0;                                            // 28로 나눈 나머지가 받침 번호
}

// 받침에 맞는 조사 붙이기: josa('명함', '을', '를') → '명함을'
function josa(word, withBatchim, withoutBatchim) {
  return word + (hasBatchim(word) ? withBatchim : withoutBatchim);
}

// 파일 이름에 쓸 수 없는 글자를 뺌
function safeFileName(text) {
  return String(text).replace(/[\\/:*?"<>|]/g, '').trim() || '명함';
}

// 전화번호에 하이픈(-)을 넣음: '01012345678' → '010-1234-5678'
//   치는 중에도 쓸 수 있게 덜 친 번호도 맞춰 줌: '0101' → '010-1', '0101234' → '010-123-4'
//   02(서울)는 앞자리가 두 자리: '0212345678' → '02-1234-5678'
//   +로 시작하는 해외 번호는 나라마다 모양이 달라서 그대로 둠
function formatPhone(text) {
  const value = String(text);
  if (value.trim().startsWith('+')) return value;
  let digits = value.replace(/\D/g, '');                 // 숫자만 남김
  const head = digits.startsWith('02') ? 2 : 3;          // 앞자리 수 (02만 두 자리)
  digits = digits.slice(0, head + 8);                    // 가장 긴 번호(010-1234-5678)보다 길게 치면 뒤는 버림
  if (digits.length <= head) return digits;
  if (digits.length <= head + 3) return digits.slice(0, head) + '-' + digits.slice(head);
  const middle = digits.length === head + 8 ? 4 : 3;     // 다 채우면 가운데가 네 자리, 아니면 세 자리
  return digits.slice(0, head) + '-' + digits.slice(head, head + middle) + '-' + digits.slice(head + middle);
}

// 글자를 클립보드에 복사하고 결과를 status에 알려 줌
//   1) 클립보드 API (https·localhost에서만 있음) → 2) 옛 방식(안 보이는 칸을 선택하고 복사 명령: http로 연 휴대폰 등)
//   → 3) 둘 다 안 되면 입력칸 글자를 선택해 두고 직접 복사하는 방법을 알려 줌 (터치 화면이면 '길게 눌러')
function copyText(text, status, field, doneMessage) {
  status.textContent = '';
  function done() {
    status.textContent = doneMessage || '복사했어요.';
  }
  function fallback() {
    if (copyWithSelection(text)) {
      done();
      return;
    }
    if (field) field.select();
    const touch = window.matchMedia('(hover: none)').matches;          // 마우스가 없는 기기(휴대폰)
    if (field) {
      status.textContent = touch ? '칸을 길게 눌러 복사해 주세요.' : '선택해 뒀어요. Ctrl+C(맥은 ⌘+C)로 복사해 주세요.';
    } else {
      status.textContent = touch ? '글자를 길게 눌러 복사해 주세요.' : '복사하지 못했어요. 직접 선택해서 복사해 주세요.';
    }
  }
  if (!navigator.clipboard || !window.isSecureContext) {
    fallback();
    return;
  }
  navigator.clipboard.writeText(text).then(done, fallback);
}

// 옛 방식 복사: 안 보이는 글자 칸에 넣고 선택한 뒤 복사 명령 (복사했으면 true)
function copyWithSelection(text) {
  const active = document.activeElement;
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');                    // 휴대폰 키보드가 올라오지 않게
  box.className = 'copy-buffer';
  document.body.appendChild(box);
  box.select();
  box.setSelectionRange(0, text.length);               // 아이폰 사파리는 select()만으로 선택되지 않을 때가 있음
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (error) {
    ok = false;
  }
  box.remove();
  if (active && typeof active.focus === 'function') active.focus(); // 복사하기 전에 있던 곳으로 포커스를 돌려줌
  return ok;
}

// 잘못 입력한 칸으로 이동: 칸을 화면 가운데로 스크롤한 뒤 포커스 (아래 오류 문구까지 보이게)
function focusField(input) {
  input.focus({ preventScroll: true });
  input.scrollIntoView({ block: 'center' });
}

// 명함을 알아보기 쉬운 이름: '김하늘 · 브랜드 디자이너' (한 사람이 여러 장을 만들어도 구분되게)
function cardLabel(card) {
  return card.name + (card.title ? ' · ' + card.title : '');
}

// 이 탭에만 잠깐 보관하는 값 (sessionStorage: 탭을 닫으면 사라짐). 막힌 브라우저에서는 조용히 넘어감
function readSession(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key));
  } catch (error) {
    return null;
  }
}

function writeSession(key, value) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    return false;                                       // 사생활 보호 모드 등
  }
}

function removeSession(key) {
  try {
    sessionStorage.removeItem(key);
  } catch (error) {
    // 저장소가 막힌 경우
  }
}

// QR 코드를 캔버스에 그림 (qrcode-generator 라이브러리). 그렸으면 true
function drawQr(canvas, text, color) {
  let qr = null;
  try {
    qr = qrcode(0, 'L'); // 0: 크기 자동, L: 오류 복원 7% (화면에 띄우는 QR이라 칸을 덜 촘촘하게)
    qr.addData(text);
    qr.make();
  } catch (error) {
    return false;        // 라이브러리를 못 불러왔거나(인터넷 끊김) 내용이 너무 긴 경우
  }

  const count = qr.getModuleCount(); // 한 줄의 칸 수
  const cell = 6;                    // 칸 하나의 크기(px)
  const margin = cell * 4;           // 바깥 여백 (QR 규칙상 4칸)
  const size = count * cell + margin * 2;
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);    // 흰 바탕
  ctx.fillStyle = color || '#191F28';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(margin + col * cell, margin + row * cell, cell, cell); // 검은 칸 칠하기
      }
    }
  }
  return true;
}

// 파일을 끌어다 놓는 곳 만들기 (onFiles: 놓은 파일 목록을 받을 함수)
function setupDropzone(zone, onFiles) {
  zone.addEventListener('dragover', function (event) {
    event.preventDefault();             // 브라우저가 파일을 열어 버리지 않게
    zone.classList.add('is-over');
  });
  zone.addEventListener('dragleave', function () {
    zone.classList.remove('is-over');
  });
  zone.addEventListener('drop', function (event) {
    event.preventDefault();
    zone.classList.remove('is-over');
    onFiles(event.dataTransfer.files);
  });
}

// 버튼을 '처리 중' 모양으로 바꿈: 두 번 누르지 않게 막고(disabled), 도는 동그라미와 글자를 보여 줌
// 원래대로 돌리는 함수를 돌려줌 → const done = setBusy(button, '저장 중…'); … 끝나면 done();
function setBusy(button, text) {
  const before = Array.from(button.childNodes);        // 원래 아이콘·글자 (끝나면 그대로 되돌림)
  const wasDisabled = button.disabled;
  const hadFocus = document.activeElement === button;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');            // 화면 낭독기에 '처리 중'이라고 알림
  button.replaceChildren();
  el(button, 'span', 'spinner').setAttribute('aria-hidden', 'true'); // 도는 동그라미 (장식)
  button.append(text);
  return function done() {
    button.replaceChildren();
    before.forEach(function (node) {
      button.appendChild(node);
    });
    button.disabled = wasDisabled;
    button.removeAttribute('aria-busy');
    // 누를 수 없던 동안 포커스가 페이지 맨 앞으로 빠졌으면 버튼으로 되돌림 (키보드 사용자가 자리를 잃지 않게)
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (hadFocus && lost && !button.disabled && button.isConnected) button.focus();
  };
}

// 서버 요청이 실패했을 때 보여 줄 문장 (API.ApiError의 message는 서버가 보낸 한국어 안내라 그대로 씀)
function errorText(error) {
  const known = typeof API !== 'undefined' && error instanceof API.ApiError;
  if (known && error.code === 'NETWORK') {
    return navigator.onLine === false
      ? '인터넷 연결이 끊겼어요. 연결되면 다시 시도해 주세요.'
      : '연결이 원활하지 않아요. 잠시 뒤에 다시 시도해 주세요.';
  }
  if (known && error.message) return error.message;
  return '문제가 생겼어요. 페이지를 새로고침한 뒤 다시 시도해 주세요.'; // 코드 오류 등 (영어 안내는 보여 주지 않음)
}

// 상태 문구 보여 주기 (isError면 빨간 글자로)
function setStatus(node, text, isError) {
  node.textContent = text;
  node.classList.toggle('is-error', Boolean(isError));
}

// 확인 창(<dialog>)을 띄우고, 확인을 누르면 true를 돌려줌 (취소·Esc는 false)
//   job: 확인을 눌렀을 때 창을 닫기 전에 할 일 { run: Promise를 돌려주는 함수, busyText: '지우는 중…' } (서버 모드에서 씀)
//        run이 끝나면 창이 닫히고, 실패하면 창 안에 이유를 보여 준 채로 열어 둔다 (다시 누르거나 취소할 수 있게)
const confirmDialog = document.getElementById('confirmDialog');
const confirmOk = document.getElementById('confirmOk');
const confirmCancel = document.getElementById('confirmCancel');
const confirmError = document.getElementById('confirmError');
let confirmJob = null;    // 지금 열린 확인 창의 할 일 (없으면 바로 닫힘)
let confirmBusy = false;  // 할 일을 하는 중인지 (그동안은 창이 닫히지 않게)
let confirmAnswer = null; // 지금 열린 확인 창의 답을 돌려줄 함수 (Promise의 resolve)

function askConfirm(title, message, okText, job) {
  document.getElementById('confirmTitle').textContent = title;
  document.getElementById('confirmDesc').textContent = message;
  confirmOk.textContent = okText;
  confirmError.textContent = '';
  confirmJob = job || null;
  confirmDialog.returnValue = '';
  confirmDialog.showModal();            // 모달로 열면 포커스가 창 안의 첫 버튼(취소)으로 들어감
  return new Promise(function (resolve) {
    confirmAnswer = resolve;
  });
}

// 확인 창의 답을 한 번만 돌려줌 (창이 닫힐 때, 또는 할 일을 마치고 직접 닫을 때)
function answerConfirm(ok) {
  const resolve = confirmAnswer;
  confirmAnswer = null;
  confirmJob = null;
  if (resolve) resolve(ok);
}

// 취소·Esc·바로 닫히는 확인: 누른 버튼의 value로 답함
confirmDialog.addEventListener('close', function () {
  answerConfirm(confirmDialog.returnValue === 'ok');
});

// 확인 버튼: 할 일이 있으면 끝날 때까지 창을 열어 두고 '처리 중'을 보여 줌
confirmDialog.querySelector('form').addEventListener('submit', function (event) {
  const job = confirmJob;
  if (!job || !event.submitter || event.submitter.value !== 'ok') return; // 취소, 또는 바로 닫아도 되는 확인
  event.preventDefault();               // 창이 바로 닫히지 않게
  confirmError.textContent = '';
  confirmBusy = true;
  confirmCancel.disabled = true;        // 처리하는 동안에는 취소도 못 누르게 (반쯤 지워진 채로 닫히지 않게)
  const done = setBusy(confirmOk, job.busyText);
  job.run().then(function () {
    confirmBusy = false;
    confirmCancel.disabled = false;
    done();
    confirmDialog.close('ok');
    answerConfirm(true);                // 처리 중에 Esc를 눌렀던 창은 브라우저가 close 이벤트를 보내지 않기도 해서 직접 답함
  }, function (error) {
    confirmBusy = false;
    confirmCancel.disabled = false;
    done();
    confirmError.textContent = errorText(error); // role="alert"라서 바로 읽어 줌
    confirmOk.focus();
  });
});

// 처리하는 동안에는 Esc로 창이 닫히지 않게
confirmDialog.addEventListener('cancel', function (event) {
  if (confirmBusy) event.preventDefault();
});

// 알림 창: 제목·설명과 '확인' 버튼 하나 (다른 기기에서 먼저 고친 명함처럼 꼭 알려야 하는 일)
const infoDialog = document.getElementById('infoDialog');
infoDialog.addEventListener('close', function () {
  // 창을 열 때 포커스가 있던 버튼이 그사이 사라졌거나 눌리지 않으면, 지금 화면 제목으로
  if (document.activeElement === null || document.activeElement === document.body) {
    document.querySelector('.content > section:not([hidden]) h1').focus();
  }
});
function showInfo(title, message, items) {
  if (document.getElementById('expiredDialog').open) return; // 로그인 만료 알림이 먼저
  document.getElementById('infoTitle').textContent = title;
  document.getElementById('infoDesc').textContent = message;
  const list = document.getElementById('infoList');      // 덧붙일 줄 (예: '다른 기기에서 바뀐 항목: 직함')
  list.replaceChildren();
  (items || []).forEach(function (text) {
    el(list, 'li', '', text);
  });
  list.hidden = list.children.length === 0;
  if (!infoDialog.open) infoDialog.showModal();           // 포커스가 '확인' 버튼으로
}

const fileDialog = document.getElementById('fileDialog'); // 포트폴리오 파일 미리보기 창


// ===== 2. 명함 저장소 =====
// 명함 목록은 데모 모드에서는 이 브라우저의 localStorage에, 서버 모드에서는 서버(/api/cards)에 저장한다.
// 어느 모드든 명함을 바꾼 코드는 saveCards() → refreshAll() 순서로 부르면 된다.
// (서버 모드의 saveCards는 바뀐 명함만 골라 서버로 보낸다: 아래 '서버에 명함 저장')
const CARDS_KEY = 'onlineCards';    // 명함 목록을 저장할 때 쓰는 이름
const OLD_CARD_KEY = 'onlineCard';  // 예전 버전(명함 한 장)이 쓰던 이름: 남아 있으면 목록으로 옮김
const EDITABLE_KEYS = ['template', 'photo', 'name', 'title', 'company', 'intro', 'phone', 'email', 'sns', 'showPhone', 'searchable']; // 명함 제작 화면에서 고치는 항목
const FIELD_NAMES = {               // 다른 기기에서 바뀐 항목을 알려 줄 때 쓰는 이름
  template: '템플릿', photo: '프로필 사진', name: '이름', title: '직함', company: '회사', intro: '한 줄 소개', phone: '휴대폰 번호', email: '이메일',
  sns: 'SNS 주소', showPhone: '휴대폰 번호 공개', searchable: '검색 노출', showEmail: '이메일 공개', showSns: 'SNS 공개',
  showPortfolio: '포트폴리오 공개', portfolio: '포트폴리오 자료', slug: '명함 주소'
};
const TEMPLATE_NAMES = {
  basic: '기본', minimal: '미니멀', dark: '다크', soft: '소프트',
  gradient: '그라데이션', classic: '클래식', bold: '볼드', forest: '포레스트'
};
const MAX_WORKS = 6;                // 포트폴리오 자료 최대 개수 (명함 주소와 QR이 너무 길어지지 않게)

let cards = [];          // 발행한 명함 목록 (최근에 만든 것이 앞)
let selectedId = '';     // QR·포트폴리오·검색·개인정보 화면에서 고른 명함 id (화면끼리 같이 씀)
let statsTarget = 'all'; // 통계 화면에서 고른 명함 ('all'이면 모든 명함)

function newId() {       // 겹치지 않는 id: 지금 시각 + 무작위 글자
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch (error) {
    return null;         // 저장이 막혔거나 망가진 값
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    // 저장이 막힌 브라우저(사생활 보호 모드 등)는 저장 없이 진행
  }
}

// 빠진 칸을 기본값으로 채운 명함
function normalizeCard(card) {
  const result = Object.assign({
    id: newId(), template: 'basic', photo: '', name: '', title: '', company: '', intro: '', phone: '', email: '',
    showPhone: true, showEmail: true, showSns: true, showPortfolio: true, searchable: true,
    publishedAt: today(), updatedAt: today()
  }, card);
  result.photo = photoFileId(result.photo);        // 프로필 사진 파일 id (없거나 이상하면 '')
  result.sns = Array.isArray(card.sns) ? card.sns : [];
  result.portfolio = Array.isArray(card.portfolio) ? card.portfolio : [];
  result.consents = Array.isArray(card.consents) ? card.consents : [];
  if (result.consents.length === 0) {
    result.consents.push({ on: result.searchable !== false, at: result.publishedAt }); // 발행할 때의 동의 상태
  }
  return result;
}

// 저장된 명함 목록 읽기
function loadCards() {
  let list = readJson(CARDS_KEY);
  if (!Array.isArray(list)) {
    list = [];
    const old = readJson(OLD_CARD_KEY);        // 예전 버전에서 발행한 명함 한 장
    if (old && old.draft && old.draft.name) {
      const date = old.publishedAt || today();
      list.push(Object.assign({}, old.draft, { publishedAt: date, updatedAt: date }));
    }
  }
  return list.filter(function (card) {
    return card && typeof card === 'object' && card.name;
  }).map(normalizeCard);
}

// 명함 목록 저장 → Promise (서버 모드에서 저장이 끝나면 성공, 실패하면 ApiError. 데모 모드는 바로 성공)
// 부르는 쪽은 결과를 기다리지 않아도 된다: 저장 상태는 화면 아래 저장 표시줄이 알려 준다
function saveCards() {
  if (API.isServer()) return saveCardsToServer();
  writeJson(CARDS_KEY, cards);
  try {
    localStorage.removeItem(OLD_CARD_KEY);     // 예전 형식은 옮겼으니 지움
  } catch (error) {
    // 저장소가 막힌 경우
  }
  return Promise.resolve();
}

// ----- 서버에 명함 저장 (서버 모드) -----
// 명함마다 '서버에 마지막으로 저장한 내용(JSON)'을 기억해 두고, saveCards()가 불리면 지금 명함과 비교한다.
//   바뀐 명함 → 저장(PUT) / 목록에서 없어진 명함 → 지우기(DELETE) / 그대로인 명함 → 요청 안 함
// 명함 하나에 요청은 한 번에 하나씩만 보낸다. (먼저 보낸 요청이 늦게 도착해서 새 내용을 덮어쓰지 않게)
// 보내는 사이에 또 바뀌면, 앞 요청이 끝난 뒤 가장 새 내용만 한 번 더 보낸다.
// 판(rev): 서버는 명함을 저장할 때마다 rev를 1씩 올린다. 저장할 때 내가 알고 있는 rev를 같이 보내서(API가 baseRev로 보냄)
// 그사이 다른 기기가 먼저 고쳤으면 서버가 409 CARD_CONFLICT와 최신 명함을 돌려준다 → 최신 명함으로 바꾸고 알려 줌
const savedJson = new Map();  // 명함 id → 서버에 저장된 명함 JSON
const saveJobs = new Map();   // 명함 id → 지금 서버와 맞추고 있는 작업 (Promise)
let saveError = null;         // 마지막으로 실패한 저장의 오류 (저장 표시줄에 이유로 씀)
let lastSaveOk = true;        // 마지막으로 끝난 저장이 성공했는지 ('저장했어요'를 보여 줄지 정할 때 씀)

// 비교용 글자: 명함을 JSON으로 (주소 slug와 판 rev는 서버가 정하는 값이라 뺌)
function cardJson(card) {
  const copy = Object.assign({}, card);
  delete copy.slug;
  delete copy.rev;
  return JSON.stringify(copy);
}

// 서버가 가진 내용이라고 기억해 둠 (처음에 서버에서 받아 온 명함)
function rememberSaved(card) {
  savedJson.set(card.id, cardJson(card));
}

// 서버에 아직 반영되지 않은 명함인지 (지운 명함은 서버에 남아 있으면 '아직 안 지움')
function isCardUnsaved(id) {
  const card = findCard(id);
  return card ? savedJson.get(id) !== cardJson(card) : savedJson.has(id);
}

// 저장하지 못한 변경이 하나라도 있는지 (데모 모드는 늘 바로 저장되므로 false)
function hasUnsaved() {
  if (!API.isServer()) return false;
  const changed = cards.some(function (card) {
    return isCardUnsaved(card.id);
  });
  return changed || Array.from(savedJson.keys()).some(function (id) {
    return !findCard(id);
  });
}

// 바뀐 명함을 모두 서버와 맞춤
function saveCardsToServer() {
  const ids = new Set(cards.map(function (card) {
    return card.id;
  }));
  savedJson.forEach(function (json, id) {
    ids.add(id);                                 // 목록에서 지운 명함도 (서버에서 지워야 하니까)
  });
  const jobs = [];
  ids.forEach(function (id) {
    if (saveJobs.has(id) || isCardUnsaved(id)) jobs.push(syncCard(id));
  });
  const all = Promise.all(jobs);
  all.catch(function () {
    // 실패는 syncCard가 저장 표시줄에 알림 (여기서 받아 두어야 '처리 안 한 오류'로 콘솔에 찍히지 않음)
  });
  return all;
}

// 명함 하나를 서버와 맞춤 → Promise (이미 맞추는 중이면 그 작업을 돌려줌. 그 작업이 새 내용까지 이어서 보냄)
function syncCard(id) {
  if (saveJobs.has(id)) return saveJobs.get(id);
  const job = sendCard(id).then(function () {
    saveJobs.delete(id);
    lastSaveOk = true;
    if (isCardUnsaved(id)) return syncCard(id);  // 끝나는 순간에 또 바뀌었으면 한 번 더
    updateSaveBar();
    return null;
  }, function (error) {
    saveJobs.delete(id);
    lastSaveOk = false;
    saveError = error;                           // 저장 표시줄이 '저장하지 못했어요 + 다시 시도'와 이유를 보여 줌
    if (error && error.code === 'CARD_CONFLICT') handleConflict(id, error);
    updateSaveBar();
    throw error;
  });
  saveJobs.set(id, job);
  updateSaveBar();
  return job;
}

// 같은 명함 객체를 서버의 내용으로 바꿈 (다른 곳에서 그 명함을 가리키고 있어도 그대로 쓰이게)
function replaceCard(card, fresh) {
  Object.keys(card).forEach(function (key) {
    delete card[key];
  });
  Object.assign(card, normalizeCard(fresh));
  rememberSaved(card);                           // 서버와 같으니 '저장 안 됨'이 아님
}

// 두 값이 같은지 (SNS 목록 같은 배열·객체도 내용으로 비교)
function sameValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// 항목 이름 목록: ['title', 'intro'] → '직함, 한 줄 소개'
function fieldNames(keys) {
  return keys.map(function (key) {
    return FIELD_NAMES[key] || key;
  }).join(', ');
}

// 알림 창에 보여 줄 값 (글자로만): 스위치는 켜짐/꺼짐, 템플릿은 이름, SNS는 주소, 긴 글은 30자에서 …로 줄임
function shownValue(key, value) {
  if (['showPhone', 'searchable', 'showEmail', 'showSns', 'showPortfolio'].includes(key)) return value !== false ? '켜짐' : '꺼짐';
  if (key === 'photo') return value ? '사진 있음' : '사진 없음'; // 파일 id는 사람이 읽을 값이 아님
  let text = String(value || '').trim();
  if (key === 'template') text = TEMPLATE_NAMES[value] || text;
  if (key === 'sns') {
    text = (Array.isArray(value) ? value : []).map(function (item) {
      return String(item.url || '').replace(/^https?:\/\/(www\.)?/, ''); // 'https://www.' 은 빼고 짧게
    }).join(', ');
  }
  if (text === '') return '비어 있음';
  return '‘' + (text.length > 30 ? text.slice(0, 30) + '…' : text) + '’';
}

// 이 기기가 마지막으로 알던 서버 명함과 최신 서버 명함을 비교해서, 다른 기기에서 바뀐 항목을 찾음
function changedElsewhere(card, latest) {
  const known = savedJson.has(card.id) ? JSON.parse(savedJson.get(card.id)) : card;
  known.slug = card.slug;                        // 주소는 savedJson에 없어서 목록의 명함에서
  return Object.keys(FIELD_NAMES).filter(function (key) {
    return !sameValue(known[key], latest[key]);
  });
}

// 다른 기기에서 먼저 고친 명함 (409 CARD_CONFLICT): 서버의 최신 명함으로 바꾸고 무엇이 바뀌었는지 알려 줌
// 명함 제작에서 그 명함을 고치던 중이면 입력 내용을 최신 명함 위에 다시 얹음 (rebaseDraft: 내가 고친 항목만 남기고 나머지는 최신 값)
// → 다른 기기에서 숨긴 휴대폰 번호 같은 설정을 예전 화면 그대로 다시 발행해서 되돌리는 일이 없게. 다시 발행은 직접 눌러야 함
function handleConflict(id, error) {
  const card = findCard(id);
  const latest = error.data && error.data.card;
  if (!card || !latest || latest.id !== id) return;
  const fresh = normalizeCard(Object.assign({}, latest));
  const there = changedElsewhere(card, fresh);
  replaceCard(card, latest);
  let both = [];
  if (editingId === id && step !== 'done') {
    const merged = rebaseDraft(card);
    both = merged.both;
  }
  refreshAll();
  const thereOnly = there.filter(function (key) {
    return !both.includes(key);
  });
  const items = [];
  if (thereOnly.length > 0) items.push('다른 기기에서 바뀐 항목: ' + fieldNames(thereOnly));
  both.forEach(function (key) {                  // 같은 항목을 양쪽에서 고쳤으면 다른 기기의 값도 보여 줘서 비교할 수 있게
    items.push('양쪽에서 고친 항목: ' + FIELD_NAMES[key] + ' — 다른 기기: ' + shownValue(key, fresh[key]) + ' (이 기기에서 입력한 값을 남겼어요)');
  });
  const label = josa('‘' + cardLabel(card) + '’ 명함', '을', '를') + ' 다른 기기에서 먼저 고쳐서, ';
  if (publishingId === id) {
    showInfo('다른 기기에서 먼저 고친 내용이 있어요',
      label + '이번 반영은 저장하지 않았어요. 최신 내용에 이 기기에서 고친 내용을 합쳐 두었으니, 확인한 뒤 다시 반영해 주세요.', items);
    const parts = [];                            // 창을 닫은 뒤에도 3단계에 남는 안내
    if (thereOnly.length > 0) parts.push('다른 기기에서 바뀐 ' + josa(fieldNames(thereOnly), '을', '를') + ' 불러왔어요.');
    if (both.length > 0) {
      parts.push('양쪽에서 고친 항목은 이 기기에서 입력한 값을 남겼어요: ' + both.map(function (key) {
        return FIELD_NAMES[key] + '(다른 기기: ' + shownValue(key, fresh[key]) + ')';
      }).join(', ') + '.');
    }
    parts.push('확인한 뒤 ‘변경 사항 반영하기’를 다시 눌러 주세요.');
    publishError.textContent = parts.join(' ');
  } else {
    showInfo('다른 기기에서 먼저 고친 내용이 있어요',
      label + '방금 바꾼 내용은 저장하지 않았어요. 최신 내용을 불러왔으니 필요하면 다시 바꿔 주세요.', items);
  }
}

// ----- 다른 기기에서 바꾼 명함 불러오기 (서버 모드) -----
// 이 탭으로 돌아오면(visibilitychange·focus) 이 기기에 저장 안 한 변경이 없을 때만 서버의 명함 목록을 다시 받아 맞춤
const CARDS_REFRESH_MS = 10 * 1000;              // 10초에 한 번까지만
let cardsCheckedAt = 0;

function refreshCardsFromServer() {
  if (!API.isServer() || !API.user || leaving) return;
  if (hasUnsaved() || saveJobs.size > 0 || uploadingCount() > 0) return; // 이 기기의 변경이 먼저
  if (Date.now() - cardsCheckedAt < CARDS_REFRESH_MS) return;
  cardsCheckedAt = Date.now();
  API.listCards().then(function (list) {
    if (hasUnsaved() || saveJobs.size > 0) return; // 받아 오는 사이에 고쳤으면 이번에는 넘어감
    mergeServerCards(list);
  }, function () {
    // 못 받아도 지금 화면은 그대로
  });
}

// 서버의 명함 목록으로 맞춤: 바뀐 명함은 새 내용으로, 새로 생긴 명함은 더하고, 지워진 명함은 뺌
function mergeServerCards(list) {
  const fresh = list.filter(function (card) {
    return card && typeof card === 'object' && card.name;
  });
  let changed = fresh.length !== cards.length;
  const next = fresh.map(function (serverCard) {
    const local = findCard(serverCard.id);
    if (!local) {
      changed = true;
      const card = normalizeCard(serverCard);
      rememberSaved(card);
      return card;                               // 다른 기기에서 새로 만든 명함
    }
    if (local.id === editingId && editorDirty()) return local; // 고치는 중인 명함은 그대로 (발행할 때 서버가 알려 주면 입력을 최신 명함에 합침)
    if (cardJson(local) !== cardJson(normalizeCard(serverCard)) || local.slug !== serverCard.slug || local.rev !== serverCard.rev) {
      changed = true;
      replaceCard(local, serverCard);
      if (local.id === editingId) rebaseDraft(local); // 열어 두기만 한 편집기도 최신 내용으로 (고친 것이 없으니 그대로 바뀜)
    }
    return local;
  });
  cards.forEach(function (card) {
    if (!fresh.some(function (item) {
      return item.id === card.id;
    })) savedJson.delete(card.id);               // 다른 기기에서 지운 명함
  });
  cards = next;
  if (!changed) return;
  if (editingId && !findCard(editingId) && !editorDirty()) startNewCard(false); // 보던 명함이 지워졌으면 새 명함부터
  refreshAll();
}

// 보내고 있는 저장 요청이 모두 끝날 때까지 기다림 (성공·실패와 상관없이)
function settleSaves() {
  const running = Array.from(saveJobs.values()).map(function (job) {
    return job.catch(function () {});
  });
  if (running.length === 0) return Promise.resolve();
  return Promise.all(running).then(settleSaves);         // 끝나면서 새 요청을 이어 보냈을 수도 있어서 한 번 더 확인
}

// 서버에서 명함 하나 지우기 (확인 창의 할 일): 목록에서 빼고 서버와 맞춤. 실패하면 목록에 되돌림
function removeCardOnServer(card) {
  const index = cards.indexOf(card);
  if (index >= 0) cards.splice(index, 1);
  saveCards();
  return syncCard(card.id).catch(function (error) {
    if (!findCard(card.id)) cards.splice(Math.max(0, Math.min(index, cards.length)), 0, card); // 서버에 아직 있으니 목록에 되돌림
    updateSaveBar();
    throw error;                                 // 확인 창이 이유를 보여 줌
  });
}

// 지금 명함 내용을 서버에 한 번 보냄 (보내는 동안 또 바뀌었으면 끝난 뒤 다시 보냄)
function sendCard(id) {
  const card = findCard(id);
  if (!card) {                                   // 목록에서 지운 명함
    if (!savedJson.has(id)) return Promise.resolve(); // 서버에 없는 명함이면 할 일 없음
    return API.deleteCard(id).then(function () {
      savedJson.delete(id);
    });
  }
  const json = cardJson(card);
  if (savedJson.get(id) === json) return Promise.resolve(); // 서버와 같음
  return API.saveCard(card, publicData(card)).then(function (saved) {
    savedJson.set(id, json);                     // 보낸 내용이 서버에 저장됨
    if (saved && typeof saved.rev === 'number') card.rev = saved.rev; // 다음 저장 때 '내가 아는 판'으로 보냄
    if (saved && saved.slug && card.slug !== saved.slug) {
      card.slug = saved.slug;                    // 처음 저장한 명함: 서버가 정해 준 주소(/c/뒤)를 붙임
      refreshAll();                              // 주소·QR을 보여 주는 화면을 다시 그림
    }
    return sendCard(id);
  });
}

function findCard(id) {
  return cards.find(function (card) {
    return card.id === id;
  }) || null;
}

function currentCard() { // 지금 고른 명함
  return findCard(selectedId);
}

function roleText(card) { // '브랜드 디자이너 · 하늘스튜디오'
  return [card.title, card.company].filter(Boolean).join(' · ');
}

function touch(card) {    // 고친 날짜 갱신
  card.updatedAt = today();
}

// 받는 사람에게 공개할 정보만 골라 담음
// 빈 칸과 끈 항목은 아예 빼서, 명함 주소를 풀어 봐도 숨긴 정보가 나오지 않게 한다
function publicData(card) {
  const data = { template: card.template, name: card.name };
  if (card.photo) data.photo = card.photo;         // 프로필 사진은 파일 id만 (사진 내용은 보관함에)
  ['title', 'company', 'intro'].forEach(function (key) {
    if (card[key]) data[key] = card[key];
  });
  if (card.phone && card.showPhone !== false) data.phone = card.phone;
  if (card.email && card.showEmail !== false) data.email = card.email;
  if (card.sns.length > 0 && card.showSns !== false) data.sns = card.sns;
  if (card.portfolio.length > 0 && card.showPortfolio !== false) {
    data.portfolio = card.portfolio.map(function (work) {
      if (work.kind === 'link') return { kind: 'link', title: work.title, url: work.url };
      const file = { kind: 'file', id: work.id, name: work.name, size: work.size }; // 파일 내용은 빼고 이름·크기만
      if (work.title) file.title = work.title;  // 직접 정한 제목은 있을 때만 넣음 (주소가 짧아지게)
      return file;
    });
  }
  if (card.searchable === false) data.searchable = false;
  data.updatedAt = card.updatedAt;
  return data;
}

// 명함 주소
//   서버 모드: 서버가 정해 준 바뀌지 않는 주소 'http://…/c/k3x9a2q' (아직 주소를 못 받았으면 '')
//   데모 모드: card.html과 같은 폴더의 view.html# 뒤에 공개 정보를 넣음 (정보를 고치면 주소가 바뀜)
function cardUrl(card) {
  if (API.isServer()) return card.slug ? API.cardUrl(card.slug) : '';
  const page = new URL('view.html', location.href);
  page.hash = encodeCard(publicData(card)); // template_script.js
  return page.href;
}

// QR 코드에 넣을 주소: 서버 모드는 끝에 ?src=qr을 붙여서 QR로 연 횟수를 따로 셈 (복사·공유는 cardUrl)
function qrUrl(card) {
  if (API.isServer()) return card.slug ? API.cardUrl(card.slug, 'qr') : '';
  return cardUrl(card);
}

// 검색 노출 켜고 끄기: 바꿀 때마다 본인 동의 기록을 남김
function setSearchable(card, on) {
  if ((card.searchable !== false) === on) return;
  card.searchable = on;
  card.consents.push({ on: on, at: nowStamp() });
  touch(card);
  if (card.id === editingId) {          // 명함 제작 화면에서 같은 명함을 고치고 있으면 거기도 맞춤
    draft.searchable = on;
    searchableBox.checked = on;
    updatePreview();
  }
}

// 명함 지우기 (확인 창에서 '지우기'를 눌러야 지움)
//   데모 모드: 이 브라우저에서만 지움 (이미 나눠 준 view.html# 주소에는 정보가 들어 있어서 계속 열림)
//   서버 모드: 서버에서 지울 때까지 확인 창이 열려 있음. 지우면 그 주소와 QR은 더 열리지 않음
function deleteCard(card) {
  const server = API.isServer();
  askConfirm(
    josa('‘' + cardLabel(card) + '’ 명함', '을', '를') + ' 지울까요?',
    server
      ? '명함과 포트폴리오 파일, 통계가 서버에서 지워져요. 이미 나눠 준 주소와 QR은 더 이상 열리지 않아요. 되돌릴 수 없어요.'
      : '목록과 포트폴리오 파일이 이 브라우저에서 지워져요. 데모 모드라서, 이미 나눠 준 주소와 QR은 계속 열려요.',
    '지우기',
    server ? { busyText: '지우는 중…', run: function () { return removeCardOnServer(card); } } : null
  ).then(function (ok) {
    if (!ok) return;
    cards = cards.filter(function (item) {
      return item.id !== card.id;
    });
    if (!server) {
      card.portfolio.forEach(function (work) {
        if (work.kind === 'file') deleteFile(work.id); // 보관해 둔 파일도 지움 (서버 모드는 서버가 명함과 함께 지움)
      });
    }
    if (card.id === editingId) startNewCard(false); // 고치던 명함이면 제작 화면을 새 명함으로
    dropUnusedPhoto(card.photo);                    // 데모 모드: 다른 명함이 안 쓰는 프로필 사진도 지움
    saveCards();
    refreshAll();
    // 누른 버튼이 사라졌으니 목록 제목(명함이 없으면 화면 제목)으로 포커스를 옮김
    const target = cards.length > 0 ? document.getElementById('cardListTitle') : document.querySelector('[data-page="home"] h1');
    target.focus();
  });
}

// 데모 모드: 어느 명함에도, 만들던 명함에도 안 쓰는 프로필 사진을 이 브라우저 보관함에서 지움
// (서버 모드는 화면에서 지우지 않음: 명함을 지우면 서버가 함께 지우고, 하루 넘게 어디에도 안 붙은 파일도 서버가 정리함.
//  저장이 끝나기 전에 지웠다가 저장에 실패하면 서버의 명함이 없는 사진을 가리키게 되므로)
function dropUnusedPhoto(id) {
  if (!id || API.isServer() || draft.photo === id) return;
  const used = cards.some(function (card) {
    return card.photo === id;
  });
  if (used) return;
  forgetPhoto(id);   // template_script.js: 만들어 둔 임시 주소 정리
  deleteFile(id);
}

// 명함 고르는 칸(select)들을 목록으로 채움
function fillCardSelects() {
  document.querySelectorAll('.card-select').forEach(function (select) {
    const withAll = select.hasAttribute('data-all'); // 통계 화면은 '모든 명함'도 고를 수 있음
    select.replaceChildren();
    if (withAll) el(select, 'option', '', '모든 명함').value = 'all';
    cards.forEach(function (card) {
      el(select, 'option', '', card.name + (roleText(card) ? ' · ' + roleText(card) : '')).value = card.id;
    });
    select.value = withAll ? statsTarget : selectedId;
  });
}

// 명함이 바뀌면 모든 화면을 다시 그림
function refreshAll() {
  if (!findCard(selectedId)) selectedId = cards.length > 0 ? cards[0].id : '';
  if (statsTarget !== 'all' && !findCard(statsTarget)) statsTarget = 'all';

  const has = cards.length > 0;
  document.querySelectorAll('[data-empty]').forEach(function (box) {
    box.hidden = has;                  // 명함이 없을 때만 안내
  });
  document.querySelectorAll('[data-has-cards]').forEach(function (box) {
    box.hidden = !has;                 // 명함이 있을 때만 내용
  });

  fillCardSelects();
  renderHome();
  renderQrPage();
  renderPortfolioPage();
  renderSearchPage();
  renderStatsPage();
  renderPrivacyPage();
  updateCardLimit();
  updatePreviewLabels();
  if (step === 'done' && findCard(editingId)) showPublished(findCard(editingId)); // 발행 완료 화면의 주소·QR도 최신으로
}

// ----- 명함 장수 제한 (서버 모드: 한 사람 20장) -----
// 제한에 닿으면 '새 명함 만들기' 버튼들을 누를 수 없게 하고, 그 까닭을 미리 보여 줌 (3단계까지 다 쓴 뒤에 알게 되지 않게)
function maxCards() {
  if (!API.isServer()) return Infinity;           // 데모 모드는 제한 없음
  return (API.config && API.config.maxCards) || 20;
}

function atCardLimit() {
  return cards.length >= maxCards();
}

function updateCardLimit() {
  const full = atCardLimit();
  document.querySelectorAll('[data-new-card]').forEach(function (button) {
    button.disabled = full;
  });
  document.querySelectorAll('[data-card-limit]').forEach(function (note) {
    note.hidden = !full;
  });
  document.querySelectorAll('[data-max-cards]').forEach(function (number) {
    number.textContent = String(maxCards());
  });
  updateMakeMode();
}

// 받는 사람 화면 미리보기 제목: 서버에 아직 저장하지 못한 변경이 있으면 그렇다고 붙임
function updatePreviewLabels() {
  const card = currentCard();
  const pending = Boolean(card) && API.isServer() && isCardUnsaved(card.id);
  document.querySelectorAll('[data-preview-label]').forEach(function (label) {
    label.textContent = pending
      ? (saveJobs.has(card.id) ? '받는 사람 화면 · 저장하는 중' : '받는 사람 화면 · 아직 저장 안 됨')
      : '받는 사람 화면';
  });
}

// 명함 고르는 칸을 바꾸면: 다른 화면도 같은 명함을 보여 줌
document.querySelectorAll('.card-select').forEach(function (select) {
  select.addEventListener('change', function () {
    if (select.hasAttribute('data-all')) {
      statsTarget = select.value;
    } else {
      selectedId = select.value;
    }
    refreshAll();
  });
});

// '새 명함 만들기' 버튼들 (나중에 만들어지는 버튼도 있어서 문서 전체에서 한 번에 받음)
// 다른 명함을 만들던 중이면 입력한 내용을 버려도 되는지 먼저 물어봄
document.addEventListener('click', function (event) {
  if (event.target.closest('[data-new-card]')) {
    leaveDraftThen(function () {
      startNewCard(true);
    });
  }
});


// ===== 3. 메뉴 바: 주소의 #값에 맞는 화면 보여 주기 =====
// 메뉴를 더할 때는 card.html의 .menu 안 링크와 <main> 바로 아래 <section data-page>를 같은 이름으로 만든다.
// 휴대폰의 '전체 메뉴' 창(#menuSheet)은 .menu를 그대로 옮겨 만들어서 따로 고칠 필요가 없다.
const menu = document.querySelector('.menu');
const menuLinks = document.querySelectorAll('.menu a');
const sections = document.querySelectorAll('.content > section'); // main 바로 아래 section만 (안쪽 section은 제외)
let pendingFocus = null; // 화면을 바꾼 뒤 포커스를 줄 요소 (없으면 그 화면의 제목 h1)

// 주소 끝의 #값(예: card.html#make)과 data-page가 같은 section 하나만 보여 주는 함수
function showSection(moveFocus) {
  let id = location.hash.slice(1); // '#make' → 'make' (맨 앞의 # 떼기)

  // section은 id가 아니라 data-page로 찾음
  // (id가 #값과 같으면 브라우저가 그 위치로 자동 스크롤해서, 휴대폰에서 위에 붙은 메뉴 바에 제목이 가려짐)
  // 그런 section이 없으면(처음 열었거나 잘못된 주소) 홈을 보여 줌
  const found = Array.from(sections).some(function (section) {
    return section.dataset.page === id;
  });
  if (!found) {
    id = 'home';
  }

  // 고른 section만 보이고 나머지는 숨김
  sections.forEach(function (section) {
    section.hidden = section.dataset.page !== id;
  });

  // 고른 메뉴에만 active 클래스(파란 강조)와 aria-current(화면 낭독기에 '현재 메뉴'라고 알림)를 붙임 (전체 메뉴 창 안의 링크도)
  document.querySelectorAll('.menu a, .sheet-nav a').forEach(function (link) {
    const isCurrent = link.getAttribute('href') === '#' + id;
    link.classList.toggle('active', isCurrent);
    if (isCurrent) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });
  centerMenuLink(id);    // 휴대폰 가로 메뉴: 고른 메뉴가 가운데 오게 옆으로 스크롤

  // 브라우저 탭·방문 기록에 지금 화면 이름이 보이게: '통계 - 온라인 명함'
  const heading = document.querySelector('.content > section[data-page="' + id + '"] h1');
  document.title = heading.textContent.trim() + ' - 온라인 명함';

  window.scrollTo(0, 0); // 메뉴를 바꾸면 본문 맨 위부터 보여 줌

  // 화면이 바뀌었다는 걸 키보드·화면 낭독기 사용자도 알 수 있게 새 화면의 제목으로 포커스를 옮김
  if (moveFocus) {
    const target = pendingFocus || heading;
    pendingFocus = null;
    if (target === heading || target.classList.contains('panel-title')) {
      target.focus({ preventScroll: true });           // 제목은 맨 위라 스크롤할 필요 없음
    } else {
      focusField(target);                              // 고칠 입력칸·스위치: 화면 가운데로 옮긴 뒤 포커스
    }
  }

  // 서버 모드: 통계가 보이는 화면에 들어오면 새 통계를 받아 옴 (30초 안에 받았으면 그대로)
  if (id === 'home' || id === 'stats') refreshStats(false);
}

// 지금 보이는 화면 이름 ('home', 'make' …)
function currentPage() {
  const shown = Array.from(sections).find(function (section) {
    return !section.hidden;
  });
  return shown ? shown.dataset.page : 'home';
}

// 다른 화면으로 가기 (focusTarget: 간 뒤에 포커스를 줄 요소)
function goPage(page, focusTarget) {
  pendingFocus = focusTarget || null;
  if (location.hash === '#' + page) {
    showSection(true);  // 같은 화면이면 hashchange가 안 일어나서 직접 부름
  } else {
    location.hash = page; // → hashchange → showSection(true)
  }
}

window.addEventListener('hashchange', function () {
  showSection(true);    // 메뉴를 눌러 #값이 바뀔 때마다 실행
});

// 지금 보고 있는 화면의 메뉴를 다시 누르면 (#값이 같아서 hashchange가 없음) 그 화면의 제목으로 포커스
document.addEventListener('click', function (event) {
  const link = event.target.closest('.menu a, .sheet-nav a');
  if (!link || link.getAttribute('href') !== location.hash) return;
  event.preventDefault();
  if (menuSheet.open) menuSheet.close();
  goPage(location.hash.slice(1));
});

// 본문 바로가기: #값을 바꾸지 않고(바꾸면 홈으로 감) 지금 화면의 제목으로 포커스
document.querySelector('[data-skip]').addEventListener('click', function (event) {
  event.preventDefault();
  document.querySelector('.content > section:not([hidden]) h1').focus();
});

// ----- 휴대폰 가로 메뉴: 고른 메뉴를 가운데로, 더 있으면 가장자리를 흐리게 -----
function centerMenuLink(id) {
  const link = menu.querySelector('a[href="#' + id + '"]');
  if (!link || menu.scrollWidth <= menu.clientWidth) return;        // 넓은 화면(세로 메뉴)이면 할 일 없음
  menu.scrollLeft = link.offsetLeft - (menu.clientWidth - link.offsetWidth) / 2;
  updateMenuFade();
}

// 옆으로 더 넘길 메뉴가 있는 쪽을 흐리게 (data-fade: 'left', 'right', 'both' → card_style.css)
function updateMenuFade() {
  const left = menu.scrollLeft > 4;
  const right = menu.scrollLeft + menu.clientWidth < menu.scrollWidth - 4;
  menu.dataset.fade = left && right ? 'both' : left ? 'left' : right ? 'right' : '';
}
menu.addEventListener('scroll', updateMenuFade, { passive: true });

// 키보드(Tab)로 메뉴를 옮겨 다닐 때도 포커스 받은 메뉴를 가운데로 (흐린 가장자리나 화면 밖에 있지 않게)
menu.addEventListener('focusin', function (event) {
  const link = event.target.closest('a');
  if (link) centerMenuLink(link.getAttribute('href').slice(1));
});

// 화면 너비가 바뀌면(휴대폰을 돌리거나 창 크기를 바꿈) 지금 화면의 메뉴가 다시 보이게 가운데로
let menuWidth = window.innerWidth;
window.addEventListener('resize', function () {
  if (window.innerWidth !== menuWidth) {               // 휴대폰 주소창이 숨거나 나올 때(높이만 바뀜)는 그대로 둠
    menuWidth = window.innerWidth;
    const active = menu.querySelector('a.active');
    if (active) centerMenuLink(active.getAttribute('href').slice(1));
  }
  updateMenuFade();
});

// ----- 휴대폰 '전체 메뉴' 창: 메뉴 9개를 묶음(내 명함·관리·기업·설정)별로 -----
const menuSheet = document.getElementById('menuSheet');

// .menu의 묶음 제목과 링크를 그대로 옮겨 창 안의 목록을 만듦 (처음 한 번)
function buildMenuSheet() {
  const nav = document.getElementById('menuSheetNav');
  let list = null;
  Array.from(menu.children).forEach(function (node) {
    if (node.classList.contains('menu-title')) {
      el(nav, 'h3', 'sheet-group', node.textContent);  // 묶음 제목
      list = null;
      return;
    }
    if (node.tagName !== 'A') return;
    if (!list) list = el(nav, 'ul', 'sheet-list');
    el(list, 'li').appendChild(node.cloneNode(true));   // 아이콘과 글자를 그대로 복사
  });
}
buildMenuSheet();

document.getElementById('menuAll').addEventListener('click', function () {
  menuSheet.showModal();
  const current = menuSheet.querySelector('.sheet-nav a[aria-current="page"]');
  if (current) current.focus();                          // 지금 화면의 메뉴에 포커스
});

document.getElementById('menuSheetClose').addEventListener('click', function () {
  menuSheet.close();
});

// 창 안의 링크·버튼을 누르면 창을 닫음 (다른 화면으로 가면 그 화면 제목으로 포커스가 감)
menuSheet.addEventListener('click', function (event) {
  if (event.target === menuSheet) {                      // 창 바깥(어두운 배경)을 누름
    menuSheet.close();
    return;
  }
  if (event.target.closest('a, [data-logout]')) menuSheet.close();
});


// ===== 4. 통계 숫자와 그래프 =====
// 서버 모드: 서버가 센 실제 기록(API.stats)을 쓴다. 명함 페이지가 열리거나 버튼을 누르면 서버가 날짜별로 1씩 센다.
// 데모 모드: 서버가 없어서 실제 조회 기록을 모을 수 없다. 대신 '명함 id + 날짜'로 항상 같은 값이 나오는 난수를 만들어
// 그럴듯한 예시 통계를 보여 준다. (같은 명함·같은 날짜면 새로고침해도 숫자가 그대로)
const STATS_DAYS = 180;              // 서버에서 받아 오는 기간: 90일을 고르면 그 전 90일과도 비교하므로 180일치
const STATS_REFRESH_MS = 30 * 1000;  // 통계를 다시 받아 오는 최소 간격 (30초)
let serverStats = null;   // 서버 모드: API.stats 결과 { from, to, cards: { 명함 id: { 'YYYY-MM-DD': { views, qr, … } } } }
let statsLoadedAt = 0;    // 통계를 마지막으로 받은 시각 (ms, 0이면 아직 못 받음)
let statsError = null;    // 마지막으로 받아 오다 실패한 오류 (성공하면 null)
let statsJob = null;      // 받아 오는 중인 요청 (Promise)

// 통계의 '오늘': 서버 모드는 서버가 알려 준 날짜(한국 날짜, 서버가 기록을 나누는 기준), 데모 모드는 이 컴퓨터의 날짜
function statsToday() {
  const to = serverStats && /^\d{4}-\d{2}-\d{2}$/.test(serverStats.to) ? serverStats.to.split('-').map(Number) : null;
  return API.isServer() && to ? new Date(to[0], to[1] - 1, to[2]) : new Date();
}

// 서버 모드: 통계를 서버에서 다시 받아 옴 (force가 아니면 30초 안에 받은 적이 있을 때 그대로 둠)
function refreshStats(force) {
  if (!API.isServer()) return Promise.resolve();
  if (statsJob) return statsJob;                         // 이미 받아 오는 중
  if (!force && statsLoadedAt > 0 && Date.now() - statsLoadedAt < STATS_REFRESH_MS) return Promise.resolve();
  statsJob = API.stats(STATS_DAYS).then(function (data) {
    serverStats = data;
    statsLoadedAt = Date.now();
    statsError = null;
    renderStatsViews();                                  // 숫자가 보이는 곳만 다시 그림 (입력 중인 칸·포커스는 그대로)
  }, function (error) {
    statsError = error;                                  // 예전 숫자는 그대로 두고 '못 받았어요'를 보여 줌
  }).then(function () {
    statsJob = null;
    updateStatsStamps();
  });
  return statsJob;
}

// '14:05 기준' 같은 받은 시각 표시 (홈·통계 화면)
function updateStatsStamps() {
  const text = statsError
    ? '통계를 새로 받지 못했어요' + (statsLoadedAt > 0 ? ' · ' + clockText(new Date(statsLoadedAt)) + ' 기준' : '')
    : statsLoadedAt > 0 ? clockText(new Date(statsLoadedAt)) + ' 기준' : '';
  document.querySelectorAll('[data-stats-stamp]').forEach(function (stamp) {
    stamp.textContent = text;
    stamp.classList.toggle('is-error', Boolean(statsError));
  });
}

// '새로 고침' 버튼 (홈·통계 화면에 하나씩)
document.querySelectorAll('[data-stats-refresh]').forEach(function (button) {
  button.addEventListener('click', function () {
    const done = setBusy(button, '받는 중…');
    refreshStats(true).then(function () {
      done();
      document.getElementById('statsLive').textContent = statsError
        ? '통계를 새로 받지 못했어요. ' + errorText(statsError)
        : '통계를 새로 고쳤어요. ' + clockText(new Date(statsLoadedAt)) + ' 기준이에요.';
    });
  });
});

// 다른 탭에 갔다가 돌아오면: 다른 기기에서 바꾼 명함을 맞추고, (통계가 보이는 화면이면) 새 통계를 받아 옴
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible') return;
  refreshCardsFromServer();
  const page = currentPage();
  if (page === 'home' || page === 'stats') refreshStats(false);
});
window.addEventListener('focus', refreshCardsFromServer);   // 다른 창에 있다가 이 창을 누른 경우

// 서버 모드: 서버가 센 하루 숫자 (기록이 없는 날은 모두 0)
function realDayStats(card, date) {
  const days = serverStats && serverStats.cards ? serverStats.cards[card.id] : null;
  const counts = days ? days[dateKey(date)] : null;
  const result = {};
  STAT_KEYS.forEach(function (key) {
    result[key] = counts ? Number(counts[key]) || 0 : 0;
  });
  return result;
}

// 글자 → 32비트 숫자 (FNV-1a 해시)
function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// 글자 → 0 이상 1 미만의 '정해진' 난수 (mulberry32)
function seeded(text) {
  let t = (hashText(text) + 0x6D2B79F5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// 명함 한 장의 하루 통계 (서버 모드: 실제 기록, 데모 모드: 아래의 예시 숫자)
function dayStats(card, date) {
  if (API.isServer()) return realDayStats(card, date);
  const key = card.id + '|' + dateKey(date);
  function rand(n) {
    return seeded(key + '|' + n);
  }
  function part(min, spread, n) {      // 조회수 가운데 일부 (예: 38~50%)
    return Math.round(views * (min + rand(n) * spread));
  }

  const base = 8 + (hashText(card.id) % 12);                     // 명함마다 다른 평소 조회수 (8~19회)
  const weekend = date.getDay() === 0 || date.getDay() === 6;   // 주말에는 덜 봄
  const views = Math.round(base * (weekend ? 0.55 : 1) * (0.6 + rand(0) * 0.8));
  const searchOn = card.searchable !== false;                    // 검색 노출을 끄면 검색·AI 유입은 0
  const qr = part(0.38, 0.12, 1);
  const search = searchOn ? part(0.12, 0.08, 2) : 0;
  const ai = searchOn ? part(0.05, 0.05, 3) : 0;
  const phoneOn = Boolean(card.phone) && card.showPhone !== false;

  return {
    views: views,
    qr: qr,
    search: search,
    ai: ai,
    link: Math.max(0, views - qr - search - ai),                 // 나머지는 링크 공유로 들어옴
    saves: part(0.12, 0.08, 4),                                  // 연락처 저장
    call: phoneOn ? part(0.04, 0.04, 5) : 0,                     // 공개하지 않은 버튼은 누를 수 없으니 0
    sms: phoneOn ? part(0.02, 0.03, 6) : 0,
    email: card.email && card.showEmail !== false ? part(0.03, 0.04, 7) : 0,
    sns: card.sns.length > 0 && card.showSns !== false ? part(0.05, 0.06, 8) : 0,
    works: card.portfolio.length > 0 && card.showPortfolio !== false ? part(0.04, 0.06, 9) : 0
  };
}

const STAT_KEYS = ['views', 'qr', 'link', 'search', 'ai', 'saves', 'call', 'sms', 'email', 'sns', 'works'];

// 여러 명함의 기간 통계: endOffset일 전에 끝나는 days일 동안 (endOffset이 0이면 오늘까지)
function periodStats(list, days, endOffset) {
  const total = {};
  STAT_KEYS.forEach(function (key) {
    total[key] = 0;
  });
  const daily = [];
  const end = addDays(statsToday(), -endOffset);
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(end, -i);
    let views = 0;
    list.forEach(function (card) {
      const stats = dayStats(card, date);
      STAT_KEYS.forEach(function (key) {
        total[key] += stats[key];
      });
      views += stats.views;
    });
    daily.push({ date: date, views: views });
  }
  return { total: total, daily: daily };
}

// 그래프에 넣을 값: 하루씩
function dailyPoints(daily) {
  return daily.map(function (day) {
    return { short: shortDate(day.date), long: longDate(day.date), value: day.views };
  });
}

// 그래프에 넣을 값: 7일씩 묶어서 (90일은 막대가 너무 가늘어서)
function weeklyPoints(daily) {
  const points = [];
  for (let end = daily.length; end > 0; end -= 7) {
    const week = daily.slice(Math.max(0, end - 7), end);
    const first = week[0].date;
    const last = week[week.length - 1].date;
    points.unshift({
      short: shortDate(first),
      long: longDate(first) + ' ~ ' + longDate(last),
      value: week.reduce(function (sum, day) {
        return sum + day.views;
      }, 0)
    });
  }
  return points;
}

// 숫자 요약 (조회수, QR 스캔, 연락처 저장, 원탭 연락)
const KPI_ITEMS = [
  { key: 'views', label: '조회수', icon: 'fa-solid fa-eye' },
  { key: 'qr', label: 'QR 스캔', icon: 'fa-solid fa-qrcode' },
  { key: 'saves', label: '연락처 저장', icon: 'fa-solid fa-user-plus' },
  { key: 'contact', label: '바로 연락', icon: 'fa-solid fa-phone' }  // 전화 + 문자 + 이메일
];

function kpiValue(total, key) {
  return key === 'contact' ? total.call + total.sms + total.email : total[key];
}

// now: 이번 기간, before: 그 전 기간, compareLabel: '지난주' 같은 비교 대상, hero: 첫 숫자를 크게
function renderKpis(list, now, before, compareLabel, hero) {
  list.replaceChildren();
  KPI_ITEMS.forEach(function (item, index) {
    const value = kpiValue(now, item.key);
    const prev = kpiValue(before, item.key);
    const tile = el(list, 'li', hero && index === 0 ? 'kpi kpi-hero' : 'kpi');
    const label = el(tile, 'p', 'kpi-label');
    icon(label, item.icon);
    label.append(item.label);
    const number = el(tile, 'p', 'kpi-value', formatNumber(value));
    el(number, 'span', 'kpi-unit', '회');

    // 지난 기간과 비교: 화살표 모양과 글자로 늘었는지 알려 줌 (색만으로 알리지 않음)
    const delta = el(tile, 'p', 'kpi-delta');
    const change = prev === 0 ? 0 : Math.round((value - prev) / prev * 100);
    if (prev === 0 && value > 0) {
      delta.textContent = compareLabel + '에는 없었어요';
    } else if (change === 0) {
      delta.textContent = josa(compareLabel, '과', '와') + ' 같아요';
    } else {
      delta.classList.toggle('is-up', change > 0);
      icon(delta, change > 0 ? 'fa-solid fa-arrow-up' : 'fa-solid fa-arrow-down');
      delta.append(compareLabel + '보다 ' + Math.abs(change) + '% ' + (change > 0 ? '늘었어요' : '줄었어요'));
    }
  });
}

// 순위 막대 목록: 이름 · 막대 · 숫자 (items는 보여 줄 순서대로)
function renderRankList(list, items, unit) {
  list.replaceChildren();
  if (items.length === 0) {
    el(list, 'li', 'empty-line', '아직 기록이 없어요.');
    return;
  }
  const total = items.reduce(function (sum, item) {
    return sum + item.value;
  }, 0);
  const max = Math.max.apply(null, items.map(function (item) {
    return item.value;
  }).concat(1));
  items.forEach(function (item) {
    const row = el(list, 'li', 'rank-item');
    el(row, 'span', 'rank-name', item.label);
    const track = el(row, 'span', 'rank-track');
    track.setAttribute('aria-hidden', 'true');             // 막대는 모양뿐, 숫자는 옆 글자로 읽음
    el(track, 'span', 'rank-fill').style.width = (item.value / max * 100) + '%';
    const share = total > 0 ? Math.round(item.value / total * 100) : 0;
    el(row, 'span', 'rank-value', formatNumber(item.value) + unit + ' · ' + share + '%');
  });
}

function sortByValue(items) { // 큰 값부터
  return items.slice().sort(function (a, b) {
    return b.value - a.value;
  });
}

// ----- 막대그래프 (SVG) -----
// figure.chart 안에 .chart-plot(그래프 자리), .chart-live(화면 낭독기 알림), .chart-toggle(표로 보기), 표가 있어야 함
const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(parent, tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.keys(attrs).forEach(function (name) {
    node.setAttribute(name, attrs[name]);
  });
  parent.appendChild(node);
  return node;
}

// 눈금 간격: 1·2·5의 10배수 가운데 5칸 이하로 나뉘는 가장 작은 값 (예: 최댓값 37 → 10씩 4칸)
function niceScale(max) {
  const safeMax = Math.max(max, 1);
  for (let power = 1; ; power *= 10) {
    for (const factor of [1, 2, 5]) {
      const step = factor * power;
      const count = Math.ceil(safeMax / step);
      if (count <= 5) return { step: step, count: Math.max(count, 2) };
    }
  }
}

// 위쪽 모서리만 4px 둥근 막대 (바닥은 직각)
function barPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return 'M' + x + ',' + (y + h) + 'V' + (y + r) +
    'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
    'H' + (x + w - r) +
    'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) +
    'V' + (y + h) + 'Z';
}

// 화면 크기가 바뀌면(숨겨진 화면이 보이게 될 때 포함) 그래프를 다시 그림
const chartObserver = new ResizeObserver(function (entries) {
  entries.forEach(function (entry) {
    drawChart(entry.target.closest('.chart'));
  });
});

// 그래프에 값을 넣고 그림: points = [{ short: '11.27', long: '11월 27일 (목)', value: 32 }]
function setChart(figure, points, title) {
  figure.chartPoints = points;
  figure.chartTitle = title;
  const plot = figure.querySelector('.chart-plot');
  if (!figure.chartReady) {
    setupChart(figure);
    chartObserver.observe(plot);
    figure.chartReady = true;
  }

  // 화면 낭독기용 요약 (그래프 전체를 그림 하나로 읽음)
  const total = points.reduce(function (sum, point) {
    return sum + point.value;
  }, 0);
  const peak = points.reduce(function (best, point) {
    return point.value > best.value ? point : best;
  }, points[0]);
  plot.setAttribute('aria-label', title + ' 막대그래프. 합계 ' + formatNumber(total) + '회, 가장 많은 때는 ' +
    peak.long + ' ' + formatNumber(peak.value) + '회. 왼쪽·오른쪽 화살표로 하나씩 들을 수 있어요.');

  hideChartTip(figure);
  drawChart(figure);
  fillChartTable(figure);
}

function drawChart(figure) {
  const points = figure.chartPoints;
  const plot = figure.querySelector('.chart-plot');
  const width = plot.clientWidth;
  if (!points || points.length === 0 || width === 0) return; // 숨겨진 화면이면 보일 때 다시 그림

  const height = plot.clientHeight;
  const pad = { top: 28, right: 8, bottom: 28, left: 44 };   // 위: 최댓값 숫자, 아래: 날짜, 왼쪽: 눈금 숫자
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const scale = niceScale(Math.max.apply(null, points.map(function (point) {
    return point.value;
  })));
  const top = scale.step * scale.count;                      // 그래프 맨 위 값
  const slot = innerW / points.length;                       // 막대 하나가 차지하는 폭
  const barW = Math.max(2, Math.min(24, slot * 0.6, slot - 2)); // 막대 두께: 24px 이하, 막대 사이 2px 이상
  function yOf(value) {
    return pad.top + innerH - (value / top) * innerH;
  }

  const old = plot.querySelector('svg');
  if (old) old.remove();
  const chart = svgEl(plot, 'svg', { class: 'chart-svg', width: width, height: height, 'aria-hidden': 'true' });

  // 눈금선과 눈금 숫자
  for (let i = 0; i <= scale.count; i++) {
    const value = scale.step * i;
    const y = Math.round(yOf(value)) + 0.5;                  // 0.5: 1px 선을 또렷하게
    svgEl(chart, 'line', { class: i === 0 ? 'chart-base' : 'chart-grid', x1: pad.left, x2: width - pad.right, y1: y, y2: y });
    svgEl(chart, 'text', { class: 'chart-tick', x: pad.left - 8, y: y + 4, 'text-anchor': 'end' }).textContent = formatNumber(value);
  }

  // 막대와 날짜 (날짜는 겹치지 않게 몇 칸씩 건너뛰고, 맨 오른쪽 날짜는 항상 보여 줌)
  const labelEvery = Math.max(1, Math.ceil(44 / slot));
  let peak = 0;
  points.forEach(function (point, index) {
    if (point.value > points[peak].value) peak = index;
    const h = (point.value / top) * innerH;
    if (h > 0) {
      const x = pad.left + slot * index + (slot - barW) / 2;
      svgEl(chart, 'path', { class: 'chart-bar', d: barPath(x, pad.top + innerH - h, barW, h), 'data-index': index });
    }
    if ((points.length - 1 - index) % labelEvery === 0) {
      svgEl(chart, 'text', { class: 'chart-tick', x: pad.left + slot * index + slot / 2, y: height - 8, 'text-anchor': 'middle' }).textContent = point.short;
    }
  });

  // 가장 큰 값에만 숫자를 붙임 (모든 막대에 숫자를 달면 오히려 안 읽힘. 나머지는 말풍선과 표로)
  if (points[peak].value > 0) {
    svgEl(chart, 'text', { class: 'chart-peak', x: pad.left + slot * peak + slot / 2, y: yOf(points[peak].value) - 8, 'text-anchor': 'middle' }).textContent = formatNumber(points[peak].value);
  }

  figure.chartGeom = { left: pad.left, slot: slot, width: width, yOf: yOf }; // 마우스 위치 → 막대 번호 계산용
  if (figure.chartActive !== null && figure.chartActive !== undefined) {
    showChartTip(figure, figure.chartActive);
  }
}

// 막대 하나를 강조하고 말풍선을 띄움 (값이 먼저, 날짜가 뒤에)
function showChartTip(figure, index) {
  const points = figure.chartPoints;
  const geom = figure.chartGeom;
  if (!points || !geom) return null;
  const i = Math.max(0, Math.min(points.length - 1, index));
  const point = points[i];
  const plot = figure.querySelector('.chart-plot');

  figure.chartActive = i;
  plot.classList.add('has-active');
  plot.querySelectorAll('.chart-bar').forEach(function (bar) {
    bar.classList.toggle('is-active', Number(bar.getAttribute('data-index')) === i);
  });

  let tip = plot.querySelector('.chart-tip');
  if (!tip) tip = el(plot, 'div', 'chart-tip');
  tip.replaceChildren();
  el(tip, 'strong', '', formatNumber(point.value) + '회');
  el(tip, 'span', '', point.long);
  const x = geom.left + geom.slot * i + geom.slot / 2;
  tip.style.left = x + 'px';
  tip.style.top = (geom.yOf(point.value) - 10) + 'px';
  tip.classList.toggle('is-left', x < 80);                 // 끝 막대는 말풍선이 그래프 밖으로 나가지 않게
  tip.classList.toggle('is-right', x > geom.width - 80);
  tip.hidden = false;
  return point;
}

function hideChartTip(figure) {
  const plot = figure.querySelector('.chart-plot');
  figure.chartActive = null;
  plot.classList.remove('has-active');
  plot.querySelectorAll('.chart-bar.is-active').forEach(function (bar) {
    bar.classList.remove('is-active');
  });
  const tip = plot.querySelector('.chart-tip');
  if (tip) tip.hidden = true;
}

// 그래프 조작: 마우스를 올리면 가장 가까운 막대, 키보드는 ←→ Home End
function setupChart(figure) {
  const plot = figure.querySelector('.chart-plot');
  const live = figure.querySelector('.chart-live');
  const toggle = figure.querySelector('.chart-toggle');
  const tableBox = document.getElementById(toggle.getAttribute('aria-controls'));

  function announce(point) {           // 화면 낭독기에 지금 막대의 값을 읽어 줌
    if (point) live.textContent = point.long + ' 조회 ' + formatNumber(point.value) + '회';
  }

  // 마우스를 올리거나(pointermove) 손가락으로 누르면(pointerdown) 가장 가까운 막대의 값
  function pointAt(event) {
    const geom = figure.chartGeom;
    if (!geom) return;
    const x = event.clientX - plot.getBoundingClientRect().left;
    showChartTip(figure, Math.floor((x - geom.left) / geom.slot)); // 막대 칸 전체가 가리키는 영역 (막대보다 넓게)
  }
  plot.addEventListener('pointermove', pointAt);
  plot.addEventListener('pointerdown', pointAt);
  plot.addEventListener('pointerleave', function (event) {
    // 손가락은 떼는 순간 leave가 일어나서, 마우스일 때만 숨김 (누른 막대의 값이 계속 보이게)
    if (event.pointerType === 'mouse' && document.activeElement !== plot) hideChartTip(figure);
  });
  plot.addEventListener('focus', function () {
    if (figure.chartDismissed) return;   // Esc로 닫은 말풍선은 화살표 키를 누를 때까지 다시 열지 않음
    const active = figure.chartActive;
    announce(showChartTip(figure, active === null || active === undefined ? figure.chartPoints.length - 1 : active));
  });
  plot.addEventListener('blur', function () {
    hideChartTip(figure);
  });
  plot.addEventListener('keydown', function (event) {
    const last = figure.chartPoints.length - 1;
    const now = figure.chartActive === null || figure.chartActive === undefined ? last : figure.chartActive;
    let next;
    if (event.key === 'ArrowLeft') next = now - 1;
    else if (event.key === 'ArrowRight') next = now + 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') {
      event.preventDefault();
      figure.chartDismissed = true;
      hideChartTip(figure);          // 말풍선만 닫음 (포커스는 그대로, 화면 낭독기 알림 글자도 그대로)
      return;
    }
    else return;
    event.preventDefault();            // 화살표로 페이지가 스크롤되지 않게
    figure.chartDismissed = false;
    announce(showChartTip(figure, next));
  });

  // 표로 보기: 그래프와 같은 값을 표로 (마우스 없이도, 화면 낭독기로도 모든 값을 읽을 수 있게)
  toggle.addEventListener('click', function () {
    const open = tableBox.hidden;
    tableBox.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? '표 닫기' : '표로 보기';
  });
}

function fillChartTable(figure) {
  const table = figure.querySelector('.chart-table');
  table.replaceChildren();
  el(table, 'caption', '', figure.chartTitle);
  const head = el(el(table, 'thead'), 'tr');
  ['날짜', '조회수'].forEach(function (text) {
    el(head, 'th', '', text).setAttribute('scope', 'col');
  });
  const body = el(table, 'tbody');
  figure.chartPoints.forEach(function (point) {
    const row = el(body, 'tr');
    el(row, 'th', '', point.long).setAttribute('scope', 'row');
    el(row, 'td', '', formatNumber(point.value) + '회');
  });
}


// ===== 5. 홈 =====
const homeChart = document.getElementById('homeChart');
const cardList = document.getElementById('cardList');

function renderHome() {
  if (cards.length === 0) return;                         // 명함이 없으면 안내만 보임 (data-empty)
  renderHomeStats();
  renderTodo();
  renderCardList();
}

// 홈의 통계 숫자와 그래프
function renderHomeStats() {
  if (cards.length === 0) return;
  const now = periodStats(cards, 7, 0).total;             // 최근 7일
  const before = periodStats(cards, 7, 7).total;          // 그 전 7일
  renderKpis(document.getElementById('homeKpis'), now, before, '그 전 7일', true); // 통계 화면과 같은 말 ('그 전 7일보다 …')
  setChart(homeChart, dailyPoints(periodStats(cards, 14, 0).daily), '최근 14일 조회수');
  renderShareCard(API.isServer() && now.views === 0);    // 실제 기록이 아직 없으면 '명함을 나눠 보세요'
}

// '명함을 나눠 보세요' 상자: 가장 최근 명함의 QR과 주소 복사 (서버 모드에서 최근 7일 조회가 0번일 때)
function renderShareCard(show) {
  const box = document.getElementById('homeZero');
  const card = cards[0];
  const url = card ? cardUrl(card) : '';
  box.hidden = !show || !url;
  if (box.hidden) return;
  const canvas = document.getElementById('homeZeroQr');
  canvas.hidden = !drawQr(canvas, qrUrl(card));
  canvas.setAttribute('aria-label', cardLabel(card) + ' 명함 페이지로 가는 QR 코드');
}

document.getElementById('homeZeroCopy').addEventListener('click', function () {
  const card = cards[0];
  if (card) copyText(cardUrl(card), document.getElementById('homeZeroStatus'), null, josa('‘' + cardLabel(card) + '’ 명함 주소', '을', '를') + ' 복사했어요.');
});

// 서버에서 새 통계를 받았을 때: 숫자가 보이는 곳만 다시 그림 (명함 목록의 버튼은 그대로 두어 포커스를 잃지 않게)
function renderStatsViews() {
  renderHomeStats();
  cards.forEach(function (card) {
    const views = cardList.querySelector('[data-views="' + card.id + '"]');
    if (views) views.lastChild.textContent = '조회 ' + formatNumber(periodStats([card], 30, 0).total.views) + '회';
  });
  renderStatsPage();
}

// 나의 명함 목록
function renderCardList() {
  document.getElementById('cardCount').textContent = cards.length + '장';
  cardList.replaceChildren();

  cards.forEach(function (card) {
    const on = card.searchable !== false;
    const item = el(cardList, 'li', 'card-tile');

    const thumb = el(item, 'div', 'card-thumb');
    thumb.setAttribute('aria-hidden', 'true');            // 모양 미리보기라 화면 낭독기에서는 숨김 (정보는 아래 글자로)
    renderCard(el(thumb, 'article'), publicData(card), {});

    const body = el(item, 'div', 'card-body');
    el(body, 'h3', 'card-name', card.name);
    el(body, 'p', 'card-role', roleText(card) || '직함·회사 없음');
    const meta = el(body, 'ul', 'card-meta');
    const views = el(meta, 'li');
    views.dataset.views = card.id;                        // 새 통계를 받으면 이 숫자만 바꿈 (renderStatsViews)
    icon(views, 'fa-solid fa-eye');
    el(views, 'span', '', '조회 ' + formatNumber(periodStats([card], 30, 0).total.views) + '회');
    const search = el(meta, 'li');
    el(search, 'span', on ? 'dot' : 'dot is-off').setAttribute('aria-hidden', 'true');
    search.append(on ? '검색 노출 켜짐' : '검색 노출 꺼짐');
    el(meta, 'li', '', (TEMPLATE_NAMES[card.template] || '기본') + ' 템플릿');
    el(meta, 'li', '', '수정 ' + card.updatedAt);

    const actions = el(item, 'div', 'card-actions');
    const url = cardUrl(card);
    if (url) {
      const open = el(actions, 'a', 'btn btn-ghost btn-sm'); // 수정·QR과 같은 보조 버튼 (화면의 파란 버튼은 하나만)
      open.href = url;
      open.target = '_blank';
      open.rel = 'noopener';
      open.setAttribute('aria-label', card.name + ' 명함 열기 (새 창)');
      icon(open, 'fa-solid fa-arrow-up-right-from-square');
      open.append('열기');
    } else {
      el(actions, 'span', 'btn btn-sm btn-pending', '주소 만드는 중'); // 서버가 주소를 아직 안 정해 줌 (처음 저장 중)
    }

    icon(addButton(actions, '', card.name + ' 명함 수정', function () {
      openEditor(card.id);                              // 만들던 명함이 있으면 먼저 물어봄
    }), 'fa-solid fa-pen').after('수정');

    icon(addButton(actions, '', card.name + ' 명함 QR 공유', function () {
      selectedId = card.id;
      refreshAll();
      goPage('qr');
    }), 'fa-solid fa-qrcode').after('QR');

    const remove = addButton(actions, '', card.name + ' 명함 지우기', function () {
      deleteCard(card);
    });
    remove.classList.add('btn-icon');
    remove.title = '지우기';                              // 마우스를 올리면 보이는 이름
    icon(remove, 'fa-solid fa-trash-can');
  });
  // (새 명함 만들기는 화면 위쪽 버튼 하나로: 같은 버튼이 두 번 보이지 않게)
}

// 할 일: 명함마다 검색 점검에서 아직 안 된 항목을 모아 보여 줌
function renderTodo() {
  const list = document.getElementById('homeTodo');
  list.replaceChildren();
  const todos = [];
  cards.forEach(function (card) {
    seoChecks(card).forEach(function (check) {
      if (check.state === 'todo') todos.push({ card: card, check: check }); // 일부러 끈 설정은 할 일로 조르지 않음
    });
  });

  if (todos.length === 0) {
    const item = el(list, 'li', 'todo-item');
    icon(el(item, 'span', 'todo-icon'), 'fa-solid fa-check');
    const text = el(item, 'div', 'todo-text');
    el(text, 'p', '', '할 일을 모두 마쳤어요');
    el(text, 'span', '', '모든 명함이 검색과 AI에 잘 보일 준비가 됐어요.');
    return;
  }

  todos.slice(0, 4).forEach(function (todo) {
    const item = el(list, 'li', 'todo-item');
    icon(el(item, 'span', 'todo-icon'), todo.check.icon);
    const text = el(item, 'div', 'todo-text');
    el(text, 'p', '', todo.check.todo);
    el(text, 'span', '', cardLabel(todo.card) + ' 명함');
    const go = el(item, 'button', 'todo-go', todo.check.fixLabel);
    go.type = 'button';
    go.setAttribute('aria-label', cardLabel(todo.card) + ' 명함: ' + todo.check.fixLabel);
    go.addEventListener('click', function () {
      runFix(todo.card, todo.check.fix);
    });
  });
  if (todos.length > 4) {
    el(list, 'li', 'todo-more', '그 밖에 ' + (todos.length - 4) + '개가 더 있어요. 검색·AI 노출 메뉴에서 확인해 보세요.');
  }
}


// ===== 6. 명함 제작 =====
// 비어 있는 칸 대신 미리보기에 보여 줄 예시 정보 (사이트 전체에서 같은 예시 인물: 김하늘)
const SAMPLE = {
  name: '김하늘',
  title: '브랜드 디자이너',
  company: '하늘스튜디오',
  intro: '서울 기반 브랜드 디자이너, 경력 7년',
  phone: '010-0000-0000',
  email: 'name@example.com',
  sns: [
    { type: 'x', url: 'https://x.com/' },
    { type: 'instagram', url: 'https://www.instagram.com/' },
    { type: 'threads', url: 'https://www.threads.com/' }
  ]
};

// 지금 만들고 있는 명함 정보 (입력칸과 미리보기가 모두 이 값을 기준으로 움직임)
const draft = {
  template: 'basic',
  photo: '',        // 프로필 사진 파일 id (없으면 '' → 명함에는 이름 첫 글자)
  name: '',
  title: '',
  company: '',
  intro: '',
  phone: '',
  email: '',
  sns: [],          // 알아본 SNS 주소들 예: [{ type: 'instagram', url: 'https://www.instagram.com/hong' }]
  showPhone: true,  // 휴대폰 번호 공개
  searchable: true  // 검색 노출
};
let editingId = null;   // 고치고 있는 명함의 id (새 명함이면 null)
let newCardId = newId(); // 새 명함으로 발행할 때 쓸 id (서버 모드에서 발행에 실패해 다시 눌러도 같은 id라서 명함이 두 장 생기지 않음)
let step = '1';         // 지금 단계: '1', '2', '3', 'done'(발행 완료)
let triedNext = false;  // 2단계에서 '다음'을 한 번이라도 눌렀는지 (그 뒤로는 고치는 대로 오류 문구를 갱신)
const DRAFT_KEY = 'onlineCardDraft'; // sessionStorage: 만들던 명함 (새로고침·로그인 만료 뒤에 이어서 쓰게)
const STASH_MAX_AGE = 2 * 60 * 60 * 1000; // 이 탭에 보관한 내용은 2시간까지만 되살림 (같이 쓰는 컴퓨터에 오래 남지 않게)
let draftBase = '';     // 편집을 시작할 때의 draft (JSON). 지금 draft가 이것과 다르면 '고치는 중'
let draftTimer = null;  // 만들던 명함을 조금 뒤에 보관하는 타이머

const editor = document.querySelector('.editor');
const stepItems = document.querySelectorAll('.make-steps li');
const panels = editor.querySelectorAll('.step-panel');   // 명함 제작 화면의 단계 패널만
const cardPreview = document.getElementById('cardPreview');
const templateInputs = document.querySelectorAll('input[name="template"]');
const infoForm = document.querySelector('.info-form');
const inputs = {                      // 정보 입력칸 (draft의 이름과 짝)
  name: document.getElementById('fName'),
  title: document.getElementById('fTitle'),
  company: document.getElementById('fCompany'),
  intro: document.getElementById('fIntro'),
  phone: document.getElementById('fPhone'),
  email: document.getElementById('fEmail')
};
const snsInputs = document.querySelectorAll('.sns-url');
const showPhoneBox = document.getElementById('fShowPhone');
const searchableBox = document.getElementById('fSearchable');
const makeMode = document.getElementById('makeMode');
const makeLimit = document.getElementById('makeLimit');
const templateNext = document.getElementById('templateNext');
const publishBtn = document.getElementById('publishBtn');
const publishError = document.getElementById('publishError');
const photoInput = document.getElementById('fPhoto');           // 프로필 사진 (숨겨 둔 파일 고르기 칸)
const photoPick = document.getElementById('fPhotoPick');
const photoRemove = document.getElementById('fPhotoRemove');
const photoPreview = document.getElementById('fPhotoPreview');
const photoError = document.getElementById('fPhotoError');


// ----- 만들던 명함 지키기 -----
// 발행하지 않은 채 페이지를 떠나거나(새로고침·창 닫기), 다른 명함을 고치러 가면 입력한 내용이 사라지므로
// 1) 떠나기 전에 브라우저가 한 번 묻게 하고 (beforeunload)  2) 이 탭(sessionStorage)에 잠깐 보관했다가 다시 열면 불러옴
function draftJson() {                // 비교·보관용: draft의 고칠 수 있는 항목만 JSON으로
  const values = {};
  EDITABLE_KEYS.forEach(function (key) {
    values[key] = draft[key];
  });
  return JSON.stringify(values);
}

// 고치던 입력(draft)을 서버의 최신 명함(latest) 위에 다시 얹음 → { there: 다른 기기에서만 바뀐 항목, both: 양쪽에서 다르게 고친 항목 }
//   내가 안 고친 항목(고치기 시작할 때의 값 draftBase와 같음) → 최신 값으로 바꿈
//   내가 고친 항목 → 내 값 그대로 (다른 기기에서도 다르게 고쳤으면 both로 알려 줌)
// 그 뒤로는 최신 명함이 '처음 상태'가 되어서, 다시 발행하면 내가 고친 항목만 반영됨 (applyDraft)
function rebaseDraft(latest) {
  const base = JSON.parse(draftBase || draftJson());
  const mine = JSON.parse(draftJson());
  loadCardIntoDraft(latest);                     // 최신 명함을 편집기와 같은 방식(입력칸을 거친 모양)으로 읽어서 비교
  fillEditor();
  const theirs = JSON.parse(draftJson());
  const result = { there: [], both: [] };
  EDITABLE_KEYS.forEach(function (key) {
    const mineChanged = !sameValue(mine[key], base[key]);
    const theirsChanged = !sameValue(theirs[key], base[key]);
    if (mineChanged) {
      draft[key] = mine[key];                    // 내가 고친 값은 남김
      if (theirsChanged && !sameValue(mine[key], theirs[key])) result.both.push(key);
    } else if (theirsChanged) {
      result.there.push(key);                    // 내가 안 건드린 항목은 최신 값 (이미 draft에 들어 있음)
    }
  });
  draftBase = JSON.stringify(theirs);
  fillEditor();
  updatePreview();
  saveDraftNow();
  return result;
}

// 발행하지 않은 입력이 있는지 (새 명함: 글자를 하나라도 넣었는지 / 고치는 명함: 처음 불러온 내용과 다른지)
function editorDirty() {
  if (step === 'done') return false;
  if (!findCard(editingId)) {
    const typed = ['name', 'title', 'company', 'intro', 'phone', 'email'].some(function (key) {
      return String(draft[key] || '').trim() !== '';
    });
    return typed || draft.sns.length > 0 || draft.photo !== ''; // 템플릿만 고른 것은 잃어도 괜찮아서 세지 않음
  }
  return draftJson() !== draftBase;
}

// 지금 draft를 '처음 상태'로 기억하고 보관해 둔 것을 지움 (새 명함 시작, 명함 불러오기, 발행한 뒤)
function markDraftClean() {
  draftBase = draftJson();
  clearTimeout(draftTimer);
  removeSession(DRAFT_KEY);
}

// 만들던 명함을 이 탭에 보관 (칠 때마다가 아니라 멈추고 0.4초 뒤에 한 번)
function saveDraftSoon() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraftNow, 400);
}

function saveDraftNow() {
  clearTimeout(draftTimer);
  if (leaving || stashCleared) return; // 로그아웃·탈퇴로 떠나는 중이거나 '이 탭에 남은 변경 지우기'를 눌렀으면 보관하지 않음
  if (!editorDirty()) {
    removeSession(DRAFT_KEY);
    return;
  }
  writeSession(DRAFT_KEY, {
    userId: sessionUserId || 'local',  // 다른 사람으로 로그인하면 불러오지 않게
    at: Date.now(),
    editingId: editingId,
    newCardId: newCardId,
    step: step,
    base: findCard(editingId) ? JSON.parse(draftBase) : null, // 고치기 시작할 때의 값 (다시 열었을 때 그사이 서버에서 바뀐 항목을 알아보려고)
    draft: JSON.parse(draftJson())
  });
}

// 보관해 둔 명함을 편집기에 다시 채움 (처음 열 때)
// 불러왔으면 { there, both } (그사이 다른 기기에서 바뀐 항목 · 양쪽에서 고친 항목), 못 불러왔으면 null
function restoreDraft(saved) {
  if (!saved || !saved.draft || saved.userId !== (sessionUserId || 'local')) return null;
  if (Date.now() - Number(saved.at || 0) > STASH_MAX_AGE) return null; // 오래된 것은 버림
  const card = saved.editingId ? findCard(saved.editingId) : null;
  editingId = card ? card.id : null;         // 고치던 명함이 그사이 지워졌으면 새 명함으로
  if (!card) newCardId = /^[a-z0-9]{4,40}$/.test(String(saved.newCardId)) ? saved.newCardId : newId();
  if (card) {
    loadCardIntoDraft(card);                 // 원래 명함으로 '처음 상태'를 만든 뒤
    fillEditor();
    draftBase = saved.base ? JSON.stringify(saved.base) : draftJson(); // 고치기 시작할 때의 값 (보관해 둔 것이 있으면 그것)
  }
  EDITABLE_KEYS.forEach(function (key) {      // 보관해 둔 입력을 덮어씀
    if (saved.draft[key] === undefined) return;
    if (key === 'sns') draft.sns = Array.isArray(saved.draft.sns) ? saved.draft.sns : [];
    else if (key === 'photo') draft.photo = photoFileId(saved.draft.photo); // 이상한 값이면 사진 없음
    else draft[key] = saved.draft[key];
  });
  fillEditor();
  const merged = card && saved.base ? rebaseDraft(card) : { there: [], both: [] }; // 그사이 서버에서 바뀐 항목은 최신 값으로
  goStep(['1', '2', '3'].includes(saved.step) ? saved.step : '2', false);
  saveDraftNow();
  return merged;
}

// 만들던 명함이 있으면 버려도 되는지 먼저 물어본 뒤 next를 실행 (잃을 것이 없으면 묻지 않고 바로)
function leaveDraftThen(next) {
  if (!editorDirty()) {
    next();
    return;
  }
  askConfirm('만들던 명함이 있어요', '발행하지 않은 입력 내용이 사라져요. 계속할까요?', '계속하기').then(function (ok) {
    if (ok) next();
  });
}

// 명함 고치기 버튼들: 같은 명함을 이미 고치는 중이면 그대로 이어서, 다른 명함을 만들던 중이면 먼저 물어봄
function openEditor(id, focusId) {
  if (editingId === id && step !== 'done') {
    if (focusId && step !== '2') goStep('2', false);   // 고칠 칸이 2단계에 있음
    goPage('make', focusId ? document.getElementById(focusId) : null);
    return;
  }
  leaveDraftThen(function () {
    startEditCard(id, focusId);
  });
}


// ----- 미리보기 -----
// 만들던 정보를 저장된 명함 모양으로 (3단계·발행 후 미리보기에 씀)
function draftAsCard() {
  const base = findCard(editingId);
  const card = normalizeCard(Object.assign({}, base || {}));
  EDITABLE_KEYS.forEach(function (key) {
    card[key] = draft[key];
  });
  card.updatedAt = step === 'done' && base ? base.updatedAt : today();
  return card;
}

// 1·2단계: 비어 있는 칸을 예시로 채워 보여 줌 / 3단계·발행 후: 받는 사람이 볼 모습 그대로
function updatePreview() {
  if (step === '1' || step === '2') {
    renderCard(cardPreview, draft, { sample: SAMPLE });
  } else {
    renderCard(cardPreview, publicData(draftAsCard()));
  }
}


// ----- 단계 이동 -----
function goStep(next, moveFocus) {
  step = next;
  editor.dataset.step = next; // CSS가 2단계에서 예시 글자를 흐리게 할 때 씀
  publishError.textContent = ''; // 단계를 옮기면 지난 발행 실패 안내는 지움
  updateMakeMode();           // 발행 완료 화면에서는 '고치고 있어요' 줄을 숨김
  if (next !== 'done') saveDraftSoon(); // 몇 단계였는지도 보관

  panels.forEach(function (panel) {
    panel.hidden = panel.dataset.panel !== next; // 이번 단계 패널만 보이기
  });
  placePreview();

  const now = next === 'done' ? 4 : Number(next); // 발행 후에는 세 단계 모두 끝남
  stepItems.forEach(function (item) {
    const n = Number(item.dataset.step);
    item.classList.toggle('current', n === now);  // 지금 단계
    item.classList.toggle('done', n < now);       // 끝난 단계
    if (n === now) {
      item.setAttribute('aria-current', 'step');  // 화면 낭독기에 '현재 단계'라고 알림
    } else {
      item.removeAttribute('aria-current');
    }
  });

  updatePreview();

  // 버튼을 눌러 넘어왔으면 새 패널의 제목으로 포커스를 옮김 (키보드·화면 낭독기 사용자가 바뀐 내용을 바로 알 수 있게)
  if (moveFocus) {
    editor.querySelector('.step-panel[data-panel="' + next + '"] .panel-title').focus();
  }
}

// 좁은 화면(미리보기가 아래로 내려가는 너비)의 3단계: 미리보기를 '발행 전에 확인해 주세요' 바로 아래로 옮김
// → 미리보기를 먼저 보고 그 아래에서 공개 설정을 고른 뒤 발행 (넓은 화면에서는 늘 오른쪽에 있음)
const previewBox = editor.querySelector('.editor-preview');
const narrowScreen = window.matchMedia('(max-width: 1100px)');
const confirmHead = editor.querySelector('.step-panel[data-panel="3"] .panel-head');

function placePreview() {
  if (narrowScreen.matches && step === '3') {
    if (previewBox.previousElementSibling !== confirmHead) confirmHead.after(previewBox);
  } else if (previewBox.parentElement !== editor) {
    editor.append(previewBox);                   // 원래 자리 (.box 다음)
  }
}
narrowScreen.addEventListener('change', placePreview);

// 이전·다음·수정하기 버튼: data-go에 적힌 단계로 이동
document.querySelectorAll('[data-go]').forEach(function (button) {
  button.addEventListener('click', function () {
    goStep(button.dataset.go, true);
  });
});

// 새 명함 만들기 (go가 true면 명함 제작 화면으로 이동)
function startNewCard(go) {
  const oldPhoto = draft.photo;
  editingId = null;
  newCardId = newId();                 // 새 명함의 id도 새로
  Object.assign(draft, {
    template: 'basic', photo: '', name: '', title: '', company: '', intro: '', phone: '', email: '',
    sns: [], showPhone: true, searchable: true
  });
  dropUnusedPhoto(oldPhoto);           // 만들다 버린 명함의 사진 (데모 모드, 어느 명함에도 안 쓰면 지움)
  fillEditor();
  goStep('1', false);
  markDraftClean();
  if (go) goPage('make', document.getElementById('templateTitle'));
}

// 명함의 고칠 수 있는 항목을 draft에 복사 (고치다 말아도 저장된 명함이 바뀌지 않게 SNS는 새 객체로)
function loadCardIntoDraft(card) {
  EDITABLE_KEYS.forEach(function (key) {
    draft[key] = key === 'sns' ? card.sns.map(function (item) {
      return Object.assign({}, item);
    }) : card[key];
  });
}

// 저장된 명함 고치기: 정보를 입력칸에 채우고 2단계(정보 입력)부터 (focusId: 바로 고칠 입력칸)
function startEditCard(id, focusId) {
  const card = findCard(id);
  if (!card) return;
  const oldPhoto = draft.photo;
  editingId = id;
  loadCardIntoDraft(card);
  dropUnusedPhoto(oldPhoto);           // 고치다 버린 사진 (데모 모드, 어느 명함에도 안 쓰면 지움)
  fillEditor();
  goStep('2', false);
  markDraftClean();
  goPage('make', focusId ? document.getElementById(focusId) : infoForm.querySelector('.panel-title'));
}

// draft 값을 입력칸에 채움 (오류 표시는 지움)
function fillEditor() {
  templateInputs.forEach(function (input) {
    input.checked = input.value === draft.template;
  });
  Object.keys(inputs).forEach(function (key) {
    inputs[key].value = draft[key] || '';
  });
  inputs.phone.value = formatPhone(inputs.phone.value); // 예전에 하이픈 없이 저장한 번호도 맞춰서 보여 줌
  snsInputs.forEach(function (input, index) {
    input.value = draft.sns[index] ? draft.sns[index].url : '';
  });
  showPhoneBox.checked = draft.showPhone !== false;
  searchableBox.checked = draft.searchable !== false;
  triedNext = false;
  photoError.textContent = '';
  renderPhotoField();                           // 프로필 사진 칸
  readForm();                                   // SNS 칸 로고 표시를 맞춤
  setError(inputs.name, '');
  setError(inputs.phone, '');
  setError(inputs.email, '');
  updateMakeMode();
}

// 명함 제작 화면 위쪽 안내와 버튼 글자를 지금 상태에 맞춤
//   고치는 명함: '‘김하늘 · 브랜드 디자이너’ 명함을 고치고 있어요' (발행 완료 화면에서는 숨김), 버튼은 '변경 사항 반영하기'
//   새 명함: 안내 없음(제목이 이미 말해 줌), 버튼은 '발행하기'. 서버 모드에서 장수 제한에 닿았으면 시작하지 못하게 안내
function updateMakeMode() {
  const card = findCard(editingId);
  makeMode.hidden = !card || step === 'done';
  makeMode.replaceChildren();
  if (card) {
    icon(makeMode, 'fa-solid fa-pen');
    makeMode.append(josa('‘' + cardLabel(card) + '’ 명함', '을', '를') + ' 고치고 있어요. ' +
      (API.isServer() ? '변경 사항을 반영해도 주소와 QR은 그대로예요.' : '변경 사항을 반영하면 주소와 QR이 바뀌어요.'));
  }
  const blocked = !card && step !== 'done' && atCardLimit();
  makeLimit.hidden = !blocked;
  templateNext.disabled = blocked;
  if (!publishBtn.hasAttribute('aria-busy')) publishBtn.textContent = card ? '변경 사항 반영하기' : '발행하기';
}


// ----- 1단계: 템플릿 고르기 -----
templateInputs.forEach(function (input) {
  // 템플릿을 고르면(클릭, 키보드 화살표) 미리보기에 바로 적용
  input.addEventListener('change', function () {
    draft.template = input.value;
    updatePreview();
    saveDraftSoon();
  });
});


// ----- 2단계: 프로필 사진 -----
// 사진을 고르면 가운데를 정사각형으로 잘라 줄인 JPEG를 만들어 바로 보관함에 넣고(서버 모드: 서버에 올림, 데모 모드: 이 브라우저),
// 그 파일 id를 만들던 명함(draft.photo)에 넣는다. 명함에 들어가는 것은 발행(반영)할 때다.
const PHOTO_SIZE = 400;  // 400×400으로 줄여 보관 (명함 동그라미는 가장 커도 104px이라 선명한 화면에서도 충분)
let photoBusy = false;   // 사진을 줄이거나 올리는 중인지

// 프로필 사진 칸을 draft.photo에 맞춤 (동그란 미리보기와 버튼)
function renderPhotoField() {
  photoPreview.replaceChildren();
  icon(photoPreview, 'fa-solid fa-user');                // 사진이 없을 때(또는 불러오는 동안) 보이는 사람 아이콘
  if (draft.photo) showPhoto(photoPreview, draft.photo, ''); // template_script.js. 이 동그라미는 장식 (옆 명함 미리보기가 같은 사진을 보여 줌)
  if (!photoPick.hasAttribute('aria-busy')) photoPick.textContent = draft.photo ? '사진 바꾸기' : '사진 고르기';
  photoRemove.hidden = !draft.photo;
  photoRemove.disabled = photoBusy;
}

// 사진을 가운데 정사각형으로 잘라 PHOTO_SIZE 크기의 JPEG로 → Promise<Blob>
// 캔버스에 다시 그려서 만들기 때문에, 휴대폰 사진에 들어 있는 위치 정보(EXIF) 같은 숨은 정보는 함께 저장되지 않는다
function makePhotoBlob(file) {
  return new Promise(function (resolve, reject) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    function fail() {
      URL.revokeObjectURL(url);
      const error = new Error('photo');
      error.photoMessage = '이 사진은 열 수 없어요. JPG·PNG·WEBP 사진을 골라 주세요.';
      reject(error);
    }
    img.onload = function () {
      const width = img.naturalWidth;                    // 휴대폰 사진의 회전 정보는 브라우저가 이미 반영한 크기
      const height = img.naturalHeight;
      const side = Math.min(width, height);              // 짧은 변 길이의 정사각형
      if (!side) {
        fail();
        return;
      }
      const size = Math.min(PHOTO_SIZE, side);           // 작은 사진은 억지로 키우지 않음
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      context.fillStyle = '#FFFFFF';                     // 투명한 부분은 흰색으로 (JPEG는 투명을 담지 못함)
      context.fillRect(0, 0, size, size);
      context.drawImage(img, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size); // 가운데를 잘라 줄여 그림
      URL.revokeObjectURL(url);
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else fail();
      }, 'image/jpeg', 0.86);
    };
    img.onerror = fail;
    img.src = url;
  });
}

// 고른 사진: 검사 → 줄이기 → 보관함에 넣기 → 만들던 명함에 넣기
function usePhoto(file) {
  const type = FILE_TYPES[fileExt(file.name)];
  const isImage = /^image\/(jpeg|png|webp|gif)$/.test(file.type) || Boolean(type && type.preview === 'image');
  if (!isImage) {
    photoError.textContent = 'JPG·PNG·WEBP 사진만 넣을 수 있어요.';   // role="alert"라서 바로 읽어 줌
    return;
  }
  if (file.size > MAX_FILE_SIZE) {
    photoError.textContent = '20MB보다 큰 사진은 넣을 수 없어요.';
    return;
  }
  photoError.textContent = '';
  const target = editingId || newCardId;                 // 올리는 사이에 다른 명함을 열면 넣지 않으려고 기억
  const id = newId();
  photoBusy = true;
  photoRemove.disabled = true;
  const done = setBusy(photoPick, API.isServer() ? '올리는 중…' : '넣는 중…');
  makePhotoBlob(file).then(function (blob) {
    return saveFile(id, blob, 'profile.jpg');            // template_script.js (서버 모드는 서버에 올림. 확장자로 형식을 정함)
  }).then(function (kept) {
    photoBusy = false;
    done();
    if ((editingId || newCardId) !== target || step === 'done') { // 그사이 다른 명함을 열었거나 발행을 마쳤으면 넣지 않음
      dropUnusedPhoto(id);
      renderPhotoField();
      return;
    }
    const oldPhoto = draft.photo;
    draft.photo = id;
    dropUnusedPhoto(oldPhoto);                           // 바꾸기 전 사진 (데모 모드, 어느 명함에도 안 쓰면 지움)
    renderPhotoField();
    updatePreview();
    saveDraftSoon();
    if (kept === false) photoError.textContent = '이 브라우저에 보관하지 못해서 새로고침하면 사진이 사라져요.';
  }).catch(function (error) {
    photoBusy = false;
    done();
    renderPhotoField();
    photoError.textContent = error && error.photoMessage ? error.photoMessage : '사진을 넣지 못했어요. ' + errorText(error);
  });
}

photoPick.addEventListener('click', function () {
  photoInput.click();                                    // 숨겨 둔 파일 고르기 창을 엶
});

photoInput.addEventListener('change', function () {
  const file = photoInput.files[0];
  photoInput.value = '';                                 // 같은 사진을 다시 골라도 change가 일어나게
  if (file) usePhoto(file);
});

// 사진 빼기: 명함에는 다시 이름 첫 글자가 보임 (발행·반영해야 명함에 들어감)
photoRemove.addEventListener('click', function () {
  const oldPhoto = draft.photo;
  draft.photo = '';
  photoError.textContent = '';
  dropUnusedPhoto(oldPhoto);
  renderPhotoField();
  updatePreview();
  saveDraftSoon();
  photoPick.focus();                                     // 누른 버튼이 사라졌으니 고르기 버튼으로
});


// ----- 2단계: 정보 입력 -----
// 입력칸의 값을 draft에 옮겨 담음
function readForm() {
  Object.keys(inputs).forEach(function (key) {
    draft[key] = inputs[key].value.trim();
  });

  draft.sns = [];
  snsInputs.forEach(function (input, index) {
    const value = input.value.trim();
    const found = detectSns(value); // 어떤 SNS 주소인지 알아봄 (template_script.js)
    const duplicate = found !== null && draft.sns.some(function (item) {
      return item.type === found.type;
    });
    if (found && !duplicate) {
      draft.sns.push(found);
    }
    showSnsStatus(input, index, value, found, duplicate);
  });
}

// SNS 칸: 알아본 서비스의 로고와 이름을 보여 주거나, 넣을 수 없는 주소라고 알려 줌
function showSnsStatus(input, index, value, found, duplicate) {
  const badge = input.parentElement.querySelector('.sns-badge');       // 입력칸 왼쪽 로고 자리
  const status = document.getElementById('sns' + (index + 1) + 'Status'); // 입력칸 아래 문구
  let message = '';
  let error = false;

  badge.replaceChildren();
  if (found) {
    const info = SNS_LIST.find(function (sns) {
      return sns.type === found.type;
    });
    const logo = document.createElement('img');
    logo.src = info.logo;
    logo.alt = ''; // 서비스 이름은 아래 문구가 알려 주므로 장식으로 처리
    badge.appendChild(logo);
    if (duplicate) {
      message = info.label + ' 주소는 하나만 넣을 수 있어요.';
      error = true;
    } else {
      message = info.label + ' 주소예요.';
    }
  } else {
    const linkIcon = document.createElement('i');
    linkIcon.className = 'fa-solid fa-link';
    badge.appendChild(linkIcon);
    if (value !== '') {
      message = 'X, 인스타그램, 스레드 주소만 넣을 수 있어요.';
      error = true;
    }
  }

  status.textContent = message;
  status.className = 'sns-status' + (error ? ' is-error' : found ? ' is-ok' : '');
  if (error) {
    input.setAttribute('aria-invalid', 'true');
  } else {
    input.removeAttribute('aria-invalid');
  }
}

// 입력칸 아래에 오류 문구를 보여 주거나 지움 (문구 자리의 id는 '입력칸 id + Error')
// '예: 010-1234-5678' 같은 예시는 줄 중간에서 끊기지 않게 한 덩어리(.nowrap)로 넣음
function setError(input, message) {
  const box = document.getElementById(input.id + 'Error');
  const at = message.indexOf('예: ');
  box.replaceChildren();
  if (at > 0) {
    box.append(message.slice(0, at));
    el(box, 'span', 'nowrap', message.slice(at));
  } else {
    box.textContent = message;
  }
  if (message) {
    input.setAttribute('aria-invalid', 'true');
  } else {
    input.removeAttribute('aria-invalid');
  }
}

// 휴대폰 번호 오류 문구 (문제가 없으면 '')
function phoneError(value) {
  if (value === '' || isPhone(value)) return '';
  if (/[^0-9+\-\s]/.test(value)) return '숫자만 넣어 주세요. 예: 010-1234-5678';  // +로 시작하는 해외 번호에 글자가 섞인 경우
  return value.replace(/\D/g, '').length < 9
    ? '번호를 끝까지 입력해 주세요. 예: 010-1234-5678'
    : '번호가 너무 길어요. 예: 010-1234-5678';
}

// 입력값 검사: 문제가 있으면 오류 문구를 보여 주고 false
function checkForm(moveFocus) {
  setError(inputs.name, draft.name === '' ? '이름을 입력해 주세요.' : '');
  setError(inputs.phone, phoneError(draft.phone));
  setError(inputs.email, draft.email !== '' && !isEmail(draft.email) ? '이메일 형식이 올바르지 않아요. 예: name@example.com' : '');

  const wrong = infoForm.querySelector('[aria-invalid="true"]'); // 첫 번째로 잘못된 칸 (SNS 칸 포함)
  if (wrong && moveFocus) {
    focusField(wrong);                                           // 그 칸을 화면 가운데로 옮겨 바로 고칠 수 있게
  }
  return wrong === null;
}

// 휴대폰 번호: 숫자만 쳐도 하이픈(-)이 자동으로 들어감
// (이 칸의 input이 아래 폼 전체의 input보다 먼저 실행돼서, draft에는 하이픈을 넣은 값이 담김)
inputs.phone.addEventListener('input', function (event) {
  if (event.isComposing) return;                         // 한글을 조합하는 중에는 건드리지 않음 (조합이 끝나면 아래에서 다시 실행)
  const input = inputs.phone;
  const formatted = formatPhone(input.value);
  if (formatted === input.value) return;
  // 커서 앞에 숫자가 몇 개 있었는지 세어 두었다가, 바뀐 글자에서도 그 숫자 바로 뒤에 커서를 둠
  // (번호 가운데를 고쳐도 커서가 맨 끝으로 튀지 않게)
  const digitsBefore = input.value.slice(0, input.selectionStart).replace(/\D/g, '').length;
  input.value = formatted;
  let caret = 0;
  for (let seen = 0; caret < formatted.length && seen < digitsBefore; caret++) {
    if (/\d/.test(formatted[caret])) seen++;             // 숫자를 지나칠 때마다 하나씩 셈
  }
  input.setSelectionRange(caret, caret);
});
inputs.phone.addEventListener('compositionend', function () {
  inputs.phone.dispatchEvent(new Event('input', { bubbles: true })); // 조합이 끝난 글자도 정리하고 draft에 담기게
});

// 입력할 때마다: draft 갱신 → (오류를 본 뒤라면 오류 문구 갱신) → 미리보기 갱신
infoForm.addEventListener('input', function () {
  readForm();
  if (triedNext) {
    checkForm(false);
  }
  updatePreview();
  saveDraftSoon();
});

// '다음'(제출): 검사를 통과하면 3단계로
infoForm.addEventListener('submit', function (event) {
  event.preventDefault(); // 페이지가 새로고침되지 않게
  triedNext = true;
  readForm();
  if (checkForm(true)) {
    goStep('3', true);
  }
});


// ----- 3단계: 공개 설정 -----
showPhoneBox.addEventListener('change', function () {
  draft.showPhone = showPhoneBox.checked;
  updatePreview();
  saveDraftSoon();
});

searchableBox.addEventListener('change', function () {
  draft.searchable = searchableBox.checked;
  updatePreview();
  saveDraftSoon();
});


// ----- 발행 -----
// 발행 결과 보여 주기: 명함 주소와 QR 코드
//   서버 모드: 바뀌지 않는 주소(/c/주소), QR에는 ?src=qr을 붙여서 QR로 연 횟수를 따로 셈
//   데모 모드: view.html#정보 주소 (QR도 같은 주소)
function showPublished(card) {
  const url = cardUrl(card);
  const canvas = document.getElementById('qrCanvas');
  const download = document.getElementById('qrDownload');
  const field = document.getElementById('publishedUrl');
  const open = document.getElementById('openCard');
  field.value = url;
  field.placeholder = url ? '' : '주소를 만드는 중이에요';
  open.href = url || '#make';
  setShareButtons(document.getElementById('doneShare'), open, url, true); // 휴대폰에서는 막 만든 명함을 바로 공유하게
  document.getElementById('copyStatus').textContent = '';

  const ok = url !== '' && drawQr(canvas, qrUrl(card));
  canvas.hidden = !ok;
  download.hidden = !ok;
  document.getElementById('qrError').hidden = ok || url === '';
  if (ok) {
    download.href = canvas.toDataURL('image/png'); // 'QR 저장' 버튼이 내려받을 이미지
    download.download = safeFileName(card.name) + '_명함_QR.png';
  }
}

// 만든 정보(draft)를 목록의 명함에 반영하고 그 명함을 돌려줌 (새 명함이면 목록 맨 앞에 넣음)
// 고치는 명함은 내가 바꾼 항목만 반영함 (고치기 시작할 때의 값 draftBase와 다른 것). 안 건드린 항목은 목록의 값을 그대로 둬서
// 그사이 다른 기기에서 바꾼 내용(예: 숨긴 휴대폰 번호)을 예전 화면 그대로 되돌리지 않게 함
function applyDraft() {
  let card = findCard(editingId);
  const base = card ? JSON.parse(draftBase || draftJson()) : null;
  const keys = EDITABLE_KEYS.filter(function (key) {
    return !base || !sameValue(draft[key], base[key]);  // 새 명함은 모든 항목
  });
  if (!card) {
    card = normalizeCard({ id: newCardId, consents: [{ on: draft.searchable, at: nowStamp() }] }); // 처음 발행: 동의 기록 시작
    cards.unshift(card);                                // 목록 맨 앞에
    editingId = card.id;
  } else if (keys.includes('searchable') && (card.searchable !== false) !== draft.searchable) {
    card.consents.push({ on: draft.searchable, at: nowStamp() }); // 검색 노출을 바꿨으면 동의 기록 추가
  }
  keys.forEach(function (key) {
    card[key] = key === 'sns' ? draft.sns.map(function (item) {
      return Object.assign({}, item);
    }) : draft[key];
  });
  touch(card);
  return card;
}

// 발행을 마친 뒤: 다른 화면도 방금 발행한 명함을 보여 주고, 발행 완료 화면으로 (isNew: 새 명함이었는지)
function finishPublish(card, isNew) {
  selectedId = card.id;
  document.getElementById('doneTitle').textContent = isNew ? '명함을 발행했어요' : '명함을 고쳤어요';
  markDraftClean();                    // 발행했으니 보관해 둔 입력은 필요 없음
  refreshAll();
  showPublished(card);
  goStep('done', true);
}

// 발행하기: 목록에 넣거나(새 명함) 고친 내용을 반영하고, 주소와 QR을 보여 줌
publishBtn.addEventListener('click', function () {
  if (API.isServer()) {
    publishToServer();
    return;
  }
  const before = findCard(editingId);
  const oldPhoto = before ? before.photo : '';
  const card = applyDraft();
  saveCards();
  dropUnusedPhoto(oldPhoto);           // 사진을 바꾸거나 뺐으면 예전 사진은 이 브라우저 보관함에서 지움
  finishPublish(card, !before);
});

// 서버 모드의 발행: 서버에 저장될 때까지 버튼을 '발행 중…'으로 두고, 저장되면 바뀌지 않는 주소와 QR을 보여 줌
// 저장하지 못하면 3단계에 그대로 남아 이유를 알려 주고, 목록의 명함은 발행 전 모습으로 되돌림 (입력한 내용은 그대로)
let publishingId = null;      // 지금 발행(반영)하고 있는 명함 id (겹침 알림이 '이번 반영은 저장하지 않았어요'라고 말할지 정함)
let publishFailedOffline = false; // 인터넷이 끊겨서 발행하지 못했는지 (다시 연결되면 안내를 바꿈)

function publishToServer() {
  const before = findCard(editingId);
  const backup = before ? JSON.stringify(before) : null; // 실패하면 되돌릴 원래 내용
  publishError.textContent = '';
  publishFailedOffline = false;
  const done = setBusy(publishBtn, before ? '반영하는 중…' : '발행 중…');
  const card = applyDraft();
  publishingId = card.id;
  saveCards();
  syncCard(card.id).then(function () {
    publishingId = null;
    done();
    finishPublish(card, !before);
  }, function (error) {
    publishingId = null;
    done();
    if (error && error.code === 'CARD_CONFLICT') {
      // 다른 기기에서 먼저 고침: 목록의 명함은 서버의 최신 내용으로 바뀌었고, 입력은 그 위에 다시 얹었음 (handleConflict → rebaseDraft)
      updateMakeMode();
      updateSaveBar();
      if (!publishError.textContent) publishError.textContent = '다른 기기에서 먼저 고친 내용이 있어서 이번 반영은 저장하지 않았어요. 확인한 뒤 다시 눌러 주세요.';
      return;
    }
    if (backup) {
      Object.keys(card).forEach(function (key) {
        delete card[key];
      });
      Object.assign(card, JSON.parse(backup));         // 같은 명함 객체를 원래 내용으로
    } else {
      cards = cards.filter(function (item) {
        return item !== card;                          // 새 명함은 목록에서 다시 뺌 (다시 누르면 같은 id로 발행)
      });
      editingId = null;
    }
    refreshAll();
    updateMakeMode();
    updateSaveBar();
    publishFailedOffline = error && error.code === 'NETWORK' && navigator.onLine === false;
    publishError.textContent = (before ? '변경 사항을 반영하지 못했어요. ' : '발행하지 못했어요. ') + errorText(error); // role="alert"라서 바로 읽어 줌
    publishBtn.focus();
  });
}

// 주소 복사
document.getElementById('copyBtn').addEventListener('click', function () {
  const field = document.getElementById('publishedUrl');
  copyText(field.value, document.getElementById('copyStatus'), field, '주소를 복사했어요.');
});


// ===== 7. QR 공유 =====
const qrPageCanvas = document.getElementById('qrPageCanvas');
const qrPageDownload = document.getElementById('qrPageDownload');
const qrPageShare = document.getElementById('qrPageShare');
let qrColor = '#191F28'; // QR 색 (검정·파랑)

// 이메일 서명·SNS 프로필에 붙여 넣을 문구
function shareMessage(card, url) {
  return [card.name + (roleText(card) ? ' | ' + roleText(card) : ''), card.intro, '명함 보기: ' + url].filter(Boolean).join('\n');
}

function renderQrPage() {
  const card = currentCard();
  if (!card) return;
  const url = cardUrl(card);                             // 서버 모드에서 주소를 아직 못 받았으면 ''
  const field = document.getElementById('qrPageUrl');
  const open = document.getElementById('qrPageOpen');
  field.value = url;
  field.placeholder = url ? '' : '주소를 만드는 중이에요';
  open.href = url || '#qr';
  open.hidden = url === '';
  document.getElementById('qrPageCopy').hidden = url === '';
  document.getElementById('qrPageCopyStatus').textContent = '';
  document.getElementById('qrShareStatus').textContent = '';

  const ok = url !== '' && drawQr(qrPageCanvas, qrUrl(card), qrColor);
  qrPageCanvas.hidden = !ok;
  qrPageDownload.hidden = !ok;
  document.getElementById('qrPageError').hidden = ok || url === '';
  if (ok) {
    qrPageDownload.href = qrPageCanvas.toDataURL('image/png');
    qrPageDownload.download = safeFileName(card.name) + '_명함_QR.png';
  }
  qrPageCanvas.setAttribute('aria-label', card.name + ' 명함 페이지로 가는 QR 코드');

  document.getElementById('qrShareText').value = url ? shareMessage(card, url) : '';
  setShareButtons(qrPageShare, open, url, false);
  renderCard(document.getElementById('qrPreview'), publicData(card));
  renderSlugForm(card);
  renderLanNote();
}

// ----- 내 주소 바꾸기 (서버 모드) -----
// 주소 규칙은 서버와 같음: 영문 소문자·숫자·하이픈 3~30자, 처음과 끝은 영문·숫자 (서비스에서 쓰는 낱말은 서버가 막음)
const SLUG_RULE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const slugForm = document.getElementById('slugForm');
const slugInput = document.getElementById('slugInput');
const slugSave = document.getElementById('slugSave');
const slugStatus = document.getElementById('slugStatus');
const slugFormError = document.getElementById('slugFormError');
let slugCardId = '';     // 주소 칸이 어떤 명함의 주소를 보여 주는지 (다른 명함을 고르면 칸을 새로 채움)
let slugTried = false;   // '주소 바꾸기'를 한 번이라도 눌렀는지 (그 뒤로는 칠 때마다 모든 규칙을 검사)

function renderSlugForm(card) {
  if (!API.isServer()) return;
  slugForm.hidden = !card.slug;                          // 주소가 정해진 뒤에만 바꿀 수 있음
  document.getElementById('slugPrefix').textContent = API.cardUrl('');   // 'http://…/c/'
  if (slugCardId === card.id) return;                    // 같은 명함이면 치던 글자를 지우지 않음
  slugCardId = card.id;
  slugTried = false;
  slugInput.value = card.slug || '';
  setError(slugInput, '');
  slugFormError.textContent = '';
  slugStatus.textContent = '';
}

// 주소 규칙 검사 → 문제가 있으면 안내 문장, 없으면 '' (final: 제출할 때처럼 길이·끝 글자까지 검사)
function slugProblem(value, final) {
  if (value === '') return final ? '새 주소를 입력해 주세요.' : '';
  if (/[^a-z0-9-]/.test(value)) return '영문 소문자, 숫자, 하이픈(-)만 쓸 수 있어요. 한글·빈칸·다른 기호는 쓸 수 없어요.';
  if (!final) return '';                                 // 치는 중에는 길이를 재촉하지 않음
  if (value.length < 3) return '3자 이상 입력해 주세요.';
  if (!SLUG_RULE.test(value)) return '처음과 끝에는 하이픈(-)을 쓸 수 없어요.';
  return '';
}

// 칠 때마다: 대문자는 소문자로 바꾸고, 쓸 수 없는 글자가 있으면 바로 알려 줌
slugInput.addEventListener('input', function (event) {
  if (event.isComposing) return;                         // 한글을 조합하는 중에는 건드리지 않음
  const lower = slugInput.value.toLowerCase();
  if (lower !== slugInput.value) {
    const start = slugInput.selectionStart;
    const end = slugInput.selectionEnd;
    slugInput.value = lower;                             // 영문 대소문자는 길이가 같아서 커서 자리가 그대로
    slugInput.setSelectionRange(start, end);
  }
  setError(slugInput, slugProblem(slugInput.value.trim(), slugTried));
  slugFormError.textContent = '';
});

slugForm.addEventListener('submit', function (event) {
  event.preventDefault();
  const card = currentCard();
  if (!card || !card.slug) return;
  slugTried = true;
  const value = slugInput.value.trim().toLowerCase();
  const problem = slugProblem(value, true);
  setError(slugInput, problem);
  slugFormError.textContent = '';
  slugStatus.textContent = '';
  if (problem) {
    slugInput.focus();                                   // 고칠 칸으로
    return;
  }
  if (value === card.slug) {
    slugStatus.textContent = '지금 쓰고 있는 주소예요.';
    return;
  }
  const done = setBusy(slugSave, '바꾸는 중…');
  API.changeSlug(card.id, value).then(function (result) {
    done();
    card.slug = result.slug;
    slugInput.value = result.slug;
    refreshAll();                                        // 주소 칸·QR·공유 문구를 새 주소로
    slugStatus.textContent = '새 주소로 바꿨어요: ' + API.cardUrl(result.slug) + ' · 예전 주소와 이미 나눠 준 QR도 새 주소로 이어져요.';
  }, function (error) {
    done();
    if (error.field === 'slug' || error.code === 'SLUG_TAKEN' || error.code === 'SLUG_INVALID') {
      setError(slugInput, error.message);                // 이미 쓰는 주소(409), 규칙·예약어(400)
      slugInput.focus();
    } else {
      slugFormError.textContent = '주소를 바꾸지 못했어요. ' + errorText(error); // 횟수 제한(429)·인터넷 끊김 등
    }
  });
});

// ----- 휴대폰으로 QR 시험하기 안내 (서버 모드 + localhost로 연 경우) -----
// localhost는 '이 컴퓨터'라는 뜻이라 휴대폰에서는 열 수 없다. 같은 와이파이의 휴대폰이 열 수 있는
// 이 컴퓨터의 주소(서버가 알려 준 lanUrls)로 대시보드를 열면 QR에도 그 주소가 들어간다.
function isLoopbackHost(host) {
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

function renderLanNote() {
  const box = document.getElementById('lanNote');
  const config = API.config || {};
  const lan = API.isServer() && !config.publicUrl && Array.isArray(config.lanUrls) ? config.lanUrls.filter(function (url) {
    return webUrl(url) !== null;                         // http(s) 주소만
  }) : [];
  box.hidden = !(isLoopbackHost(location.hostname) && lan.length > 0);
  if (box.hidden) return;
  document.getElementById('lanHost').textContent = location.host;
  const list = document.getElementById('lanList');
  list.replaceChildren();
  lan.forEach(function (base) {
    const link = el(el(list, 'li'), 'a', '', base.replace(/\/+$/, '') + '/card.html');
    link.href = base.replace(/\/+$/, '') + '/card.html#qr';
  });
}

document.querySelectorAll('input[name="qrColor"]').forEach(function (input) {
  input.addEventListener('change', function () {
    qrColor = input.value;
    renderQrPage();
  });
});

document.getElementById('qrPageCopy').addEventListener('click', function () {
  const field = document.getElementById('qrPageUrl');
  copyText(field.value, document.getElementById('qrPageCopyStatus'), field, '주소를 복사했어요.');
});

document.getElementById('qrShareCopy').addEventListener('click', function () {
  const field = document.getElementById('qrShareText');
  copyText(field.value, document.getElementById('qrShareStatus'), field, '공유 문구를 복사했어요.');
});

// 휴대폰의 공유 창(카카오톡, 메시지 등)으로 보내기
// 공유하기 버튼: 공유 기능(navigator.share)이 있는 브라우저에서만 보임
//   휴대폰(손가락으로 쓰는 기기): '공유하기'가 주 버튼 (카카오톡·메시지로 바로 보냄), '명함 페이지 열기'는 보조 버튼 '내 명함 보기'
//   컴퓨터: '명함 페이지 열기'가 주 버튼 그대로, '공유하기'는 보조 버튼
// (wide: 발행 완료 화면처럼 주 버튼이 한 줄을 다 쓰는 곳)
const touchScreen = window.matchMedia('(hover: none) and (pointer: coarse)');

function setShareButtons(shareButton, openLink, url, wide) {
  const canShare = Boolean(navigator.share) && url !== '';
  const shareFirst = canShare && touchScreen.matches;
  shareButton.hidden = !canShare;
  shareButton.classList.toggle('btn-ghost', !shareFirst);
  shareButton.classList.toggle('btn-wide', wide && shareFirst);
  openLink.classList.toggle('btn-ghost', shareFirst);
  openLink.classList.toggle('btn-wide', wide && !shareFirst);
  openLink.querySelector('[data-open-label]').textContent = shareFirst ? '내 명함 보기' : '명함 페이지 열기';
}

// 휴대폰의 공유 창(카카오톡·메시지 등)으로 명함 주소 보내기
function shareCard(card) {
  const url = card ? cardUrl(card) : '';
  if (!url || !navigator.share) return;
  navigator.share({ title: card.name + ' 명함', text: roleText(card), url: url }).catch(function () {
    // 사용자가 공유 창을 닫은 경우
  });
}

qrPageShare.addEventListener('click', function () {
  shareCard(currentCard());
});

document.getElementById('doneShare').addEventListener('click', function () {
  shareCard(findCard(editingId));                         // 발행 완료 화면: 방금 발행한 명함
});


// ===== 8. 포트폴리오 =====
const MAX_FILE_SIZE = 20 * 1024 * 1024; // 파일 하나 최대 20MB
const FULL_MESSAGE = '자료는 ' + MAX_WORKS + '개까지 올릴 수 있어요. 하나를 지운 뒤에 올려 주세요.';
const pfFile = document.getElementById('pfFile');
const pfFileError = document.getElementById('pfFileError');
const pfLinkForm = document.getElementById('pfLinkForm');
const pfLinkTitle = document.getElementById('pfLinkTitle');
const pfLinkUrl = document.getElementById('pfLinkUrl');
const pfStatus = document.getElementById('pfStatus');

function renderPortfolioPage() {
  const card = currentCard();
  if (!card) return;
  const list = document.getElementById('pfList');
  list.replaceChildren();

  card.portfolio.forEach(function (work, index) {
    const info = cleanWork(work); // 화면에 쓸 정보 (template_script.js)
    if (!info) return;
    const item = el(list, 'li', 'pf-item');
    el(item, 'span', 'mcard-work-badge tone-' + info.tone, info.badge).setAttribute('aria-hidden', 'true');
    const text = el(item, 'div', 'pf-text');
    el(text, 'p', 'pf-name', info.title);
    el(text, 'p', 'pf-meta', info.meta);
    const buttons = el(item, 'div', 'pf-buttons');

    if (info.kind === 'link') {
      const view = el(buttons, 'a', 'btn btn-ghost btn-sm', '보기');
      view.href = info.url;
      view.target = '_blank';
      view.rel = 'noopener';
      view.setAttribute('aria-label', info.title + ' 보기 (새 창)');
    } else {
      if (info.preview) {                                // PPT·한글은 브라우저가 미리 보여 주지 못해서 '받기'만
        const view = addButton(buttons, '보기', info.title + ' 보기', function () {
          openWorkFile(view, info, false);
        });
      }
      const take = addButton(buttons, '받기', info.title + ' 받기', function () {
        openWorkFile(take, info, true);
      });
    }

    const rename = addButton(buttons, '', info.title + ' 제목 바꾸기', function () {
      openTitleDialog(card, index, rename);
    });
    rename.classList.add('btn-icon');
    rename.title = '제목 바꾸기';                          // 마우스를 올리면 보이는 이름
    rename.dataset.rename = index;                        // 제목을 바꾼 뒤 이 버튼을 다시 찾을 때 씀
    icon(rename, 'fa-solid fa-pen');

    const remove = addButton(buttons, '', info.title + ' 지우기', function () {
      removeWork(card, index);
    });
    remove.classList.add('btn-icon');
    remove.title = '지우기';
    icon(remove, 'fa-solid fa-trash-can');
  });

  const full = worksUsed(card) >= MAX_WORKS;            // 올리는 중인 파일도 자리를 차지함
  const uploading = uploadsOf(card.id).filter(function (job) {
    return !job.error;
  }).length;
  document.getElementById('pfCount').textContent = card.portfolio.length + ' / ' + MAX_WORKS + '개' +
    (uploading > 0 ? ' · ' + uploading + '개 올리는 중' : full ? ' (가득 참)' : '');
  document.getElementById('pfEmpty').hidden = card.portfolio.length > 0;
  document.getElementById('pfPick').disabled = full;    // 가득 차면 더 올릴 수 없음
  document.getElementById('pfLinkAdd').disabled = full;
  document.getElementById('pfDropText').textContent = full
    ? '자료는 ' + MAX_WORKS + '개까지 올릴 수 있어요. 하나를 지우면 더 올릴 수 있어요.'
    : '여기에 파일을 끌어다 놓거나';
  renderCard(document.getElementById('pfPreview'), publicData(card));
  renderUploads();
}

// 자료 보기·받기: 파일을 꺼내는 동안(서버 모드는 내려받는 동안) 버튼을 '여는 중…'으로
function openWorkFile(button, info, download) {
  if (!download && info.preview === 'pdf' && API.isServer()) {
    openPdfTab(button, info);                            // PDF는 한 번에 새 탭으로
    return;
  }
  const done = API.isServer() ? setBusy(button, download ? '받는 중…' : '여는 중…') : function () {};
  loadFile(info.id).then(function (blob) {
    done();
    if (blob && download) {
      downloadBlob(blob, info.fileName);                 // 제목을 바꿨어도 원래 파일 이름으로 내려받기
    } else {
      showFileDialog(fileDialog, info, blob);            // 미리보기 창 (template_script.js). 파일이 없으면 안내
    }
  });
}

// 서버 모드의 PDF 보기: 누른 순간 새 탭을 먼저 열어 두고(나중에 열면 팝업으로 막힘) 파일을 받으면 그 탭에 보여 줌
// (데모 모드는 미리보기 창의 '새 탭에서 보기'로 엶: 파일로 연 페이지에서는 새 탭에 바로 넣을 수 없어서)
function openPdfTab(button, info) {
  const tab = window.open('', '_blank');
  if (tab) {
    tab.document.title = info.title;
    tab.document.body.textContent = 'PDF를 불러오는 중이에요…';
  }
  const done = setBusy(button, '여는 중…');
  loadFile(info.id).then(function (blob) {
    done();
    if (!blob || !tab || tab.closed) {                   // 못 받았거나 새 탭이 막혔으면 미리보기 창으로 안내
      if (tab && !tab.closed) tab.close();
      showFileDialog(fileDialog, info, blob);
      return;
    }
    tab.location.href = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })); // PDF로만 열리게 형식을 정해 줌
  });
}

// 자료 개수: 올린 자료 + 올리는 중인 파일 (실패한 파일은 빼고)
function worksUsed(card) {
  return card.portfolio.length + uploadsOf(card.id).filter(function (job) {
    return !job.error;
  }).length;
}

// 아주 긴 파일 이름은 줄이되 확장자는 남김
function shortFileName(name) {
  if (name.length <= 60) return name;
  const ext = fileExt(name);
  return name.slice(0, 50) + '…' + (ext ? '.' + ext : '');
}

// 고른 파일들을 검사해서 올림
//   데모 모드: 이 브라우저의 보관함(IndexedDB)에 저장하고 바로 목록에 넣음
//   서버 모드: 파일마다 서버에 올리면서 진행률을 보여 주고, 다 올라간 파일만 명함에 넣음 (아래 '서버에 파일 올리기')
function addFiles(fileList) {
  const card = currentCard();
  if (!card) return;
  const server = API.isServer();
  const errors = [];
  const saves = [];
  const toUpload = [];                                   // 서버 모드: 검사를 통과한 파일

  Array.from(fileList).forEach(function (file) {
    if (worksUsed(card) + toUpload.length >= MAX_WORKS) {
      if (!errors.includes(FULL_MESSAGE)) errors.push(FULL_MESSAGE);
      return;
    }
    if (!FILE_TYPES[fileExt(file.name)]) {
      errors.push('‘' + file.name + '’: PDF, 이미지(JPG·PNG·GIF·WEBP), PPT, 한글(HWP) 파일만 올릴 수 있어요.');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      errors.push('‘' + file.name + '’: 20MB보다 큰 파일은 올릴 수 없어요.');
      return;
    }
    if (server) {
      toUpload.push(file);
      return;
    }
    const id = newId();
    card.portfolio.push({ kind: 'file', id: id, name: shortFileName(file.name), size: file.size });
    saves.push(saveFile(id, file));
  });

  pfFileError.textContent = errors.join(' ');           // 오류는 바로 읽어 줌 (role="alert")
  if (server) {
    toUpload.forEach(function (file) {
      startUpload(card, file);
    });
    if (toUpload.length > 0) renderPortfolioPage();      // 자리 수(가득 참)와 올리는 중 목록
    return;
  }
  if (saves.length === 0) return;

  Promise.all(saves).then(function (results) {
    touch(card);
    saveCards();
    refreshAll();
    pfStatus.textContent = saves.length + '개 파일을 올렸어요. 연필 버튼을 누르면 받는 사람에게 보일 제목을 바꿀 수 있어요.' +
      (results.includes(false) ? ' 이 브라우저에 보관하지 못해서 새로고침하면 사라져요.' : '');
  });
}

// ----- 서버에 파일 올리기 (서버 모드) -----
// 파일마다 진행률(0~100%)을 보여 주고, 실패하면 그 파일 아래에 이유를 보여 준다.
// 다 올라간 파일만 명함의 포트폴리오에 넣고 저장한다. (올리다 실패한 파일이 명함에 남지 않게)
// 서버는 한 사람이 동시에 3개까지만 받아서, 여러 개를 고르면 2개씩 차례로 올린다 (나머지는 '기다리는 중')
const pfUploads = document.getElementById('pfUploads');
const UPLOAD_PARALLEL = 2;
const RETRY_CODES = ['NETWORK', 'UPLOAD_FAILED', 'SERVER_ERROR', 'RATE_LIMITED', 'TOO_MANY_UPLOADS', 'STORAGE_UNAVAILABLE', 'REQUEST_TIMEOUT']; // 다시 해 보면 될 수도 있는 실패
let uploads = [];   // 기다리는·올리는 중이거나 실패한 파일 [{ id, cardId, file, state: 'queued'|'uploading'|'error', progress: 0~1, error }]

function uploadsOf(cardId) {
  return uploads.filter(function (job) {
    return job.cardId === cardId;
  });
}

function startUpload(card, file) {
  uploads.push({ id: newId(), cardId: card.id, file: file, state: 'queued', progress: 0, error: null });
  pumpUploads();
}

// 기다리는 파일을 차례로 시작 (동시에 UPLOAD_PARALLEL개까지)
function pumpUploads() {
  let running = uploads.filter(function (job) {
    return job.state === 'uploading';
  }).length;
  uploads.forEach(function (job) {
    if (job.state !== 'queued' || running >= UPLOAD_PARALLEL) return;
    running++;
    runUpload(job);
  });
  renderUploads();
}

function runUpload(job) {
  job.state = 'uploading';
  job.error = null;
  job.progress = 0;
  renderUploads();
  API.uploadFile(job.id, job.file, job.file.name, function (ratio) {
    job.progress = ratio;
    drawUploadProgress(job);                             // 목록 전체를 다시 그리지 않고 진행률만 바꿈
  }).then(function (info) {
    uploads = uploads.filter(function (item) {
      return item !== job;
    });
    pumpUploads();                                       // 다음 파일 시작
    const card = findCard(job.cardId);
    if (!card || card.portfolio.length >= MAX_WORKS) {   // 올리는 사이에 명함을 지웠거나 자리가 다 참
      API.deleteFile(job.id).catch(function () {});      // 쓰지 않을 파일은 서버에서 지움
      renderUploads();
      return;
    }
    card.portfolio.push({ kind: 'file', id: job.id, name: shortFileName(info.name || job.file.name), size: info.size });
    touch(card);
    saveCards();
    refreshAll();
    const shown = josa('‘' + fileBaseName(shortFileName(job.file.name)) + '’', '을', '를');
    statusAfterSave(pfStatus, card, shown + ' 명함에 넣는 중이에요…',
      shown + ' 올렸어요. 연필 버튼을 누르면 받는 사람에게 보일 제목을 바꿀 수 있어요.');
  }, function (error) {
    job.state = 'error';
    job.error = error;
    pumpUploads();                                       // 기다리던 다음 파일은 계속
    pfFileError.textContent = josa('‘' + job.file.name + '’', '을', '를') + ' 올리지 못했어요. ' + errorText(error); // role="alert"
  });
}

// 올리는 중·실패한 파일 목록 (지금 고른 명함의 것만)
function renderUploads() {
  const card = currentCard();
  const list = card ? uploadsOf(card.id) : [];
  pfUploads.replaceChildren();
  pfUploads.hidden = list.length === 0;
  list.forEach(function (job) {
    const item = el(pfUploads, 'li', job.error ? 'upload-item is-error' : 'upload-item');
    const head = el(item, 'div', 'upload-head');
    el(head, 'span', 'upload-name', job.file.name);
    if (!job.error) {
      job.percent = el(head, 'span', 'upload-percent', job.state === 'queued' ? '기다리는 중' : Math.round(job.progress * 100) + '%');
      job.bar = el(item, 'progress', 'upload-bar');      // 진행 막대 (화면 낭독기가 값을 읽을 수 있는 기본 태그)
      job.bar.max = 1;
      job.bar.value = job.progress;
      job.bar.setAttribute('aria-label', job.file.name + (job.state === 'queued' ? ' 올리기를 기다리는 중' : ' 올리는 중'));
      return;
    }
    job.percent = null;
    job.bar = null;
    icon(el(head, 'span', 'upload-flag'), 'fa-solid fa-circle-exclamation');
    el(item, 'p', 'upload-error', '올리지 못했어요. ' + errorText(job.error));
    const buttons = el(item, 'div', 'upload-buttons');
    if (RETRY_CODES.includes(job.error.code)) {
      addButton(buttons, '다시 시도', job.file.name + ' 다시 시도', function () {
        pfFileError.textContent = '';
        job.state = 'queued';
        job.error = null;
        pumpUploads();
        const pick = document.getElementById('pfPick');  // 누른 버튼이 사라지므로 파일 고르기 버튼으로 (못 누르면 목록 제목으로)
        (pick.disabled ? document.getElementById('pfListTitle') : pick).focus();
      });
    }
    addButton(buttons, '목록에서 빼기', job.file.name + ' 목록에서 빼기', function () {
      uploads = uploads.filter(function (other) {
        return other !== job;
      });
      pfFileError.textContent = '';
      renderPortfolioPage();
      const pick = document.getElementById('pfPick');    // 누른 버튼이 사라졌으니 파일 고르기 버튼으로 (가득 차서 못 누르면 목록 제목으로)
      (pick.disabled ? document.getElementById('pfListTitle') : pick).focus();
    });
  });
}

function drawUploadProgress(job) {
  if (!job.bar || !job.bar.isConnected) return;          // 다른 명함을 보고 있으면 그리지 않음
  job.bar.value = job.progress;
  job.percent.textContent = Math.round(job.progress * 100) + '%';
}

// 올리는 중인 파일 수 (실패한 파일은 빼고)
function uploadingCount() {
  return uploads.filter(function (job) {
    return !job.error;
  }).length;
}

// 자료 지우기: 되돌릴 수 없으니 확인 창을 거침 (서버 모드는 명함에서 빼고 저장한 뒤 파일을 지울 때까지 창이 열려 있음)
function removeWork(card, index) {
  const work = card.portfolio[index];
  if (!work) return;
  const info = cleanWork(work);
  const named = josa('‘' + (info ? info.title : '자료') + '’', '을', '를');
  const server = API.isServer();
  askConfirm(
    named + ' 지울까요?',
    work.kind === 'file' ? '명함에서 빠지고 올린 파일도 지워져요. 되돌릴 수 없어요.' : '명함에서 빠져요. 다시 보여 주려면 주소를 다시 추가해야 해요.',
    '지우기',
    server ? { busyText: '지우는 중…', run: function () { return removeWorkOnServer(card, work); } } : null
  ).then(function (ok) {
    if (!ok) return;                                     // 취소하면 포커스는 누른 버튼으로 돌아감 (창이 돌려줌)
    if (!server) {
      card.portfolio.splice(card.portfolio.indexOf(work), 1);
      if (work.kind === 'file') deleteFile(work.id);     // 이 브라우저에 보관한 파일도 지움
      touch(card);
      saveCards();
    }
    refreshAll();
    pfStatus.textContent = named + ' 지웠어요.';
    document.getElementById('pfListTitle').focus();      // 지운 버튼이 사라졌으니 목록 제목으로
  });
}

// 서버 모드: 명함에서 빼고 저장 → 그다음 파일 지우기. 저장에 실패하면 명함을 원래대로 되돌림 (확인 창이 이유를 보여 줌)
function removeWorkOnServer(card, work) {
  const backup = JSON.stringify(card);
  const index = card.portfolio.indexOf(work);
  if (index < 0) return Promise.resolve();
  card.portfolio.splice(index, 1);
  touch(card);
  saveCards();
  return syncCard(card.id).then(function () {
    return work.kind === 'file' ? deleteFile(work.id) : null; // 명함이 더는 가리키지 않을 때 파일을 지움
  }, function (error) {
    if (error.code !== 'CARD_CONFLICT') {                // (다른 기기와 겹친 경우는 이미 서버의 최신 명함으로 바뀜)
      Object.keys(card).forEach(function (key) {
        delete card[key];
      });
      Object.assign(card, JSON.parse(backup));
    }
    refreshAll();
    updateSaveBar();
    throw error;
  });
}

document.getElementById('pfPick').addEventListener('click', function () {
  pfFile.click();                                        // 숨겨 둔 파일 고르기 창을 엶
});

pfFile.addEventListener('change', function () {
  addFiles(pfFile.files);
  pfFile.value = '';                                     // 같은 파일을 다시 골라도 change가 일어나게
});

setupDropzone(document.getElementById('pfDrop'), addFiles);

// 영상·링크 추가
pfLinkForm.addEventListener('submit', function (event) {
  event.preventDefault();
  const card = currentCard();
  if (!card) return;
  const raw = pfLinkUrl.value.trim();
  const url = raw === '' ? null : webUrl(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
  let message = '';
  if (raw === '') {
    message = '주소를 입력해 주세요. 예: https://youtu.be/영상주소';
  } else if (!url || !url.hostname.includes('.')) {
    message = '주소 모양이 아니에요. 예: https://youtu.be/영상주소';
  } else if (worksUsed(card) >= MAX_WORKS) {
    message = FULL_MESSAGE;
  }
  setError(pfLinkUrl, message);
  if (message) {
    focusField(pfLinkUrl);                               // 고칠 칸으로 이동
    return;
  }

  card.portfolio.push({ kind: 'link', title: pfLinkTitle.value.trim() || url.hostname.replace(/^www\./, ''), url: url.href });
  pfLinkForm.reset();
  touch(card);
  saveCards();
  refreshAll();
  statusAfterSave(pfStatus, card, '링크를 추가하는 중이에요…', '링크를 추가했어요.');
});

pfLinkUrl.addEventListener('input', function () {
  setError(pfLinkUrl, '');                               // 다시 입력하면 오류 문구를 지움
});

// ----- 자료 제목 바꾸기 -----
// 파일은 처음에 파일 이름(확장자를 뺀 것)이 제목이고, 받는 사람에게 보일 제목을 따로 정할 수 있다
// 내려받을 때는 제목과 상관없이 원래 파일 이름을 쓴다
const titleDialog = document.getElementById('titleDialog');
const workTitleInput = document.getElementById('workTitle');
let renaming = null;     // 제목을 바꾸고 있는 자료 { card, index, button(창을 연 버튼), shown(창을 열 때 보인 제목) }

function openTitleDialog(card, index, button) {
  const info = cleanWork(card.portfolio[index]);
  if (!info) return;
  renaming = { card: card, index: index, button: button, shown: info.title };
  document.getElementById('titleDialogDesc').textContent = info.kind === 'file'
    ? '파일: ' + info.fileName                           // 어떤 파일인지 원래 이름으로 알려 줌
    : '주소: ' + info.url;
  document.getElementById('workTitleHelp').textContent = '받는 사람 명함에 이 제목이 보여요. 비워 두면 ' +
    (info.kind === 'file' ? '파일 이름으로' : '사이트 주소로') + ' 보여요.';
  workTitleInput.value = info.title;
  titleDialog.returnValue = '';
  titleDialog.showModal();                               // 모달로 열면 포커스가 창 안의 입력칸으로 들어감
  workTitleInput.select();                               // 글자를 모두 선택해 둬서 바로 새 제목을 칠 수 있게
}

document.getElementById('titleCancel').addEventListener('click', function () {
  titleDialog.close('cancel');
});

// 창이 닫히면(저장·취소·Esc): 저장을 눌렀고 제목이 바뀌었을 때만 명함에 반영
titleDialog.addEventListener('close', function () {
  const job = renaming;
  renaming = null;
  if (!job) return;
  const work = job.card.portfolio[job.index];
  const before = work ? work.title : undefined;
  let message = '제목을 바꿨어요.';

  if (work && titleDialog.returnValue === 'ok') {
    const typed = workTitleInput.value.replace(/\s+/g, ' ').trim(); // 빈칸 여러 개는 하나로
    if (typed === job.shown) {
      // 그대로 저장을 누름: 바꿀 것 없음
    } else if (work.kind === 'file' && (typed === '' || typed === fileBaseName(work.name))) {
      delete work.title;                                 // 따로 정한 제목을 지우면 파일 이름이 보임
      if (typed === '') message = '제목을 비워서 파일 이름이 보여요.';
    } else if (typed === '') {
      work.title = new URL(work.url).hostname.replace(/^www\./, ''); // 비우면 사이트 주소 (링크를 추가할 때와 같음)
      message = '제목을 비워서 사이트 주소가 보여요.';
    } else {
      work.title = typed.slice(0, 40);
    }
  }
  if (!work || work.title === before) {                  // 취소·Esc, 또는 바뀐 게 없음
    if (job.button.isConnected) job.button.focus();      // 창을 연 버튼으로 돌아감
    return;
  }

  touch(job.card);
  saveCards();
  refreshAll();
  statusAfterSave(pfStatus, job.card, '제목을 바꾸는 중이에요…', message);
  const again = document.querySelector('#pfList [data-rename="' + job.index + '"]');
  if (again) again.focus();                              // 목록을 새로 그렸으니 같은 자리의 새 버튼으로
});


// ===== 9. 검색·AI 노출 =====
const REGIONS = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];

// 검색 점검 항목: state는 'ok'(됐어요) · 'todo'(해 보세요) · 'off'(내가 일부러 끈 설정)
//   'off'는 점수를 깎지 않고 할 일에도 넣지 않는다 ('공개할 정보는 내가 골라요'를 거스르며 다시 켜라고 조르지 않게)
//   fix: 고치러 갈 곳 ({ edit: 입력칸 id } 또는 { page: 화면, focus: 요소 id })
function seoChecks(card) {
  const intro = card.intro || '';
  const hasFact = /[0-9]/.test(intro) || REGIONS.some(function (region) {
    return intro.includes(region);
  });
  const hasContact = Boolean(card.phone || card.email);
  const contactOn = (card.phone && card.showPhone !== false) || (card.email && card.showEmail !== false);
  const snsHidden = card.sns.length > 0 && card.showSns === false;
  const worksHidden = card.portfolio.length > 0 && card.showPortfolio === false;

  return [
    {
      state: card.title && card.company ? 'ok' : 'todo', icon: 'fa-solid fa-id-card',
      done: '이름·직함·회사를 모두 적었어요', todo: '직함과 회사를 적어 주세요',
      fixLabel: '정보 고치기', fix: { edit: card.title ? 'fCompany' : 'fTitle' }
    },
    {
      state: hasFact ? 'ok' : 'todo', icon: 'fa-solid fa-pen',
      done: '한 줄 소개에 지역이나 숫자가 있어요', todo: '한 줄 소개에 지역이나 경력 같은 숫자를 넣어 보세요',
      fixLabel: '소개 고치기', fix: { edit: 'fIntro' }
    },
    {
      state: snsHidden ? 'off' : card.sns.length > 0 ? 'ok' : 'todo', icon: 'fa-solid fa-link',
      done: 'SNS 계정을 연결했어요', todo: 'SNS를 연결해 같은 사람이라고 알려 주세요', off: 'SNS를 숨겨 두었어요 · 언제든 공개할 수 있어요',
      fixLabel: snsHidden ? '공개 설정' : 'SNS 넣기', fix: snsHidden ? { page: 'privacy', focus: 'pvSns' } : { edit: 'fSns1' }
    },
    {
      state: worksHidden ? 'off' : card.portfolio.length > 0 ? 'ok' : 'todo', icon: 'fa-solid fa-folder-open',
      done: '포트폴리오 자료가 있어요', todo: '포트폴리오에 작업물을 올려 보세요', off: '포트폴리오를 숨겨 두었어요 · 언제든 공개할 수 있어요',
      fixLabel: worksHidden ? '공개 설정' : '자료 올리기', fix: worksHidden ? { page: 'privacy', focus: 'pvPortfolio' } : { page: 'portfolio', focus: 'pfPick' }
    },
    {
      state: contactOn ? 'ok' : hasContact ? 'off' : 'todo', icon: 'fa-solid fa-phone',
      done: '연락 방법을 공개했어요', todo: '휴대폰 번호나 이메일을 넣어 주세요', off: '연락처를 숨겨 두었어요 · 언제든 공개할 수 있어요',
      fixLabel: hasContact ? '공개 설정' : '연락처 넣기',
      fix: hasContact ? { page: 'privacy', focus: card.phone ? 'pvPhone' : 'pvEmail' } : { edit: 'fPhone' }
    },
    {
      state: card.searchable !== false ? 'ok' : 'off', icon: 'fa-solid fa-magnifying-glass',
      done: '검색 노출이 켜져 있어요', off: '검색 노출을 꺼 두었어요 · 언제든 켤 수 있어요',
      fixLabel: '검색 노출 설정', fix: { page: 'search', focus: 'searchToggle' }
    }
  ];
}

// 점검 항목의 '고치기' 버튼: 고칠 곳으로 데려다줌
function runFix(card, fix) {
  selectedId = card.id;
  if (fix.edit) {
    openEditor(card.id, fix.edit);          // 명함 제작 화면의 그 입력칸으로 (만들던 명함이 있으면 먼저 물어봄)
  } else {
    refreshAll();
    goPage(fix.page, fix.focus ? document.getElementById(fix.focus) : null);
  }
}

// AI 답변 미리보기: 질문과 답 (실제 AI가 아니라, 명함 정보로 만든 예시 문장)
function aiQuestion(card) {
  const region = REGIONS.find(function (item) {
    return (card.intro || '').includes(item);
  });
  return (region ? region + ' ' : '') + (card.title || card.name) + ' 찾아 줘';
}

function aiAnswer(card) {
  const job = card.title || '전문가';
  let text = card.name + ' 님은 ' + (card.company ? card.company + '의 ' : '') + job + (hasBatchim(job) ? '이에요. ' : '예요. ');
  if (card.intro) {
    text += '‘' + card.intro + '’' + (hasBatchim(card.intro) ? '이라고' : '라고') + ' 자신을 소개해요. ';
  }
  const ways = [];
  if (card.phone && card.showPhone !== false) ways.push('전화');
  if (card.email && card.showEmail !== false) ways.push('이메일');
  text += '온라인 명함에서 ' + (ways.length > 0 ? ways.join('·') + '로 바로 연락하거나 ' : '') + '연락처를 저장할 수 있어요.';
  return text;
}

function renderSearchPage() {
  const card = currentCard();
  if (!card) return;
  const data = publicData(card);
  const on = card.searchable !== false;

  // 지금 상태 한 줄: 명함 주인이 알아야 할 것만 (서버 설정 같은 운영자 이야기는 넣지 않음)
  document.getElementById('searchToggle').checked = on;
  const state = document.getElementById('searchState');
  state.replaceChildren();
  el(state, 'span', on ? 'dot' : 'dot is-off').setAttribute('aria-hidden', 'true');
  if (API.isServer()) {
    state.append(on
      ? '검색엔진이 찾을 수 있게 등록돼 있어요. 보통 며칠 안에 검색 결과에 나와요.'
      : '검색 노출을 꺼 두었어요. 검색엔진에 알리지 않고, 검색 결과에 올리지 말라고 표시해요.');
  } else {
    state.append((on ? '켜짐' : '꺼짐') + ' · 최종 수정 ' + card.updatedAt);
  }

  // 점수: 해 보세요(todo)만 점수를 깎음. 내가 일부러 끈 설정(off)은 내 선택이라 깎지 않음 (끄고 켜도 점수가 그대로)
  const checks = seoChecks(card);
  const todoCount = checks.filter(function (check) {
    return check.state === 'todo';
  }).length;
  const score = Math.round((checks.length - todoCount) / checks.length * 100);
  document.getElementById('seoScore').textContent = score;
  document.getElementById('seoMeter').style.width = score + '%';
  document.getElementById('seoScoreText').textContent = score === 100
    ? '검색과 AI가 찾기 좋은 명함이에요.'
    : '아래 점검 항목 ' + todoCount + '개를 채우면 100점이 돼요.';

  const list = document.getElementById('seoChecks');
  list.replaceChildren();
  checks.forEach(function (check) {
    const item = el(list, 'li', 'check-item is-' + check.state);
    // 모양으로도 구분: 됐어요(체크) · 해 보세요(느낌표) · 내가 끈 설정(빼기)
    icon(item, check.state === 'ok' ? 'fa-solid fa-circle-check' : check.state === 'todo' ? 'fa-solid fa-circle-exclamation' : 'fa-solid fa-circle-minus');
    el(item, 'span', '', check[check.state === 'ok' ? 'done' : check.state]);
    if (check.state !== 'ok') {
      const go = el(item, 'button', 'todo-go', check.fixLabel);
      go.type = 'button';
      go.addEventListener('click', function () {
        runFix(card, check.fix);
      });
    }
  });

  // 검색 결과·AI 답변 미리보기 (서버 모드는 실제 명함 주소를 검색 결과처럼 보여 줌: 'card.example.com › c › kim-haneul')
  // 검색 노출을 껐으면 흐리게 + '검색 결과에 나오지 않아요', AI 답변의 출처 표시는 숨김
  const url = cardUrl(card);
  document.getElementById('serpSite').textContent = API.isServer() && url
    ? new URL(url).host + ' › c › ' + card.slug
    : '온라인 명함 › 명함';
  document.getElementById('serpTitle').textContent = cardHeadline(data) + ' - 온라인 명함';
  document.getElementById('serpDesc').textContent = cardSummary(data);
  document.getElementById('serp').classList.toggle('is-off', !on);
  const badge = document.getElementById('serpBadge');
  badge.textContent = on ? '예시' : '검색 결과에 나오지 않아요';
  badge.classList.toggle('badge-off', !on);
  document.getElementById('aiQuestion').textContent = aiQuestion(card);
  document.getElementById('aiAnswer').textContent = on ? aiAnswer(card) : '검색 노출이 꺼져 있어서 이 명함은 AI 답변에 나오지 않아요.';
  document.getElementById('aiSource').textContent = '온라인 명함 · ' + card.name;
  document.getElementById('aiCite').hidden = !on;

  // 검색엔진이 읽는 정보 (명함 페이지에 자동으로 들어가는 구조화 데이터를 읽기 쉬운 목록 + 코드로)
  const ld = buildJsonLd(data);
  renderLdList(ld.mainEntity);
  document.getElementById('jsonLd').textContent = JSON.stringify(ld, null, 2);
}

// 구조화 데이터(JSON-LD)의 사람 정보를 '항목: 값' 목록으로
function renderLdList(person) {
  const list = document.getElementById('jsonLdList');
  list.replaceChildren();
  [
    ['이름', person.name],
    ['직함', person.jobTitle],
    ['회사', person.worksFor && person.worksFor.name],
    ['소개', person.description],
    ['이메일', person.email && String(person.email).replace(/^mailto:/, '')],
    ['전화', person.telephone],
    ['SNS', (person.sameAs || []).join(', ')]
  ].forEach(function (pair) {
    if (!pair[1]) return;                                // 공개하지 않거나 비어 있는 항목은 빼고
    const row = el(list, 'div', 'ld-row');
    el(row, 'dt', '', pair[0]);
    el(row, 'dd', '', pair[1]);
  });
}


// ===== 10. 통계 =====
// 숫자는 dayStats가 정함 (서버 모드: 실제 기록, 데모 모드: 예시 데이터)
let statsDays = 7; // 고른 기간 (7, 30, 90일)

function renderStatsPage() {
  if (cards.length === 0) return;
  const target = statsTarget === 'all' ? cards : [findCard(statsTarget)];
  const now = periodStats(target, statsDays, 0);
  const before = periodStats(target, statsDays, statsDays);
  const weekly = statsDays === 90;
  const t = now.total;

  renderKpis(document.getElementById('statsKpis'), t, before.total, '그 전 ' + statsDays + '일', false);
  document.getElementById('statsZero').hidden = !(API.isServer() && t.views === 0); // 실제 기록이 없으면 어떻게 세는지 안내
  setChart(document.getElementById('statsChart'), weekly ? weeklyPoints(now.daily) : dailyPoints(now.daily),
    '최근 ' + statsDays + '일 조회수' + (weekly ? ' (주별 합계)' : ''));
  document.getElementById('statsChartSub').textContent = '최근 ' + statsDays + '일 · ' + (weekly ? '주별 합계' : '날짜별') +
    ' · ' + (statsTarget === 'all' ? '모든 명함' : target[0].name);

  renderRankList(document.getElementById('statsSources'), sortByValue([
    { label: 'QR 스캔', value: t.qr },
    { label: '링크 공유', value: t.link },
    { label: '검색', value: t.search },
    { label: 'AI 답변', value: t.ai }
  ]), '회');
  // 많이 누른 버튼: 명함에 없는 버튼(0회)은 빼고 보여 줌
  renderRankList(document.getElementById('statsActions'), sortByValue([
    { label: '연락처 저장', value: t.saves },
    { label: '전화', value: t.call },
    { label: '문자', value: t.sms },
    { label: '이메일', value: t.email },
    { label: 'SNS', value: t.sns },
    { label: '포트폴리오', value: t.works }
  ].filter(function (item) {
    return item.value > 0;
  })), '회');
}

document.querySelectorAll('input[name="statsPeriod"]').forEach(function (input) {
  input.addEventListener('change', function () {
    statsDays = Number(input.value);
    renderStatsPage();                // 기간을 바꾸면 숫자·그래프·순위가 모두 같은 기간으로 바뀜
  });
});


// ===== 11. 개인정보 =====
const VISIBILITY_LABELS = { showPhone: '휴대폰 번호', showEmail: '이메일', showSns: 'SNS', showPortfolio: '포트폴리오' };
const visibilityBoxes = document.querySelectorAll('[data-visibility]');

// 스위치 아래 설명: 지금 무엇이 공개되는지
function visibilityHint(card, key) {
  if (key === 'showPhone') return card.phone ? card.phone + ' · 전화·문자 버튼과 연락처 파일' : '입력한 번호가 없어요';
  if (key === 'showEmail') return card.email ? card.email + ' · 이메일 버튼과 연락처 파일' : '입력한 이메일이 없어요';
  if (key === 'showSns') {
    return card.sns.length > 0 ? card.sns.map(function (item) {
      const info = SNS_LIST.find(function (sns) {
        return sns.type === item.type;
      });
      return info ? info.label : item.type;
    }).join(', ') + ' 로고 링크' : '연결한 SNS가 없어요';
  }
  return card.portfolio.length > 0 ? '자료 ' + card.portfolio.length + '개' : '올린 자료가 없어요';
}

function renderPrivacyPage() {
  renderDataSummary();
  const card = currentCard();
  if (!card) return;

  visibilityBoxes.forEach(function (box) {
    const key = box.dataset.visibility;
    box.checked = card[key] !== false;
    document.querySelector('[data-hint="' + key + '"]').textContent = visibilityHint(card, key);
  });
  document.getElementById('privacySearch').checked = card.searchable !== false;

  // 동의 기록 (최근 것이 위)
  const log = document.getElementById('consentLog');
  log.replaceChildren();
  card.consents.forEach(function (entry, index) {
    const item = el(log, 'li');
    el(item, 'span', 'history-time', entry.at);
    el(item, 'span', entry.on ? 'tag tag-on' : 'tag tag-off', entry.on ? '동의' : '철회');
    item.append((index === 0 ? '발행하면서 ' : '') + (entry.on ? '검색 노출을 켰어요' : '검색 노출을 껐어요'));
    log.prepend(item);
  });

  renderCard(document.getElementById('privacyPreview'), publicData(card));
}

// 내 데이터 요약
function renderDataSummary() {
  const list = document.getElementById('dataSummary');
  list.replaceChildren();
  let files = 0;
  let consents = 0;
  cards.forEach(function (card) {
    files += card.portfolio.filter(function (work) {
      return work.kind === 'file';
    }).length;
    consents += card.consents.length;
  });
  const people = company ? company.employees.length : 0;
  [
    ['명함', cards.length + '장'],
    ['포트폴리오 파일', files + '개'],
    ['동의 기록', consents + '건'],
    ['기업 직원 명단', people + '명']
  ].forEach(function (pair) {
    const item = el(list, 'li');
    item.append(pair[0] + ' ');
    el(item, 'strong', '', pair[1]);
  });
  // 지울 것이 하나도 없으면 '모든 데이터 지우기'를 보이지 않음 (빈 계정에서 가장 눈에 띄는 버튼이 되지 않게)
  document.getElementById('deleteAllLine').hidden = cards.length === 0 && !company;
}

// 항목별 공개 스위치
visibilityBoxes.forEach(function (box) {
  box.addEventListener('change', function () {
    const card = currentCard();
    if (!card) return;
    const key = box.dataset.visibility;
    card[key] = box.checked;
    touch(card);
    if (key === 'showPhone' && card.id === editingId) { // 명함 제작 화면에서 같은 명함을 고치고 있으면 거기도 맞춤
      draft.showPhone = box.checked;
      showPhoneBox.checked = box.checked;
      updatePreview();
    }
    saveCards();
    refreshAll();
    // 서버 모드: 저장될 때까지 '…중', 저장되면 '숨겼어요', 못 하면 그렇다고 (저장 전에는 받는 사람에게 예전 내용이 보이므로)
    const named = josa(VISIBILITY_LABELS[key], '을', '를');
    statusAfterSave(document.getElementById('privacyStatus'), card,
      named + (box.checked ? ' 공개하는 중이에요…' : ' 숨기는 중이에요…'),
      named + (box.checked ? ' 공개해요.' : ' 숨겼어요.') + (API.isServer() ? ' 명함 주소와 QR은 그대로예요.' : ' 명함 주소와 QR이 새로 바뀌었어요.'));
  });
});

// 검색 노출 스위치 (검색·AI 노출 화면과 개인정보 화면에 하나씩, 결과는 각 스위치 아래 줄에)
[['searchToggle', 'searchStatus'], ['privacySearch', 'privacySearchStatus']].forEach(function (pair) {
  const box = document.getElementById(pair[0]);
  box.addEventListener('change', function () {
    const card = currentCard();
    if (!card) return;
    setSearchable(card, box.checked);
    saveCards();
    refreshAll();
    statusAfterSave(document.getElementById(pair[1]), card,
      box.checked ? '검색 노출을 켜는 중이에요…' : '검색 노출을 끄는 중이에요…',
      box.checked ? '검색 노출을 켰어요.' : '검색 노출을 껐어요.');
  });
});

// 내 데이터 내려받기 (JSON 파일) — 개인정보 화면과 계정 화면에 하나씩
//   데모 모드: 이 브라우저에 저장한 명함·기업 명단
//   서버 모드: 서버에 있는 내 정보 전부 (회원 정보, 명함, 기업 명단, 통계, 파일 목록 — API.exportUrl())
function exportMyData(button, status) {
  setStatus(status, '');
  if (!API.isServer()) {
    const data = {
      exportedAt: nowStamp(),
      note: '온라인 명함 데모에서 이 브라우저에 저장한 정보예요. 포트폴리오 파일 내용은 들어 있지 않아요.',
      cards: cards,
      company: company
    };
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), '온라인명함_내데이터_' + dateKey(new Date()) + '.json');
    setStatus(status, '내 데이터를 파일로 내려받았어요.');
    return;
  }
  const done = setBusy(button, '내려받는 중…');
  API.request('GET', API.exportUrl(), null).then(function (data) {
    done();
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), '온라인명함_내데이터_' + dateKey(new Date()) + '.json');
    setStatus(status, '내 데이터를 파일로 내려받았어요. 포트폴리오 파일은 내용 대신 목록만 들어 있어요.');
  }, function (error) {
    done();
    setStatus(status, '내려받지 못했어요. ' + errorText(error), true);
  });
}

document.getElementById('exportData').addEventListener('click', function (event) {
  exportMyData(event.currentTarget, document.getElementById('dataStatus'));
});

// 모든 데이터 지우기 (확인 창을 거침)
//   데모 모드: 이 브라우저의 명함·파일·기업 명단을 지움
//   서버 모드: 서버의 명함(파일·통계 포함)을 모두 지우고 기업 명함은 그만 씀. 계정은 남김 (탈퇴는 계정 화면)
document.getElementById('deleteAll').addEventListener('click', function () {
  const server = API.isServer();
  askConfirm(
    '모든 데이터를 지울까요?',
    server
      ? '명함 ' + cards.length + '장과 포트폴리오 파일·통계·동의 기록이 서버에서 지워지고, 기업 직원 명함은 더 이상 쓰지 않는 명함이 돼요. 나눠 준 주소와 QR도 열리지 않아요. 계정은 남아요. 되돌릴 수 없어요.'
      : '명함 ' + cards.length + '장, 포트폴리오 파일, 동의 기록, 기업 직원 명단이 이 브라우저에서 지워져요. 되돌릴 수 없어요.',
    '모두 지우기',
    server ? { busyText: '지우는 중…', run: deleteAllOnServer } : null
  ).then(function (ok) {
    if (!ok) return;
    cards = [];
    saveCards();
    if (!server) {
      try {
        localStorage.removeItem(COMPANY_KEY);
      } catch (error) {
        // 저장소가 막힌 경우
      }
      clearFiles();
    }
    startNewCard(false);
    clearStash();                                        // 이 탭에 보관한 만들던 명함·변경도 함께 지움
    resetCompany();
    refreshAll();
    document.getElementById('dataStatus').textContent = '모든 데이터를 지웠어요.';
  });
});

// 서버 모드: 명함을 모두 지우고(saveCards가 DELETE를 보냄) 기업 명함도 그만 씀. 일부가 실패하면 서버에 남은 명함을 되돌림
function deleteAllOnServer() {
  const before = cards;
  let failure = null;
  cards = [];
  return saveCards().catch(function (error) {
    failure = error;
  }).then(settleSaves).then(function () {                // 하나가 실패해도 나머지 요청이 다 끝날 때까지 기다림
    if (failure) throw failure;
    return API.deleteCompany();
  }).catch(function (error) {
    cards = before.filter(function (card) {
      return savedJson.has(card.id);                     // 지우지 못해서 서버에 남은 명함
    });
    refreshAll();
    updateSaveBar();
    throw error;                                         // 확인 창이 이유를 보여 줌
  });
}


// ===== 12. 기업 일괄 등록 =====
// 제안서의 8단계 중 화면에서 하는 부분:
// 회사 템플릿 → 명단 올리기·열 자동 매핑 → 검증·미리보기 → 일괄 생성·직원 안내·변동 관리
//   데모 모드: 직원 명함 주소는 view.html#정보, 결과는 localStorage(onlineCompany)에 저장
//   서버 모드: 서버(API.saveCompany)가 직원마다 바뀌지 않는 주소(/c/주소)를 만들고, 명단에서 빠진 직원의 명함은 '사용하지 않는 명함'으로 바꿈
const COMPANY_KEY = 'onlineCompany';  // 마지막으로 만든 기업 명함을 저장할 때 쓰는 이름 (데모 모드)
const CO_FIELDS = [                   // 명단에서 찾을 열: 열 이름에 이 낱말이 있으면 자동으로 맞춤
  { key: 'name', aliases: ['이름', '성명', '직원명', 'name'] },
  { key: 'title', aliases: ['직함', '직책', '직급', 'title', 'position'] },
  { key: 'dept', aliases: ['부서', '팀', '소속', 'department', 'dept', 'team'] },
  { key: 'phone', aliases: ['휴대폰', '휴대전화', '핸드폰', '전화', '연락처', 'phone', 'mobile'] },
  { key: 'email', aliases: ['이메일', '메일', 'email', 'e-mail'] }
];
// 예시 명단 (제안서 그림처럼 휴대폰 형식 오류 1명, 이메일 중복 1명이 섞여 있음)
const SAMPLE_CSV = [
  '이름,직함,부서,휴대폰,이메일',
  '홍길동,팀장,영업팀,010-0000-0001,hong@example.com',
  '김영희,매니저,디자인팀,010-0000-0002,kim@example.com',
  '이철수,사원,개발팀,010-000-03,lee@example.com',
  '박민준,선임,개발팀,010-0000-0004,park@example.com',
  '최서연,디자이너,디자인팀,010-0000-0005,choi@example.com',
  '정하늘,사원,영업팀,010-0000-0006,jung@example.com',
  '강지우,팀장,개발팀,010-0000-0007,kang@example.com',
  '윤도현,매니저,마케팅팀,010-0000-0008,yoon@example.com',
  '임수아,사원,마케팅팀,010-0000-0009,lim@example.com',
  '한예린,사원,디자인팀,010-0000-0010,kim@example.com'
].join('\n');
const DEFAULT_MESSAGE = '{이름}님, {회사} 온라인 명함이 만들어졌어요.\n아래 주소에서 내 명함을 확인하고 QR로 나눠 주세요.\n{주소}';

let company = null;  // 만든 기업 명함 { info, employees, inactive, generatedAt, message }
let coInfo = null;   // 1단계에서 정한 회사 정보 { name, intro, template, locks, searchable }
let coTable = null;  // 올린 명단 { fileName, headers: 열 이름들, rows: 줄마다 칸 배열 }
let coResult = [];   // 검증 결과
let coLinks = {};    // 서버 모드: 직원 열쇠(personKey) → { slug, active } (서버가 정해 준 직원 명함 주소)

const coForm = document.getElementById('coForm');
const coName = document.getElementById('coName');
const coIntro = document.getElementById('coIntro');
const coFile = document.getElementById('coFile');
const coFileError = document.getElementById('coFileError');
const coMapping = document.getElementById('coMapping');
const coCheck = document.getElementById('coCheck');
const coGenerate = document.getElementById('coGenerate');
const coMessage = document.getElementById('coMessage');
const coReuse = document.getElementById('coReuse');
const coStepItems = document.querySelectorAll('.company-steps li');
const coPanels = document.querySelectorAll('[data-cpanel]');

function goCompanyStep(next, moveFocus) {
  coPanels.forEach(function (panel) {
    panel.hidden = panel.dataset.cpanel !== next;
  });
  document.getElementById('coGenerateError').textContent = ''; // 단계를 옮기면 지난 실패 안내는 지움
  const now = Number(next);
  coStepItems.forEach(function (item) {
    const n = Number(item.dataset.cstep);
    item.classList.toggle('current', n === now);
    item.classList.toggle('done', n < now);
    if (n === now) {
      item.setAttribute('aria-current', 'step');
    } else {
      item.removeAttribute('aria-current');
    }
  });
  if (moveFocus) {
    document.querySelector('[data-cpanel="' + next + '"] .panel-title').focus();
  }
}

document.querySelectorAll('[data-cgo]').forEach(function (button) {
  button.addEventListener('click', function () {
    goCompanyStep(button.dataset.cgo, true);
  });
});

// ----- 1단계: 회사 템플릿 -----
coForm.addEventListener('submit', function (event) {
  event.preventDefault();
  const name = coName.value.trim();
  setError(coName, name === '' ? '회사 이름을 입력해 주세요.' : '');
  if (name === '') {
    focusField(coName);
    return;
  }
  coInfo = {
    name: name,
    intro: coIntro.value.trim(),
    template: coForm.querySelector('input[name="coTemplate"]:checked').value,
    locks: Array.from(coForm.querySelectorAll('input[name="coLock"]:checked')).map(function (box) {
      return box.value;
    }),
    searchable: document.getElementById('coSearchable').checked // 직원에게 동의를 받았다고 회사가 표시한 경우만 true
  };
  goCompanyStep('2', true);
});

coName.addEventListener('input', function () {
  if (coName.value.trim() !== '') setError(coName, '');
});

// ----- 2단계: 명단 올리기 -----
// CSV 글자를 표(2차원 배열)로: 따옴표("…") 안의 쉼표·줄바꿈도 한 칸으로 읽음
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {   // "" 는 따옴표 글자 하나
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;                          // 따옴표 칸 끝
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;                             // 따옴표 칸 시작
    } else if (ch === ',') {
      row.push(cell);                            // 다음 칸으로
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++; // 윈도우 줄바꿈(\r\n)은 한 번으로
      row.push(cell);
      rows.push(row);                            // 다음 줄로
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter(function (cells) {          // 빈 줄은 뺌
    return cells.some(function (value) {
      return value.trim() !== '';
    });
  });
}

// CSV 파일 읽기: UTF-8로 읽어 보고, 깨지면 한글 엑셀이 쓰는 EUC-KR로 다시 읽음
function readCsvFile(file) {
  coFileError.textContent = '';
  if (!/\.csv$/i.test(file.name)) {
    coFileError.textContent = josa('‘' + file.name + '’', '은', '는') + ' CSV 파일이 아니에요. 엑셀은 ‘다른 이름으로 저장 → CSV’로 바꿔서 올려 주세요.';
    return;
  }
  file.arrayBuffer().then(function (buffer) {
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch (error) {
      text = new TextDecoder('euc-kr').decode(buffer);
    }
    loadCsvText(text, file.name);
  });
}

function loadCsvText(text, fileName) {
  const rows = parseCsv(text.replace(/^﻿/, '')); // 맨 앞 BOM(엑셀이 붙이는 표시) 제거
  let message = '';
  if (rows.length < 2) {
    message = '직원 정보가 없어요. 첫 줄은 열 이름, 둘째 줄부터 직원을 한 줄에 한 명씩 넣어 주세요.';
  } else if (rows.length > 501) {
    message = '한 번에 500명까지 올릴 수 있어요. 명단을 나눠서 올려 주세요.';
  }
  if (message) {
    coFileError.textContent = message;
    coMapping.hidden = true;
    coCheck.disabled = true;
    return;
  }
  coTable = {
    fileName: fileName,
    headers: rows[0].map(function (header) {
      return header.trim();
    }),
    rows: rows.slice(1)
  };
  renderMapping();
}

// 열 이름으로 어떤 칸인지 알아맞힘 (못 찾으면 -1)
function guessColumn(field, headers, used) {
  return headers.findIndex(function (header, index) {
    const name = header.toLowerCase().replace(/\s/g, '');
    return !used.includes(index) && field.aliases.some(function (alias) {
      return name.includes(alias);
    });
  });
}

// 열 자동 매핑: 칸마다 고르는 칸(select)을 채우고 알아맞힌 열을 골라 둠
function renderMapping() {
  const used = [];
  CO_FIELDS.forEach(function (field) {
    const select = document.getElementById('coMap-' + field.key);
    select.replaceChildren();
    el(select, 'option', '', '(없음)').value = '-1';
    coTable.headers.forEach(function (header, index) {
      el(select, 'option', '', header || '열 ' + (index + 1)).value = String(index);
    });
    const guess = guessColumn(field, coTable.headers, used);
    if (guess >= 0) used.push(guess);                    // 한 열을 두 칸에 쓰지 않게
    select.value = String(guess);
  });
  setError(document.getElementById('coMap-name'), '');
  document.getElementById('coMapInfo').textContent = '‘' + coTable.fileName + '’에서 직원 ' +
    coTable.rows.length + '명을 읽었어요. 열 이름을 보고 자동으로 맞췄어요. 틀린 칸이 있으면 바꿔 주세요.';
  coMapping.hidden = false;
  coCheck.disabled = false;
}

document.getElementById('coPick').addEventListener('click', function () {
  coFile.click();
});

coFile.addEventListener('change', function () {
  if (coFile.files[0]) readCsvFile(coFile.files[0]);
  coFile.value = '';
});

setupDropzone(document.getElementById('coDrop'), function (files) {
  if (files[0]) readCsvFile(files[0]);
});

document.getElementById('coSample').addEventListener('click', function () {
  coFileError.textContent = '';
  loadCsvText(SAMPLE_CSV, '직원명단_예시.csv');
});

document.getElementById('coSampleDownload').addEventListener('click', function () {
  // BOM을 붙여야 엑셀에서 열어도 한글이 깨지지 않음
  downloadBlob(new Blob(['﻿' + SAMPLE_CSV], { type: 'text/csv;charset=utf-8' }), '직원명단_예시.csv');
});

// 지난번에 만든 명단을 그대로 다시 쓰기 (템플릿만 바꿀 때)
function updateReuseButton() {
  coReuse.hidden = !(company && company.employees.length > 0);
  if (!coReuse.hidden) coReuse.textContent = '지난 명단 그대로 쓰기 (' + company.employees.length + '명)';
}

coReuse.addEventListener('click', function () {
  coFileError.textContent = '';
  coTable = {
    fileName: '지난 명단',
    headers: ['이름', '직함', '부서', '휴대폰', '이메일'],
    rows: company.employees.map(function (person) {
      return [person.name, person.title, person.dept, person.phone, person.email];
    })
  };
  renderMapping();
});

// ----- 3단계: 검증·미리보기 -----
// 같은 사람인지 알아보는 열쇠: 이메일, 없으면 이름+번호
function personKey(person) {
  return person.email ? person.email.toLowerCase() : person.name + '|' + person.phone.replace(/[^0-9]/g, '');
}

// 줄마다 검사: 이름 없음, 형식 오류, 중복
function validateRows(map) {
  const seenEmail = [];
  const seenPhone = [];
  const seenKeys = [];   // 같은 사람 열쇠(personKey): 이메일·번호가 모두 없고 이름이 같으면 누가 누군지 알 수 없음
  return coTable.rows.map(function (cells, index) {
    const person = {};
    CO_FIELDS.forEach(function (field) {
      person[field.key] = map[field.key] >= 0 ? String(cells[map[field.key]] || '').trim() : '';
    });
    const problems = [];
    const bad = {};
    let status = 'ok';
    if (person.name === '') {
      problems.push('이름 없음');
      bad.name = true;
      status = 'error';
    }
    if (person.phone !== '' && !isPhone(person.phone)) {
      problems.push('휴대폰 형식 오류');
      bad.phone = true;
      status = 'error';
    }
    if (person.email !== '' && !isEmail(person.email)) {
      problems.push('이메일 형식 오류');
      bad.email = true;
      status = 'error';
    }
    const emailKey = person.email.toLowerCase();
    const phoneKey = person.phone.replace(/[^0-9]/g, '');
    if (status === 'ok' && emailKey && seenEmail.includes(emailKey)) {
      problems.push('이메일 중복');
      bad.email = true;
      status = 'dup';
    }
    if (status === 'ok' && phoneKey && seenPhone.includes(phoneKey)) {
      problems.push('휴대폰 중복');
      bad.phone = true;
      status = 'dup';
    }
    if (status === 'ok' && seenKeys.includes(personKey(person))) {
      problems.push('이름 중복 (연락처 없음)');     // 명단을 다시 올렸을 때 누구의 명함인지 구분할 수 없어서 뺌
      bad.name = true;
      status = 'dup';
    }
    if (emailKey) seenEmail.push(emailKey);
    if (phoneKey) seenPhone.push(phoneKey);
    if (status === 'ok') seenKeys.push(personKey(person));
    return { line: index + 2, person: person, status: status, problems: problems, bad: bad }; // line: CSV에서 몇 번째 줄인지 (첫 줄은 열 이름)
  });
}

// 지난 명단과 비교: 새로 온 사람, 정보가 바뀐 사람, 빠진 사람(퇴사)
function diffPeople(before, after) {
  const result = { added: 0, changed: 0, removed: [] };
  after.forEach(function (person) {
    const old = before.find(function (item) {
      return personKey(item) === personKey(person);
    });
    if (!old) {
      result.added++;
    } else if (['name', 'title', 'dept', 'phone'].some(function (key) {
      return old[key] !== person[key];
    })) {
      result.changed++;
    }
  });
  before.forEach(function (person) {
    const stays = after.some(function (item) {
      return personKey(item) === personKey(person);
    });
    if (!stays) result.removed.push(person);
  });
  return result;
}

coCheck.addEventListener('click', function () {
  const map = {};
  CO_FIELDS.forEach(function (field) {
    map[field.key] = Number(document.getElementById('coMap-' + field.key).value);
  });
  if (!coInfo) {                         // 회사 템플릿을 아직 정하지 않았으면 1단계부터
    goCompanyStep('1', true);
    return;
  }
  const nameSelect = document.getElementById('coMap-name');
  setError(nameSelect, map.name < 0 ? '이름이 들어 있는 열을 골라 주세요.' : '');
  if (map.name < 0) {
    focusField(nameSelect);
    return;
  }
  coResult = validateRows(map);
  renderCheck();
  goCompanyStep('3', true);
});

function renderCheck() {
  const okRows = coResult.filter(function (row) {
    return row.status === 'ok';
  });

  // 요약: 정상 n명, 문제 종류별 n명 (아이콘 + 글자)
  const summary = document.getElementById('coSummary');
  summary.replaceChildren();
  const okChip = el(summary, 'li', 'chip-ok');
  icon(okChip, 'fa-solid fa-circle-check');
  okChip.append('정상 ' + okRows.length + '명');
  const counts = {};
  coResult.forEach(function (row) {
    row.problems.forEach(function (problem) {
      counts[problem] = (counts[problem] || 0) + 1;
    });
  });
  Object.keys(counts).forEach(function (problem) {
    const dup = problem.includes('중복');
    const chip = el(summary, 'li', dup ? 'chip-dup' : 'chip-error');
    icon(chip, dup ? 'fa-solid fa-clone' : 'fa-solid fa-circle-exclamation');
    chip.append(problem + ' ' + counts[problem] + '명');
  });

  // 변동 관리: 지난번에 만든 명단과 비교 (빠지는 사람은 이름까지 알려 줌)
  const diffBox = document.getElementById('coDiff');
  const before = company && company.employees.length > 0 ? company.employees : null;
  diffBox.hidden = !before;
  if (before) {
    const diff = diffPeople(before, okRows.map(function (row) {
      return row.person;
    }));
    diffBox.replaceChildren();
    icon(diffBox, 'fa-solid fa-code-compare');
    const text = el(diffBox, 'div', 'diff-text');
    el(text, 'p', '', '지난 명단(' + company.generatedAt + ')과 비교하면 새로 들어온 사람 ' + diff.added + '명, 정보가 바뀐 사람 ' +
      diff.changed + '명, 명단에서 빠진 사람 ' + diff.removed.length + '명이에요.');
    if (diff.removed.length > 0) {
      el(text, 'p', 'diff-removed', '빠지는 사람: ' + diff.removed.map(function (person) {
        return person.name + (person.dept ? '(' + person.dept + ')' : '');
      }).join(', ') + ' — 이 명함은 ‘사용하지 않는 명함’으로 바뀌어요.');
    }
  }

  // 표: 이름 바로 옆에 상태, 문제가 있는 줄은 색·아이콘·글자로 (색만으로 알리지 않음)
  // 휴대폰에서는 줄마다 카드처럼 쌓이고, .cell-label(칸 이름)이 보임 (화면 낭독기는 표 머리글로 읽으므로 숨김)
  const body = document.getElementById('coCheckBody');
  body.replaceChildren();
  coResult.forEach(function (row) {
    const tr = el(body, 'tr', row.status === 'ok' ? '' : row.status === 'dup' ? 'row-dup' : 'row-error');
    tr.setAttribute('role', 'row');
    const name = tableCell(tr, 'th', '', row.bad.name);
    name.setAttribute('scope', 'row');
    if (row.bad.name) icon(name, 'fa-solid fa-circle-exclamation');
    name.append(row.person.name || '(비어 있음)');
    const tag = before && row.status === 'ok' ? personChange(before, row.person) : '';
    if (tag) el(name, 'span', 'row-tag', tag);         // 다시 올릴 때: 새로 추가 / 정보 바뀜

    const statusCell = tableCell(tr, 'td', '');          // 아이콘 + '정상'/'휴대폰 형식 오류'만으로 뜻이 보여서 칸 이름은 생략
    const status = el(statusCell, 'span', row.status === 'ok' ? 'status-ok' : row.status === 'dup' ? 'status-dup' : 'status-error');
    icon(status, row.status === 'ok' ? 'fa-solid fa-check' : 'fa-solid fa-circle-exclamation');
    status.append(row.status === 'ok' ? '정상' : row.problems.join(', '));

    [['title', '직함'], ['dept', '부서'], ['phone', '휴대폰'], ['email', '이메일']].forEach(function (pair) {
      const cell = tableCell(tr, 'td', pair[1], row.bad[pair[0]]);
      if (pair[0] === 'phone' || pair[0] === 'email') cell.classList.add('cell-wide'); // 휴대폰 화면에서 번호·이메일이 끊기지 않게 한 줄을 다 씀
      if (row.bad[pair[0]]) icon(cell, 'fa-solid fa-circle-exclamation');
      cell.append(row.person[pair[0]] || (row.bad[pair[0]] ? '(비어 있음)' : '-'));
    });
    tableCell(tr, 'td', '줄').append(String(row.line)); // CSV에서 몇 번째 줄인지 (첫 줄은 열 이름)
  });

  coGenerate.disabled = okRows.length === 0;
  coGenerate.textContent = okRows.length > 0 ? '정상 ' + okRows.length + '명 명함 만들기' : '만들 수 있는 직원이 없어요';
}

// 표의 칸 하나 (휴대폰에서 보이는 칸 이름 label을 앞에 붙임. isBad: 잘못된 칸이면 연빨강)
function tableCell(tr, tag, label, isBad) {
  const cell = el(tr, tag, isBad ? 'is-bad' : '');
  cell.setAttribute('role', tag === 'th' ? 'rowheader' : 'cell');
  if (label) el(cell, 'span', 'cell-label', label).setAttribute('aria-hidden', 'true');
  return cell;
}

// 지난 명단과 비교한 이 사람의 변화: '새로 추가' · '정보 바뀜' · '' (그대로)
function personChange(before, person) {
  const old = before.find(function (item) {
    return personKey(item) === personKey(person);
  });
  if (!old) return '새로 추가';
  return ['name', 'title', 'dept', 'phone'].some(function (key) {
    return old[key] !== person[key];
  }) ? '정보 바뀜' : '';
}

// ----- 4단계: 일괄 생성·직원 안내 -----
// 직원 한 명의 명함 정보 (회사 템플릿 + 명단의 한 줄). target: 어느 기업 명함 기준인지 (없으면 지금 것)
function employeeData(person, target) {
  const co = target || company;
  const info = co.info;
  const data = { template: info.template, name: person.name };
  const title = [person.dept, person.title].filter(Boolean).join(' '); // 예: '영업팀 팀장'
  if (title) data.title = title;
  data.company = info.name;
  if (info.intro) data.companyIntro = info.intro;      // 회사 소개는 직원 본인의 한 줄 소개(intro)가 아니라 따로 (renderCard가 회사 줄로 그림)
  if (person.phone) data.phone = person.phone;
  if (person.email) data.email = person.email;
  if (info.searchable !== true) data.searchable = false; // 직원은 검색 노출에 직접 동의하지 않았으므로 기본은 '수집하지 마세요'
  data.updatedAt = co.generatedAt;
  return data;
}

// 직원 명함 주소 (src: 'qr'이면 QR용 — 서버 모드에서 QR로 연 횟수를 따로 셈)
//   서버 모드: 서버가 정해 준 바뀌지 않는 주소 (없으면 '')
//   데모 모드: view.html# 뒤에 직원 정보를 넣은 주소
function employeeUrl(person, src) {
  if (API.isServer()) {
    const link = coLinks[personKey(person)];
    return link ? API.cardUrl(link.slug, src) : '';
  }
  const page = new URL('view.html', location.href);
  page.hash = encodeCard(employeeData(person));
  return page.href;
}

// 서버가 돌려준 직원 명함 목록 [{ key, slug, url, active }] → 열쇠별 주소
function linksFrom(list) {
  const links = {};
  (Array.isArray(list) ? list : []).forEach(function (item) {
    if (item && item.key && item.slug) links[item.key] = { slug: item.slug, active: item.active !== false };
  });
  return links;
}

// 서버에 보낼 직원 명단: [{ key: 같은 사람 열쇠, public: 그 직원 명함의 공개 정보 }]
function companyPeople(target) {
  return target.employees.map(function (person) {
    return { key: personKey(person), public: employeeData(person, target) };
  });
}

coGenerate.addEventListener('click', function () {
  const people = coResult.filter(function (row) {
    return row.status === 'ok';
  }).map(function (row) {
    return row.person;
  });
  const removed = company ? diffPeople(company.employees, people).removed : [];
  const oldInactive = company ? company.inactive : [];
  const next = {
    info: coInfo || company.info,
    employees: people,
    // 비활성: 예전에 빠진 사람 중 다시 들어오지 않은 사람 + 이번에 빠진 사람
    inactive: oldInactive.filter(function (person) {
      return !people.some(function (item) {
        return personKey(item) === personKey(person);
      });
    }).concat(removed.map(function (person) {
      return Object.assign({}, person, { at: today() });
    })),
    generatedAt: today(),
    message: company && company.message ? company.message : DEFAULT_MESSAGE
  };
  if (!API.isServer()) {
    company = next;
    writeJson(COMPANY_KEY, company);
    showCompanyResult();
    return;
  }

  // 서버 모드: 서버가 직원 명함 주소를 다 만들 때까지 버튼을 '만드는 중…'으로 (실패하면 3단계에 남아 이유를 알려 줌)
  const errorBox = document.getElementById('coGenerateError');
  errorBox.textContent = '';
  const done = setBusy(coGenerate, '명함 만드는 중…');
  API.saveCompany(next, companyPeople(next)).then(function (result) {
    done();
    company = next;
    coLinks = linksFrom(result.cards);                 // 같은 사람은 명단을 다시 올려도 같은 주소
    showCompanyResult();
  }, function (error) {
    done();
    errorBox.textContent = '직원 명함을 만들지 못했어요. ' + errorText(error); // role="alert"
    coGenerate.focus();
  });
});

// 만든 결과(4단계) 보여 주기
function showCompanyResult() {
  renderCompanyResult();
  renderDataSummary();
  updateReuseButton();
  goCompanyStep('4', true);
  setStatus(document.getElementById('coStatus'), '직원 ' + company.employees.length + '명의 명함을 만들었어요.');
}

// 기업 명함 모두 정리하기 (확인 창을 거침)
//   서버 모드: 회사 정보를 지우고 직원 명함은 '사용하지 않는 명함'으로 (API.deleteCompany)
//   데모 모드: 이 브라우저에 저장한 기업 명함을 지움
document.getElementById('coRemove').addEventListener('click', function () {
  if (!company) return;
  const server = API.isServer();
  askConfirm(
    '기업 명함을 모두 정리할까요?',
    server
      ? '직원 ' + company.employees.length + '명의 명함 주소와 QR을 열면 ‘더 이상 사용하지 않는 명함’ 안내만 보여요. 회사 템플릿과 명단도 지워져요. 되돌릴 수 없어요.'
      : '이 브라우저에 저장한 회사 템플릿과 직원 명단이 지워져요. 되돌릴 수 없어요.',
    '정리하기',
    server ? { busyText: '정리하는 중…', run: function () { return API.deleteCompany(); } } : null
  ).then(function (ok) {
    if (!ok) return;
    if (!server) {
      try {
        localStorage.removeItem(COMPANY_KEY);
      } catch (error) {
        // 저장소가 막힌 경우
      }
    }
    resetCompany();
    renderDataSummary();
    document.querySelector('[data-cpanel="1"] .panel-title').focus(); // 1단계(회사 템플릿) 제목으로
  });
});

// 안내 문구의 {이름}·{회사}·{주소}를 바꿔 넣음
function fillMessage(person, url) {
  return (coMessage.value || DEFAULT_MESSAGE)
    .split('{이름}').join(person.name)
    .split('{회사}').join(company.info.name)
    .split('{주소}').join(url);
}

// 표의 '메일' 링크: 안내 문구로 메일 쓰기 창을 엶
function updateMailLinks() {
  document.querySelectorAll('.co-mail').forEach(function (link) {
    const person = company.employees[Number(link.dataset.index)];
    const subject = company.info.name + ' 온라인 명함이 만들어졌어요';
    link.href = 'mailto:' + person.email + '?subject=' + encodeURIComponent(subject) +
      '&body=' + encodeURIComponent(fillMessage(person, employeeUrl(person)));
  });
}

// 직원 QR을 PNG 파일로 내려받기
function downloadQrImage(text, fileName) {
  const canvas = document.createElement('canvas');
  const status = document.getElementById('coStatus');
  if (!drawQr(canvas, text)) {
    status.textContent = 'QR 코드를 만들지 못했어요. 인터넷 연결을 확인해 주세요.';
    return;
  }
  canvas.toBlob(function (blob) {
    downloadBlob(blob, fileName);
  });
  status.textContent = fileName + ' 파일을 내려받았어요.';
}

function renderCompanyResult() {
  if (!company) return;
  const info = company.info;
  // 다시 와서 봐도 어색하지 않은 제목: '하늘상사 직원 명함 8장' (만든 직후의 알림은 #coStatus가 읽어 줌)
  document.getElementById('coDoneTitle').textContent = info.name + ' 직원 명함 ' + company.employees.length + '장';
  document.getElementById('coDoneDesc').textContent = (TEMPLATE_NAMES[info.template] || '기본') + ' 템플릿 · 검색 노출 ' +
    (info.searchable === true ? '켜짐' : '꺼짐') + ' · 마지막으로 만든 날 ' + company.generatedAt;

  // 숫자 요약
  const depts = {};
  company.employees.forEach(function (person) {
    const dept = person.dept || '부서 없음';
    depts[dept] = (depts[dept] || 0) + 1;
  });
  const kpis = document.getElementById('coKpis');
  kpis.replaceChildren();
  [
    ['전체 직원', formatNumber(company.employees.length), '명'],
    ['부서', String(Object.keys(depts).length), '개'],
    ['쓰지 않는 명함', String(company.inactive.length), '장'],
    ['마지막으로 만든 날', company.generatedAt, '']
  ].forEach(function (item) {
    const tile = el(kpis, 'li', 'kpi');
    el(tile, 'p', 'kpi-label', item[0]);
    const value = el(tile, 'p', 'kpi-value', item[1]);
    if (item[2]) el(value, 'span', 'kpi-unit', item[2]);
  });

  // 부서별 인원: 많은 순서로 5개, 나머지는 '기타'로 묶음
  let deptItems = sortByValue(Object.keys(depts).map(function (dept) {
    return { label: dept, value: depts[dept] };
  }));
  if (deptItems.length > 6) {
    const rest = deptItems.slice(5).reduce(function (sum, item) {
      return sum + item.value;
    }, 0);
    deptItems = deptItems.slice(0, 5).concat([{ label: '기타', value: rest }]);
  }
  renderRankList(document.getElementById('coDepts'), deptItems, '명');

  // 직원별 명함 표
  const body = document.getElementById('coEmployees');
  body.replaceChildren();
  company.employees.forEach(function (person, index) {
    const url = employeeUrl(person);
    const tr = el(body, 'tr');
    tr.setAttribute('role', 'row');
    tableCell(tr, 'th').append(person.name);
    tr.lastChild.setAttribute('scope', 'row');
    tableCell(tr, 'td', '').append([person.dept, person.title].filter(Boolean).join(' · ') || '-'); // 이름 옆이라 칸 이름 없이도 뜻이 보임

    if (!url) {                                          // 서버 모드인데 주소가 없음 (명단을 다시 만들면 생김)
      tableCell(tr, 'td', '명함').append('주소 없음');
      tableCell(tr, 'td', 'QR').append('-');
    } else {
      const open = el(tableCell(tr, 'td', '명함'), 'a', '', '열기');
      open.href = url;
      open.target = '_blank';
      open.rel = 'noopener';
      open.setAttribute('aria-label', person.name + ' 명함 열기 (새 창)');

      const qrButton = el(tableCell(tr, 'td', ''), 'button', 'link-btn', 'QR 저장'); // 버튼 글자에 'QR'이 있어서 칸 이름은 생략
      qrButton.type = 'button';
      qrButton.setAttribute('aria-label', person.name + ' QR 저장');
      qrButton.addEventListener('click', function () {
        downloadQrImage(employeeUrl(person, 'qr'), safeFileName(person.name) + '_명함_QR.png'); // QR에는 ?src=qr (서버 모드)
      });
    }

    const mailCell = tableCell(tr, 'td', '안내');
    if (isEmail(person.email)) {
      const mail = el(mailCell, 'a', 'co-mail', '메일');
      mail.dataset.index = String(index);
      mail.setAttribute('aria-label', person.name + '에게 안내 메일 쓰기');
    } else {
      mailCell.append('이메일 없음');
    }
  });
  coMessage.value = company.message || DEFAULT_MESSAGE;
  updateMailLinks();

  // 비활성 명함 (명단에서 빠진 사람)
  document.getElementById('coInactiveBox').hidden = company.inactive.length === 0;
  const inactiveList = document.getElementById('coInactive');
  inactiveList.replaceChildren();
  company.inactive.forEach(function (person) {
    el(inactiveList, 'li', '', person.name + (person.dept ? ' · ' + person.dept : '') + ' (' + person.at + ' 명단에서 빠짐)');
  });
}

// 안내 문구를 고치면 메일 링크에 바로 반영하고 저장
//   데모 모드: 칠 때마다 localStorage에 저장
//   서버 모드: 다 고치고 칸을 떠날 때(change) 서버에 한 번 저장 (기업 명함 정보와 함께 저장되므로 칠 때마다 보내지 않음)
coMessage.addEventListener('input', function () {
  if (!company) return;
  company.message = coMessage.value;
  if (!API.isServer()) writeJson(COMPANY_KEY, company);
  updateMailLinks();
});

coMessage.addEventListener('change', function () {
  if (!company || !API.isServer()) return;
  const status = document.getElementById('coStatus');
  setStatus(status, '안내 문구를 저장하는 중…');
  API.saveCompany(company, companyPeople(company)).then(function (result) {
    coLinks = linksFrom(result.cards);
    setStatus(status, '안내 문구를 저장했어요.');
  }, function (error) {
    setStatus(status, '안내 문구를 저장하지 못했어요. ' + errorText(error), true);
  });
});

// 주소 목록 CSV: 직원 안내를 메일 프로그램이나 문자로 일괄 발송할 때 씀
function csvCell(value) {
  let text = String(value === undefined || value === null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text) && !isPhone(text)) text = "'" + text; // 엑셀이 수식으로 실행하지 않게
  return '"' + text.replace(/"/g, '""') + '"';
}

document.getElementById('coExport').addEventListener('click', function () {
  if (!company) return;
  const lines = [['이름', '부서', '직함', '휴대폰', '이메일', '명함 주소'].map(csvCell).join(',')];
  company.employees.forEach(function (person) {
    lines.push([person.name, person.dept, person.title, person.phone, person.email, employeeUrl(person)].map(csvCell).join(','));
  });
  downloadBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), safeFileName(company.info.name) + '_직원명함_주소.csv');
  document.getElementById('coStatus').textContent = '주소 목록을 CSV 파일로 내려받았어요.';
});

// 저장해 둔 기업 명함이 있으면 결과 화면부터
//   saved: 기업 명함 정보 (데모 모드: localStorage, 서버 모드: API.getCompany()의 company)
//   links: 서버 모드의 직원 명함 주소 (linksFrom으로 만든 것)
function initCompany(saved, links) {
  if (!(saved && saved.info && Array.isArray(saved.employees))) {
    resetCompany();
    return;
  }
  company = saved;
  coLinks = links || {};
  if (!Array.isArray(company.inactive)) company.inactive = [];
  coInfo = company.info;
  coName.value = coInfo.name || '';
  coIntro.value = coInfo.intro || '';
  coForm.querySelectorAll('input[name="coTemplate"]').forEach(function (input) {
    input.checked = input.value === coInfo.template;
  });
  coForm.querySelectorAll('input[name="coLock"]').forEach(function (box) {
    box.checked = (coInfo.locks || []).includes(box.value);
  });
  document.getElementById('coSearchable').checked = coInfo.searchable === true;
  renderCompanyResult();
  updateReuseButton();
  goCompanyStep('4', false);
}

function resetCompany() {
  company = null;
  coInfo = null;
  coTable = null;
  coResult = [];
  coLinks = {};
  coForm.reset();                // 입력칸·템플릿·잠금 항목·검색 노출을 처음 상태로
  coMapping.hidden = true;
  coCheck.disabled = true;
  coFileError.textContent = '';
  updateReuseButton();
  goCompanyStep('1', false);
}


// ===== 13. 계정 =====
// 서버 모드: 이름·이메일·비밀번호 바꾸기, 소식 받기(선택 동의), 내 데이터 내려받기, 로그아웃, 회원 탈퇴
// 데모 모드: 계정이 없어서(test/test 연습 계정) 안내만 보여 준다 (card.html의 data-mode="local")
const acName = document.getElementById('acName');
const acMarketing = document.getElementById('acMarketing');
const pwCurrent = document.getElementById('pwCurrent');
const pwNew = document.getElementById('pwNew');
const pwConfirm = document.getElementById('pwConfirm');
let pwTried = false;     // '비밀번호 바꾸기'를 한 번이라도 눌렀는지 (그 뒤로는 칠 때마다 오류 문구를 갱신)
let dialogBusy = false;  // 탈퇴·이메일 바꾸기 창에서 서버에 요청하는 중 (그동안 Esc로 닫히지 않게)

// 내 정보: 이름 첫 글자, 이름, 이메일 (메뉴 바와 휴대폰 '전체 메뉴' 창에 하나씩, 데모 모드는 연습 계정)
function renderUserChip() {
  const user = API.isServer() ? API.user : null;
  const name = user ? user.name : '데모 계정';
  const email = user ? user.email : '아이디 test';
  document.querySelectorAll('[data-user-avatar]').forEach(function (node) {
    node.textContent = user ? initialOf(user.name) : 'T';
  });
  document.querySelectorAll('[data-user-name]').forEach(function (node) {
    node.textContent = name;
    node.title = name;                                   // 길어서 줄였을 때 마우스를 올리면 전체가 보이게
  });
  document.querySelectorAll('[data-user-email]').forEach(function (node) {
    node.textContent = email;
  });
}

// 계정 화면 채우기
function renderAccount() {
  renderUserChip();
  const user = API.isServer() ? API.user : null;
  if (!user) return;
  document.getElementById('acAvatar').textContent = initialOf(user.name);
  document.getElementById('acDisplayName').textContent = user.name;
  document.getElementById('acDisplayEmail').textContent = user.email;
  document.getElementById('acEmail').textContent = user.email;
  document.getElementById('acCreated').textContent = koreanDate(user.createdAt);
  document.querySelectorAll('[data-username]').forEach(function (input) {
    input.value = user.email;                                           // 비밀번호 관리자가 어느 계정인지 알게 (안 보임)
  });
  if (document.activeElement !== acName) acName.value = user.name;      // 고치는 중이면 덮어쓰지 않음
  updateNameSave();
  document.getElementById('acEmailChange').hidden = typeof API.changeEmail !== 'function'; // 서버가 이메일 바꾸기를 지원할 때만
  const hasMarketing = typeof user.marketing === 'boolean';               // 서버가 소식 받기 동의를 알려 줄 때만
  document.getElementById('marketingBox').hidden = !hasMarketing;
  if (hasMarketing) acMarketing.checked = user.marketing;
}

// ----- 이름 바꾸기 -----
document.getElementById('profileForm').addEventListener('submit', function (event) {
  event.preventDefault();
  const status = document.getElementById('profileStatus');
  const name = acName.value.trim();
  const problem = name === '' ? '이름을 입력해 주세요.' : Array.from(name).length > 20 ? '이름은 20자까지 입력할 수 있어요.' : '';
  setError(acName, problem);
  setStatus(status, '');
  if (problem) {
    focusField(acName);
    return;
  }
  if (name === API.user.name) {
    setStatus(status, '지금 쓰는 이름과 같아요.');
    return;
  }
  const done = setBusy(document.getElementById('acNameSave'), '저장 중…');
  API.updateAccount({ name: name }).then(function () {
    done();
    acName.value = API.user.name;
    renderAccount();                                     // 메뉴 바의 이름도 함께 바뀜
    setStatus(status, '이름을 바꿨어요.');
  }, function (error) {
    done();
    if (error.field === 'name') {
      setError(acName, error.message);
      focusField(acName);
    } else {
      setStatus(status, '이름을 바꾸지 못했어요. ' + errorText(error), true);
    }
  });
});

acName.addEventListener('input', function () {
  if (acName.value.trim() !== '') setError(acName, '');
  updateNameSave();
});

// 이름 '저장' 버튼은 지금 이름과 다르게 고쳤을 때만 누를 수 있음
function updateNameSave() {
  const save = document.getElementById('acNameSave');
  if (save.hasAttribute('aria-busy')) return;
  save.disabled = !API.user || acName.value.trim() === API.user.name;
}

// ----- 소식 받기 (선택 동의) -----
acMarketing.addEventListener('change', function () {
  const on = acMarketing.checked;
  const status = document.getElementById('marketingStatus');
  acMarketing.disabled = true;                           // 저장하는 동안 다시 못 바꾸게
  setStatus(status, '저장하는 중…');
  API.updateAccount({ marketing: on }).then(function (user) {
    acMarketing.disabled = false;
    if (user && user.marketing === on) {
      setStatus(status, on ? '새 기능·이벤트 소식을 이메일로 보내 드릴게요. 언제든 끌 수 있어요.' : '소식 받기를 껐어요.');
    } else {
      acMarketing.checked = !on;                         // 서버에 반영되지 않았으면 원래대로
      setStatus(status, '바꾸지 못했어요. 잠시 뒤에 다시 시도해 주세요.', true);
    }
    acMarketing.focus();
  }, function (error) {
    acMarketing.disabled = false;
    acMarketing.checked = !on;
    setStatus(status, '바꾸지 못했어요. ' + errorText(error), true);
    acMarketing.focus();
  });
});

// ----- 비밀번호 바꾸기 -----
// 새 비밀번호 규칙 (서버와 같음): 8~64자, 영문과 숫자를 모두 섞기
function passwordProblem(value) {
  if (value === '') return '새 비밀번호를 입력해 주세요.';
  if (value.length > 64) return '비밀번호는 64자까지 만들 수 있어요.';
  if (value.length < 8 || !/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return '영문과 숫자를 섞어 8자 이상으로 만들어 주세요.';
  return '';
}

// 입력값 검사: 문제가 있는 칸에 오류 문구 (moveFocus면 첫 번째로 잘못된 칸으로 이동)
function checkPasswordForm(moveFocus) {
  setError(pwCurrent, pwCurrent.value === '' ? '지금 비밀번호를 입력해 주세요.' : '');
  let problem = passwordProblem(pwNew.value);
  if (!problem && pwNew.value === pwCurrent.value) problem = '지금 비밀번호와 다른 비밀번호로 정해 주세요.';
  setError(pwNew, problem);
  setError(pwConfirm, pwConfirm.value === '' ? '새 비밀번호를 한 번 더 입력해 주세요.'
    : pwConfirm.value !== pwNew.value ? '새 비밀번호와 똑같이 입력해 주세요.' : '');
  const wrong = document.getElementById('passwordForm').querySelector('[aria-invalid="true"]');
  if (wrong && moveFocus) focusField(wrong);
  return wrong === null;
}

document.getElementById('passwordForm').addEventListener('input', function () {
  if (pwTried) checkPasswordForm(false);                 // 한 번 눌러 본 뒤로는 고치는 대로 오류 문구를 갱신
});

document.getElementById('passwordForm').addEventListener('submit', function (event) {
  event.preventDefault();
  const status = document.getElementById('passwordStatus');
  const formError = document.getElementById('passwordFormError');
  pwTried = true;
  setStatus(status, '');
  formError.textContent = '';
  if (!checkPasswordForm(true)) return;
  const done = setBusy(document.getElementById('pwSave'), '바꾸는 중…');
  API.changePassword(pwCurrent.value, pwNew.value).then(function () {
    done();
    pwTried = false;
    [pwCurrent, pwNew, pwConfirm].forEach(function (input) {
      input.value = '';
      setError(input, '');
    });
    setStatus(status, '비밀번호를 바꿨어요. 이 브라우저만 로그인이 유지되고, 다른 기기에서는 로그아웃됐어요.');
  }, function (error) {
    done();
    if (error.code === 'WRONG_PASSWORD' || error.field === 'currentPassword') {
      setError(pwCurrent, error.message);                // 지금 비밀번호가 틀림 (400이라 로그아웃되지 않음)
      focusField(pwCurrent);
    } else if (error.field === 'newPassword') {
      setError(pwNew, error.message);
      focusField(pwNew);
    } else {
      formError.textContent = '비밀번호를 바꾸지 못했어요. ' + errorText(error); // 횟수 제한·인터넷 끊김 등
    }
  });
});

// 비밀번호 보기: 세 칸의 글자를 보이게/숨기게
document.getElementById('pwShow').addEventListener('change', function (event) {
  const type = event.currentTarget.checked ? 'text' : 'password';
  [pwCurrent, pwNew, pwConfirm].forEach(function (input) {
    input.type = type;
  });
});

// ----- 내 데이터 내려받기 · 로그아웃 -----
document.getElementById('acExport').addEventListener('click', function (event) {
  exportMyData(event.currentTarget, document.getElementById('acExportStatus'));
});

// 로그아웃 버튼 (메뉴 바·계정 화면): 데모 모드는 로그인 화면으로 가기만, 서버 모드는 서버의 로그인 기록을 지우고 감
document.addEventListener('click', function (event) {
  const button = event.target.closest('[data-logout]');
  if (button) signOut(button);
});

function signOut(button) {
  function go() {
    clearStash();                                        // 로그아웃하기로 했으니 이 탭에 보관한 내용도 지움
    if (!API.isServer()) {
      leaving = true;
      location.href = 'index.html';                      // 데모 모드는 로그인 상태를 저장하지 않음
      return;
    }
    const done = setBusy(button, '로그아웃 중…');
    API.logout().then(function () {
      leaving = true;
      location.replace('index.html?reason=logout');      // 로그인 화면이 '로그아웃했어요'를 보여 줌 (뒤로 가기로 돌아오지 않게 replace)
    }, function (error) {
      done();
      showNote('로그아웃하지 못했어요. ' + errorText(error));
    });
  }
  if (!hasUnsaved() && !editorDirty()) {
    go();
    return;
  }
  askConfirm('저장하지 못한 내용이 있어요',
    hasUnsaved()
      ? '지금 로그아웃하면 서버에 저장하지 못한 변경과 만들던 명함이 사라져요. 그래도 로그아웃할까요?'
      : '지금 로그아웃하면 발행하지 않은 명함 입력 내용이 사라져요. 그래도 로그아웃할까요?',
    '로그아웃').then(function (ok) {
    if (ok) go();
  });
}

// ----- 창(dialog) 공용: 요청하는 동안에는 Esc로 닫히지 않게 -----
function openFormDialog(dialog, firstInput) {
  dialog.querySelectorAll('input:not([data-username])').forEach(function (input) {
    input.value = '';                                    // 지난번에 친 글자·오류 문구를 지움
    setError(input, '');
  });
  dialog.querySelectorAll('.dialog-error').forEach(function (box) {
    box.textContent = '';
  });
  dialog.showModal();
  firstInput.focus();                                    // 창이 열리면 첫 입력칸으로
}

['deleteAccountDialog', 'emailDialog'].forEach(function (id) {
  document.getElementById(id).addEventListener('cancel', function (event) {
    if (dialogBusy) event.preventDefault();
  });
});

// 요청하는 동안 창의 버튼 상태 → 되돌리는 함수
function dialogWorking(submit, cancel, text) {
  dialogBusy = true;
  cancel.disabled = true;
  const done = setBusy(submit, text);
  return function () {
    dialogBusy = false;
    cancel.disabled = false;
    done();
  };
}

// ----- 이메일 바꾸기 (서버에 API.changeEmail이 있을 때만 버튼이 보임) -----
const emailDialog = document.getElementById('emailDialog');
const emNew = document.getElementById('emNew');
const emPassword = document.getElementById('emPassword');

document.getElementById('acEmailChange').addEventListener('click', function () {
  openFormDialog(emailDialog, emNew);
});

document.getElementById('emCancel').addEventListener('click', function () {
  emailDialog.close();
});

document.getElementById('emailForm').addEventListener('submit', function (event) {
  event.preventDefault();
  const email = emNew.value.trim();
  setError(emNew, email === '' ? '새 이메일을 입력해 주세요.'
    : !isEmail(email) ? '이메일 형식이 올바르지 않아요. 예: name@example.com'
    : email.toLowerCase() === API.user.email ? '지금 쓰는 이메일과 같아요.' : '');
  setError(emPassword, emPassword.value === '' ? '비밀번호를 입력해 주세요.' : '');
  document.getElementById('emError').textContent = '';
  const wrong = emailDialog.querySelector('[aria-invalid="true"]');
  if (wrong) {
    wrong.focus();
    return;
  }
  const done = dialogWorking(document.getElementById('emSubmit'), document.getElementById('emCancel'), '바꾸는 중…');
  API.changeEmail(email, emPassword.value).then(function () {
    done();
    emailDialog.close();
    renderAccount();
    setStatus(document.getElementById('profileStatus'), '이메일을 바꿨어요. 다음부터 새 이메일(' + API.user.email + ')로 로그인해 주세요. 다른 기기에서는 로그아웃됐어요.');
    document.getElementById('acEmailChange').focus();
  }, function (error) {
    done();
    if (error.field === 'email' || error.code === 'EMAIL_TAKEN') {
      setError(emNew, error.message);
      emNew.focus();
    } else if (error.code === 'WRONG_PASSWORD' || error.field === 'password') {
      setError(emPassword, error.message);
      emPassword.focus();
    } else {
      document.getElementById('emError').textContent = '이메일을 바꾸지 못했어요. ' + errorText(error);
    }
  });
});

// ----- 회원 탈퇴 -----
const deleteAccountDialog = document.getElementById('deleteAccountDialog');
const daPassword = document.getElementById('daPassword');

// 지워지는 것 목록 (지금 숫자로)
function fillDeleteList() {
  const list = document.getElementById('daList');
  const files = cards.reduce(function (sum, card) {
    return sum + card.portfolio.filter(function (work) {
      return work.kind === 'file';
    }).length;
  }, 0);
  list.replaceChildren();
  [
    '명함 ' + cards.length + '장과 포트폴리오 파일 ' + files + '개',
    '명함 조회·클릭 통계',
    company ? '기업 직원 명함 ' + company.employees.length + '장과 회사 정보' : '기업 직원 명함과 회사 정보',
    '계정과 로그인 기록 (모든 기기에서 로그아웃돼요)',
    '이미 나눠 준 명함 주소와 QR (더 이상 열리지 않아요)'
  ].forEach(function (text) {
    el(list, 'li', '', text);
  });
}

document.getElementById('acDelete').addEventListener('click', function () {
  fillDeleteList();
  openFormDialog(deleteAccountDialog, daPassword);
});

document.getElementById('daCancel').addEventListener('click', function () {
  deleteAccountDialog.close();
});

document.getElementById('deleteAccountForm').addEventListener('submit', function (event) {
  event.preventDefault();
  const password = daPassword.value;
  setError(daPassword, password === '' ? '탈퇴하려면 비밀번호를 입력해 주세요.' : '');
  document.getElementById('daError').textContent = '';
  if (password === '') {
    daPassword.focus();
    return;
  }
  const done = dialogWorking(document.getElementById('daSubmit'), document.getElementById('daCancel'), '탈퇴하는 중…');
  API.deleteAccount(password).then(function () {
    leaving = true;                                      // 떠나기 전 경고를 띄우지 않게 (만들던 명함도 다시 보관하지 않음)
    clearStash();                                        // 탈퇴했으니 이 탭에 보관한 명함 내용도 지움
    location.replace('index.html?reason=deleted');
  }, function (error) {
    done();
    if (error.code === 'WRONG_PASSWORD' || error.field === 'password') {
      setError(daPassword, error.message);               // 비밀번호가 틀림 (400이라 로그아웃되지 않음)
      daPassword.select();
      daPassword.focus();
    } else {
      document.getElementById('daError').textContent = '탈퇴하지 못했어요. ' + errorText(error);
    }
  });
});


// ===== 14. 서버 연결: 로그인 만료 · 저장 표시줄 · 인터넷 끊김 =====
let leaving = false;     // 로그아웃·탈퇴처럼 일부러 페이지를 떠나는 중 (떠나기 전 경고를 띄우지 않음)
let sessionUserId = '';  // 지금 로그인한 사람의 id (로그인이 만료되면 API.user가 비므로 따로 기억, 데모 모드는 '')
const PENDING_KEY = 'onlineCardPending'; // sessionStorage: 로그인이 만료될 때 저장하지 못한 명함 변경

// 이 탭에 보관한 만들던 명함(DRAFT_KEY)과 저장하지 못한 변경(PENDING_KEY)을 지움
// 로그아웃·탈퇴·모든 데이터 지우기처럼 직접 버리기로 했을 때 (같이 쓰는 컴퓨터에 남지 않게)
let stashCleared = false;  // 로그인 만료 창에서 '이 탭에 남은 변경 지우기'를 눌렀는지 (그 뒤로는 다시 보관하지 않음)

function clearStash() {
  clearTimeout(draftTimer);
  removeSession(DRAFT_KEY);
  removeSession(PENDING_KEY);
}

// 처음 열 때: 쓸 수 없는 보관 내용은 바로 지움 (오래됐거나(2시간), 망가졌거나, 다른 사람(userId)의 것)
// userId가 null이면(아직 로그인 전) 오래된 것만 지움. 같은 사람의 것은 다시 로그인했을 때 불러오도록 남겨 둠
function dropStaleStash(userId) {
  [DRAFT_KEY, PENDING_KEY].forEach(function (key) {
    let raw = null;
    try {
      raw = sessionStorage.getItem(key);
    } catch (error) {
      return;                                            // 저장소가 막힌 경우
    }
    if (raw === null) return;
    const saved = readSession(key);
    const broken = !saved || typeof saved !== 'object';
    const stale = broken || Date.now() - Number(saved.at || 0) > STASH_MAX_AGE;
    const foreign = !broken && userId !== null && saved.userId !== userId;
    if (stale || foreign) removeSession(key);
  });
}

// 로그인 화면으로 (reason: 'expired' 등 로그인 화면이 보여 줄 안내, next: 다시 로그인하면 돌아올 화면)
function goToLogin(reason) {
  leaving = true;
  const next = 'next=' + encodeURIComponent(location.hash || '#home');
  location.replace('index.html?' + (reason ? 'reason=' + reason + '&' : '') + next);
}

// ----- 로그인 만료 (쓰는 도중에 서버가 401로 답함) -----
const expiredDialog = document.getElementById('expiredDialog');

// 안내 문구는 실제로 일어나는 일과 같게: 저장하지 못한 것이 있으면 이 탭에 보관했다가 다시 로그인하면 이어서 저장
function showExpired() {
  if (leaving || expiredDialog.open) return;
  document.querySelectorAll('dialog[open]').forEach(function (dialog) {
    dialog.close();                                      // 열려 있던 다른 창은 닫음
  });
  const kept = stashCleared ? 'none' : stashPending();   // 이미 지우기로 했으면 다시 보관하지 않음
  document.getElementById('expiredDesc').textContent = kept === 'saved'
    ? '보안을 위해 로그아웃됐어요. 저장하지 못한 내용은 이 탭에 잠시 보관했어요. 다시 로그인하면 지금 보던 화면으로 돌아와 이어서 저장해요.'
    : kept === 'failed'
      ? '보안을 위해 로그아웃됐어요. 이 브라우저는 내용을 잠시 보관할 수 없어서, 저장하지 못한 내용은 다시 로그인하면 사라져요.'
      : '보안을 위해 로그아웃됐어요. 다시 로그인하면 지금 보던 화면으로 돌아와요.';
  document.getElementById('expiredStatus').textContent = '';
  document.getElementById('expiredClear').hidden = kept !== 'saved'; // 보관한 것이 있을 때만 '지우기'
  expiredDialog.showModal();
  document.getElementById('expiredLogin').focus();       // 먼저 할 일은 다시 로그인 ('지우기'는 보조 버튼)
}

// 같이 쓰는 컴퓨터라면: 다시 로그인하지 않고 떠나도 이 탭에 내용이 남지 않게 지움 (결과는 창 안의 글자로 알려 줌)
document.getElementById('expiredClear').addEventListener('click', function (event) {
  clearStash();
  stashCleared = true;
  event.currentTarget.hidden = true;
  document.getElementById('expiredDesc').textContent = '보안을 위해 로그아웃됐어요. 다시 로그인하면 지금 보던 화면으로 돌아와요.';
  document.getElementById('expiredStatus').textContent = '이 탭에 남은 변경을 지웠어요. 다시 로그인해도 불러오지 않아요.';
  document.getElementById('expiredLogin').focus();       // 누른 버튼이 사라졌으니 다음 할 일로
});

// 저장하지 못한 명함 변경·지운 명함과 만들던 명함을 이 탭(sessionStorage)에 보관 → 'none' · 'saved' · 'failed'
function stashPending() {
  saveDraftNow();                                        // 만들던 명함 (DRAFT_KEY)
  const changed = cards.filter(function (card) {
    return isCardUnsaved(card.id);
  });
  const removed = Array.from(savedJson.keys()).filter(function (id) {
    return !findCard(id);
  });
  const draftKept = editorDirty();
  if (changed.length === 0 && removed.length === 0) {
    removeSession(PENDING_KEY);
    if (!draftKept) return 'none';
    return readSession(DRAFT_KEY) ? 'saved' : 'failed';
  }
  const ok = writeSession(PENDING_KEY, { userId: sessionUserId, at: Date.now(), cards: changed, removed: removed });
  return ok && (!draftKept || readSession(DRAFT_KEY)) ? 'saved' : 'failed';
}

// 다시 로그인한 뒤: 같은 사람이면 보관해 둔 명함 변경을 목록에 되돌림 → 되돌린 개수 (저장은 saveCards가 이어서 함)
// 명함마다 보관할 때의 판(rev)으로 보내므로, 그사이 다른 기기가 고쳤으면 서버가 알려 줌 (409 CARD_CONFLICT)
function restorePending() {
  const saved = readSession(PENDING_KEY);
  removeSession(PENDING_KEY);
  if (!saved || saved.userId !== sessionUserId) return 0;
  if (Date.now() - Number(saved.at || 0) > STASH_MAX_AGE) return 0;
  let count = 0;
  (Array.isArray(saved.cards) ? saved.cards : []).forEach(function (stashed) {
    const card = stashed && findCard(stashed.id);
    if (!card) return;                                   // 그사이 지워진 명함은 되살리지 않음
    Object.keys(card).forEach(function (key) {
      delete card[key];
    });
    Object.assign(card, normalizeCard(stashed));          // savedJson은 서버 것 그대로 → '저장할 변경'으로 남음
    count++;
  });
  (Array.isArray(saved.removed) ? saved.removed : []).forEach(function (id) {
    if (!findCard(id)) return;
    cards = cards.filter(function (card) {
      return card.id !== id;
    });
    count++;
  });
  return count;
}

document.getElementById('expiredLogin').addEventListener('click', function () {
  goToLogin('expired');
});

// ----- 저장 표시줄 (화면 아래): 저장 중… → 저장했어요 / 저장하지 못했어요 + 다시 시도 -----
const saveBar = document.getElementById('saveBar');
const saveText = document.getElementById('saveText');
const saveIcon = document.getElementById('saveIcon');
const saveRetry = document.getElementById('saveRetry');
let saveBarState = '';   // 'saving' · 'saved' · 'failed'
let saveBarTimer = null;

// 지금 저장 상태에 맞게 표시줄을 바꿈 (명함을 보내기 시작할 때와 끝날 때마다 불림)
//   빨리 끝난 저장은 아무것도 띄우지 않음: 그 일의 결과는 화면 안의 안내 줄(#privacyStatus 등)이 알려 줌
//   (저장할 때마다 뜨는 알림이 방금 누른 버튼을 가리지 않게)
function updateSaveBar() {
  if (!API.isServer()) return;
  updatePreviewLabels();
  updateOfflineText();                                   // 끊긴 동안 저장할 변경이 생기거나 없어지면 문구도 맞춤
  let state = 'saved';
  if (saveJobs.size > 0) state = 'saving';
  else if (hasUnsaved()) state = 'failed';               // 보내는 것도 없는데 서버와 다르면 저장에 실패한 것
  if (state === 'saved' && lastSaveOk) settleStatuses(); // 뒤늦게 저장된 일의 안내 줄도 '했어요'로 (겹침 등으로 실패했으면 그대로)
  const before = saveBarState;
  if (state === before && state !== 'failed') return;
  saveBarState = state;
  clearTimeout(saveBarTimer);
  if (state === 'saving') {
    // 0.4초가 지나도 안 끝나면 그때 '저장 중…'
    saveBarTimer = setTimeout(function () {
      showSaveBar('saving', '저장 중…');
    }, 400);
  } else if (state === 'failed') {
    if (navigator.onLine === false) {
      hideSaveBar();                                     // 끊긴 동안에는 '인터넷 연결이 끊겼어요' 알림 하나만 (연결되면 자동으로 저장)
      return;
    }
    showSaveBar('failed', '저장하지 못했어요. ' + errorText(saveError));
  } else if (before === 'saving' && lastSaveOk && !saveBar.hidden) {
    showSaveBar('saved', '저장했어요');                  // '저장 중…'을 보여 줬을 때만 마무리 인사
    saveBarTimer = setTimeout(hideSaveBar, 2500);
  } else {
    hideSaveBar();                                       // 빨리 끝났거나, 실패한 변경을 되돌려서 저장할 것이 없어짐 등
  }
}

// ----- 바꾼 일의 안내 줄: 서버 모드는 저장될 때까지 '…중', 저장되면 완료 문구, 못 하면 그렇다고 -----
// (저장되기 전에는 받는 사람에게 예전 내용이 보이므로 '숨겼어요'라고 미리 말하지 않음)
const pendingStatus = new Map();   // 안내 줄 → { cardId, okText } (나중에 '다시 시도'로 저장되면 완료 문구로 바꿈)

function statusAfterSave(node, card, busyText, okText) {
  if (!API.isServer()) {
    setStatus(node, okText);                             // 데모 모드는 바로 저장됨
    return;
  }
  setStatus(node, busyText);
  const entry = { cardId: card.id, okText: okText };
  pendingStatus.set(node, entry);
  syncCard(card.id).then(function () {
    settleStatus(node);
  }, function (error) {
    if (pendingStatus.get(node) !== entry) return;       // 그사이 같은 줄에 다른 일을 알림
    if (error && error.code === 'CARD_CONFLICT') {
      pendingStatus.delete(node);
      setStatus(node, '다른 기기에서 먼저 고친 내용이 있어서 저장하지 않았어요. 최신 내용을 불러왔어요.', true);
      return;
    }
    setStatus(node, navigator.onLine === false
      ? '아직 저장하지 못했어요. 인터넷에 다시 연결되면 자동으로 저장해요.'
      : '아직 저장하지 못했어요. 화면 아래 ‘다시 시도’를 눌러 주세요.', true);
  });
}

function settleStatus(node) {
  const entry = pendingStatus.get(node);
  if (!entry || isCardUnsaved(entry.cardId) || saveJobs.has(entry.cardId)) return;
  pendingStatus.delete(node);
  setStatus(node, entry.okText);
}

function settleStatuses() {
  pendingStatus.forEach(function (entry, node) {
    settleStatus(node);
  });
}

function showSaveBar(state, text) {
  saveBar.dataset.state = state;                         // CSS가 아이콘 색을 바꿀 때 씀
  saveBar.hidden = false;
  saveIcon.replaceChildren();
  if (state === 'saving') el(saveIcon, 'span', 'spinner');
  else icon(saveIcon, state === 'saved' ? 'fa-solid fa-circle-check' : 'fa-solid fa-circle-exclamation');
  saveText.textContent = text;                           // aria-live="polite": 화면 낭독기가 읽어 줌
  saveRetry.hidden = state !== 'failed';
}

function hideSaveBar() {
  const hadFocus = saveBar.contains(document.activeElement);
  saveBar.hidden = true;
  saveText.textContent = '';
  if (hadFocus) document.querySelector('.content > section:not([hidden]) h1').focus(); // 누르던 버튼이 사라졌으면 화면 제목으로
}

// 다시 시도: 저장하지 못한 명함을 다시 보냄
saveRetry.addEventListener('click', function () {
  saveError = null;
  saveCards();
  if (saveJobs.size > 0) {
    clearTimeout(saveBarTimer);
    saveBarState = 'saving';
    showSaveBar('saving', '다시 저장하는 중…');
    document.querySelector('.content > section:not([hidden]) h1').focus(); // 버튼이 사라지므로 화면 제목으로
  }
});

// 떠나려고 할 때(새로고침·창 닫기): 서버에 저장하지 못한 변경, 올리는 중인 파일, 발행하지 않은 명함 입력이 있으면
// 브라우저가 한 번 묻게 함 (만들던 명함은 이 탭에 보관해 두어서 새로고침이면 다시 불러옴)
window.addEventListener('beforeunload', function (event) {
  if (leaving) return;
  if (!hasUnsaved() && uploadingCount() === 0 && !editorDirty()) return;
  saveDraftNow();
  event.preventDefault();
  event.returnValue = '';                                // 예전 브라우저용
});

// ----- 잠깐 보여 주는 알림 (로그아웃 실패 등) -----
const noteBar = document.getElementById('noteBar');
const noteText = document.getElementById('noteText');
let noteTimer = null;

function showNote(text) {
  clearTimeout(noteTimer);
  noteText.textContent = text;                           // role="status": 화면 낭독기가 읽어 줌
  noteBar.hidden = false;
  noteTimer = setTimeout(function () {
    noteBar.hidden = true;
    noteText.textContent = '';
  }, 6000);
}

// ----- 인터넷 끊김 알림 -----
const offlineBar = document.getElementById('offlineBar');
const offlineText = document.getElementById('offlineText');
let offlineTimer = null;

function showOffline() {
  clearTimeout(offlineTimer);
  offlineBar.dataset.state = 'offline';
  offlineBar.hidden = false;
  updateOfflineText();
}

// 끊김 알림 문구: 실제로 일어날 일만 말함
//   저장 못 한 스위치·제목 같은 변경이 있으면 → 연결되면 자동으로 저장함 (online 이벤트에서 saveCards)
//   없으면(만들던 명함 발행은 직접 눌러야 함) → 연결되면 저장할 수 있다고만
function updateOfflineText() {
  if (offlineBar.hidden || offlineBar.dataset.state !== 'offline') return;
  if (!API.isServer()) {
    offlineText.textContent = '인터넷 연결이 끊겼어요. 아이콘과 QR 코드가 보이지 않을 수 있어요.';
  } else if (hasUnsaved()) {
    offlineText.textContent = '인터넷 연결이 끊겼어요. 저장하지 못한 변경은 연결되면 자동으로 저장할게요.';
  } else {
    offlineText.textContent = '인터넷 연결이 끊겼어요. 다시 연결되면 저장할 수 있어요.';
  }
}

window.addEventListener('offline', function () {
  showOffline();
  updateSaveBar();                                       // '저장하지 못했어요' 알림은 끊김 알림 하나로 합침
});

window.addEventListener('online', function () {
  offlineBar.dataset.state = 'online';
  offlineText.textContent = '인터넷에 다시 연결됐어요.';
  clearTimeout(offlineTimer);
  offlineTimer = setTimeout(function () {
    offlineBar.hidden = true;
    offlineText.textContent = '';
  }, 3000);
  if (!API.isServer()) return;
  if (hasUnsaved()) saveCards();                         // 끊겼을 때 저장하지 못한 내용을 이어서 저장
  if (publishFailedOffline && step === '3') {            // 발행은 저절로 다시 하지 않으므로 눌러 달라고 바꿔 말함
    publishError.textContent = '다시 연결됐어요. ‘' + publishBtn.textContent + '’를 눌러 주세요.';
  }
  publishFailedOffline = false;
  const page = currentPage();
  if (page === 'home' || page === 'stats') refreshStats(false);
});


// ===== 15. 처음 열 때 =====
// 템플릿 썸네일: 예시 정보로 템플릿마다 명함을 그려서 작게 보여 줌 (명함 제작과 기업 템플릿 모두)
document.querySelectorAll('.template-option input').forEach(function (input) {
  const mini = document.createElement('article');
  renderCard(mini, { template: input.value }, { sample: SAMPLE });
  input.parentElement.querySelector('.template-thumb').appendChild(mini);
});

// 1) 서버인지 알아봄 (API.detect: 파일을 바로 열었으면 묻지 않고 바로 데모 모드)
// 2) 데모 모드: localStorage에서 명함·기업 명단을 읽음
//    서버 모드: 로그인했는지 확인(안 했으면 로그인 화면으로) → 명함·기업 명함·통계를 한꺼번에 받아 옴
// 3) 다 받으면 '불러오는 중' 화면을 걷고 주소의 #값에 맞는 화면을 보여 줌 (그 전에는 빈 화면이 잠깐 보이지 않게 숨겨 둠)
const bootBox = document.getElementById('boot');
const bootLoading = document.getElementById('bootLoading');
const bootError = document.getElementById('bootError');
let unauthorizedReady = false;   // 로그인 만료 알림을 한 번만 등록하려고

function boot() {
  API.detect().then(function (mode) {
    document.body.dataset.appMode = mode;                // CSS가 data-mode="local"·"server" 안내를 골라 보여 줌
    if (mode === 'server') return bootServer();
    return bootLocal();
  }).catch(showBootError);
}

function bootLocal() {
  sessionUserId = '';                                    // 데모 모드: 만들던 명함은 'local'로 보관
  dropStaleStash('local');                               // 오래됐거나 서버 모드 계정의 보관 내용은 지움
  cards = loadCards();
  if (cards.length > 0) saveCards();                     // 예전 형식으로 저장돼 있었으면 새 형식으로 옮겨 둠
  initCompany(readJson(COMPANY_KEY));
  return loadDemoCards().then(function () {
    finishBoot();
  });
}

// 데모 사이트에 미리 넣어 둔 명함 (demo/cards.json, '내 데이터 내려받기' 파일과 같은 모양 { cards: [...], company })
// 명함이 하나도 없는 사람이 처음 들어왔을 때 한 번만 채움(기업 명단도 비어 있으면 함께). 지운 뒤에 다시 채우지 않게 기억함
// 포트폴리오·사진 파일 내용은 demo/files/<id>에 있고 template_script.js의 loadFile이 찾아 씀
const DEMO_SEEDED_KEY = 'onlineCardDemoSeeded';
function loadDemoCards() {
  if (!/^https?:$/.test(location.protocol) || cards.length > 0 || readJson(DEMO_SEEDED_KEY)) return Promise.resolve();
  return fetch('demo/cards.json', { cache: 'no-cache' }).then(function (response) {
    return response.ok ? response.json() : null;
  }).then(function (data) {
    const list = data && Array.isArray(data.cards) ? data.cards : [];
    cards = list.filter(function (card) {
      return card && typeof card === 'object' && card.name;
    }).map(normalizeCard);
    if (cards.length === 0) return;
    writeJson(DEMO_SEEDED_KEY, true);
    saveCards();
    if (data.company && typeof data.company === 'object' && !readJson(COMPANY_KEY)) { // 기업 일괄 등록 예시
      writeJson(COMPANY_KEY, data.company);
      initCompany(data.company);
    }
  }).catch(function () {
    // 예시 명함이 없거나 못 받으면 빈 목록으로 시작
  });
}

function bootServer() {
  if (!unauthorizedReady) {
    API.onUnauthorized(showExpired);                     // 쓰는 도중에 로그인이 만료되면 (서버가 401로 답함)
    unauthorizedReady = true;
  }
  return API.me().then(function (user) {
    if (!user) {
      dropStaleStash(null);                              // 오래된 보관 내용만 지움 (같은 사람이 다시 로그인하면 불러오게)
      goToLogin('');                                     // 로그인하지 않았음 → 로그인 화면 (로그인하면 지금 #화면으로 돌아옴)
      return null;
    }
    sessionUserId = user.id;
    dropStaleStash(user.id);                             // 다른 사람·오래된 보관 내용은 바로 지움
    return Promise.all([API.listCards(), API.getCompany(), loadFirstStats()]).then(function (results) {
      cards = results[0].filter(function (card) {
        return card && typeof card === 'object' && card.name;
      }).map(normalizeCard);                             // 빠진 칸을 기본값으로 채움 (서버가 정한 slug·rev는 그대로)
      savedJson.clear();
      cards.forEach(rememberSaved);                      // 서버가 가진 내용으로 기억 (이것과 달라지면 저장)
      cardsCheckedAt = Date.now();
      const pending = restorePending();                  // 로그인이 만료되기 전에 저장하지 못한 변경 (같은 사람일 때만)
      initCompany(results[1].company, linksFrom(results[1].cards));
      finishBoot(pending);
      if (pending > 0) saveCards();                      // 이어서 저장 (결과는 저장 표시줄이 알려 줌)
    });
  });
}

// 처음 통계: 못 받아도 대시보드는 열고, 홈·통계 화면에 '못 받았어요'와 새로 고침 버튼을 보여 줌
function loadFirstStats() {
  return API.stats(STATS_DAYS).then(function (data) {
    serverStats = data;
    statsLoadedAt = Date.now();
    statsError = null;
  }, function (error) {
    statsError = error;
  });
}

// pending: 다시 로그인한 뒤 이어서 저장할 명함 변경 수 (서버 모드)
function finishBoot(pending) {
  const savedDraft = readSession(DRAFT_KEY);             // startNewCard가 지우기 전에 꺼내 둠
  startNewCard(false);                                   // 명함 제작 화면은 새 명함부터
  const restored = restoreDraft(savedDraft);             // …이었지만 만들던 명함이 보관돼 있으면 그것부터 (새로고침·로그인 만료 뒤)
  renderAccount();
  refreshAll();
  updateStatsStamps();
  bootBox.hidden = true;
  document.body.classList.remove('is-booting');
  showSection(false);                                    // 주소의 #값에 맞는 화면 (처음 열 때는 포커스를 옮기지 않음)
  if (navigator.onLine === false) showOffline();
  const notes = [];
  if (pending > 0) notes.push('저장하지 못했던 변경 ' + pending + '건을 이어서 저장할게요.');
  if (restored) {
    notes.push(currentPage() === 'make' ? '만들던 명함을 불러왔어요.' : '만들던 명함을 불러왔어요. 명함 제작에서 이어서 쓸 수 있어요.');
    if (restored.there.length > 0) notes.push('그사이 다른 기기에서 바뀐 ' + josa(fieldNames(restored.there), '은', '는') + ' 새 내용으로 바꿔 두었어요.');
    if (restored.both.length > 0) notes.push(josa(fieldNames(restored.both), '은', '는') + ' 양쪽에서 고쳐서 이 기기에서 입력한 값을 남겼어요.');
  }
  if (notes.length > 0) showNote(notes.join(' '));
}

// 불러오지 못했을 때: 빈 화면 대신 이유와 '다시 시도' 버튼
function showBootError(error) {
  bootLoading.hidden = true;
  bootError.hidden = false;
  document.getElementById('bootErrorText').textContent = errorText(error);
  document.getElementById('bootErrorTitle').focus();
}

document.getElementById('bootRetry').addEventListener('click', function () {
  bootError.hidden = true;
  bootLoading.hidden = false;
  boot();
});

boot();
