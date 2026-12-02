// ===== 정책 페이지: 주소의 #값에 맞는 문서 하나만 보여 주기 =====
// policy.html#terms → 이용약관, policy.html#privacy → 개인정보 처리방침 (card.html 메뉴와 같은 방식)
// policy.html#privacy-cookies처럼 조항 id를 주면 그 조항이 든 문서를 열고 그 조항으로 이동한다.
// 문서 section에는 #값과 같은 id를 달지 않는다 (브라우저가 그 위치로 자동 스크롤해서 제목이 가려질 수 있음).

const DEFAULT_PAGE = 'terms';                                         // #값이 없거나 모르는 값이면 이용약관
const PAGE_TITLES = { terms: '이용약관', privacy: '개인정보 처리방침' }; // 브라우저 탭에 보일 문서 이름
const docs = document.querySelectorAll('.policy > section[data-page]'); // main 바로 아래 문서 section (조항 section은 제외)
const docLinks = document.querySelectorAll('.doc-nav a');             // 위쪽 문서 바꾸기 링크
const skipLink = document.querySelector('.skip-link');                // 본문 바로가기 링크
let currentPage = '';                                                 // 지금 보이는 문서 이름 (처음엔 없음)


// ===== 운영 정보 채우기 (site_config.js의 SITE) =====
// data-site="키"가 붙은 곳에 SITE의 값을 넣는다. 값이 비어 있으면 HTML에 적어 둔 중립적인 문구가 그대로 보인다.
// data-site-if="키"가 붙은 요소는 그 값이 있을 때만 보인다 (예: 바닥글의 문의 이메일 줄).
const site = typeof SITE === 'object' && SITE !== null ? SITE : {};   // site_config.js를 못 불러왔으면 빈 값으로
const MAILTO_SHAPE = /^[^\s@<>()"'`,;:\\?&#%]+@[^\s@<>()"'`,;:\\?&#%]+\.[^\s@<>()"'`,;:\\?&#%]+$/; // 메일 링크로 만들어도 되는 이메일 모양

// SITE의 값 하나 (없거나 글자가 아니면 '')
function siteValue(key) {
  const value = site[key];
  return typeof value === 'string' ? value.trim() : '';
}

function fillSiteInfo() {
  document.querySelectorAll('[data-site]').forEach(function (el) {
    const key = el.dataset.site;
    const value = siteValue(key);
    if (value === '') return;                                   // 비어 있으면 기본 문구 그대로
    if (key === 'contactEmail' && MAILTO_SHAPE.test(value)) {
      const link = document.createElement('a');
      link.href = 'mailto:' + value;                            // 누르면 메일 앱이 열림
      link.textContent = value;
      el.replaceChildren(link);
    } else {
      el.textContent = value;                                   // 글자로만 넣음 (HTML로 해석하지 않음)
    }
  });

  document.querySelectorAll('[data-site-if]').forEach(function (el) {
    el.hidden = siteValue(el.dataset.siteIf) === '';            // 값이 있을 때만 보임
  });

  // 개발자 도구에만 남기는 안내: 공개 전에 채워야 할 값 (화면에는 보이지 않음)
  const missing = ['operatorName', 'contactEmail', 'effectiveDate', 'hostingProvider'].filter(function (key) {
    return siteValue(key) === '';
  });
  if (missing.length > 0) {
    console.info('[site_config.js] 아직 비어 있는 운영 정보: ' + missing.join(', ') + ' (공개 전에 채워 주세요)');
  }
}

// data-page가 page인 문서 section (없으면 null)
// 주소의 #값으로 CSS 선택자를 만들지 않고 목록에서 직접 찾는다 (#a"] 같은 이상한 주소에도 오류가 나지 않게)
function docOf(page) {
  return Array.from(docs).find(function (doc) {
    return doc.dataset.page === page;
  }) || null;
}

// 주소의 #값을 보고 보여 줄 문서(page)와 이동할 조항 제목(target)을 알아내는 함수
function readHash() {
  let name = '';
  try {
    name = decodeURIComponent(location.hash.slice(1));  // '#privacy-cookies' → 'privacy-cookies' (맨 앞 # 떼기)
  } catch (error) {
    name = '';                                          // %가 잘못 들어간 주소는 없는 셈 침
  }

  if (name === '') {
    return { page: DEFAULT_PAGE, target: null, exact: true }; // #값 없음 (처음 주소로 뒤로 가기 포함) → 이용약관 맨 위
  }

  if (docOf(name)) {
    return { page: name, target: null, exact: true };   // 문서 이름 그대로 (#terms, #privacy) → 그 문서 맨 위
  }

  const target = document.getElementById(name);         // 조항 id인지 확인 (예: privacy-cookies)
  const owner = target ? target.closest('.policy > section[data-page]') : null; // 그 조항이 든 문서
  if (owner) {
    return { page: owner.dataset.page, target: target, exact: false };
  }

  // 모르는 값(#main 등): 보던 문서를 그대로 둠 (처음 열었으면 이용약관)
  return { page: currentPage || DEFAULT_PAGE, target: null, exact: false };
}

// 문서 맨 위로 가서 그 문서 제목(h1)에 포커스를 줌 (화면 낭독기가 새 문서 제목을 읽어 줌)
function focusDocTitle(page) {
  window.scrollTo(0, 0);
  docOf(page).querySelector('h1').focus({ preventScroll: true });
}

// 주소의 #값에 맞게 문서를 바꾸는 함수 (moveFocus: 포커스도 옮길지)
function showDoc(moveFocus) {
  const found = readHash();
  const changed = found.page !== currentPage;          // 다른 문서로 바뀌었는지

  // 고른 문서만 보이고 나머지는 숨김
  docs.forEach(function (doc) {
    doc.hidden = doc.dataset.page !== found.page;
  });

  // 고른 문서 링크에만 aria-current(화면 낭독기에 '현재 페이지'라고 알림, CSS가 흰 버튼으로 강조)를 붙임
  docLinks.forEach(function (link) {
    if (link.getAttribute('href') === '#' + found.page) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });

  document.title = PAGE_TITLES[found.page] + ' - ' + (siteValue('serviceName') || '온라인 명함'); // 탭 제목과 방문 기록에도 문서 이름이 보이게
  currentPage = found.page;

  if (found.target) {
    // 조항으로 바로 가기: 그 조항 제목을 화면 위로 올리고 포커스도 옮김
    // (숨어 있던 문서 안의 조항이면 브라우저가 스스로 스크롤하지 못해서 직접 함)
    found.target.setAttribute('tabindex', '-1');      // 제목은 원래 포커스를 못 받아서 스크립트용으로 허용
    found.target.focus({ preventScroll: true });
    found.target.scrollIntoView({ block: 'start' });   // 넓은 화면에서는 CSS의 scroll-padding만큼 머리글 아래에 멈춤
  } else if (moveFocus && (found.exact || changed)) {
    focusDocTitle(found.page);                         // 문서를 고르면 그 문서 맨 위 제목으로
  }
}

// 지금 보고 있는 문서의 링크를 다시 누르면 (#값이 같아 hashchange가 안 일어나므로) 직접 맨 위로 보냄
docLinks.forEach(function (link) {
  link.addEventListener('click', function (event) {
    if (link.getAttribute('href') === location.hash) {
      event.preventDefault();
      focusDocTitle(currentPage);
    }
  });
});

// 본문 바로가기: 주소에 #main을 붙이지 않고 지금 문서의 제목으로 바로 포커스
skipLink.addEventListener('click', function (event) {
  event.preventDefault();
  docOf(currentPage).querySelector('h1').focus();      // 포커스를 받으면서 그 위치로 스크롤됨
});

// 좁은 화면(휴대폰·태블릿)에서는 목차를 접어 두어 본문이 바로 보이게 함 ('목차'를 누르면 펼쳐짐)
// 넓은 화면에서는 왼쪽에 펼쳐 둔다. 스크립트가 없으면 HTML의 open 그대로 늘 펼쳐져 있다.
if (window.matchMedia('(max-width: 960px)').matches) {
  document.querySelectorAll('.toc-box').forEach(function (box) {
    box.open = false;
  });
}

window.addEventListener('hashchange', function () {
  showDoc(true);                                       // 링크를 눌러 #값이 바뀔 때마다 (뒤로 가기 포함)
});

fillSiteInfo();                                        // 운영자 이름·문의 이메일·시행일 등을 site_config.js 값으로 채움
showDoc(false);                                        // 처음 열 때: 문서만 고르고 포커스는 그대로 (조항 주소면 그 조항으로)
