// ===== 명함 템플릿 공용 코드 =====
// card.html(대시보드)과 view.html(QR·주소로 여는 공개 명함 페이지)이 함께 쓴다.
// 각 페이지 스크립트(card_script.js, view_script.js)보다 먼저 불러와야 한다.

// 고를 수 있는 템플릿 이름 (template_style.css의 .tpl-이름과 같아야 함)
const TEMPLATES = ['basic', 'minimal', 'dark', 'soft', 'gradient', 'classic', 'bold', 'forest'];

// 지원하는 SNS: 붙여 넣은 주소의 도메인을 보고 어떤 서비스인지 알아본다
const SNS_LIST = [
  { type: 'x', label: 'X', logo: 'logos/x.png', domains: ['x.com', 'twitter.com'] },
  { type: 'instagram', label: '인스타그램', logo: 'logos/instagram.png', domains: ['instagram.com'] },
  { type: 'threads', label: '스레드', logo: 'logos/threads.png', domains: ['threads.com', 'threads.net'] }
];

// 포트폴리오에 올릴 수 있는 파일: 확장자 → 배지 글자, 종류 이름, 배지 색(tone), 미리보기 방식
const FILE_TYPES = {
  pdf: { badge: 'PDF', label: 'PDF', tone: 'pdf', preview: 'pdf' },
  jpg: { badge: 'JPG', label: '이미지', tone: 'img', preview: 'image' },
  jpeg: { badge: 'JPG', label: '이미지', tone: 'img', preview: 'image' },
  png: { badge: 'PNG', label: '이미지', tone: 'img', preview: 'image' },
  gif: { badge: 'GIF', label: '이미지', tone: 'img', preview: 'image' },
  webp: { badge: 'WEBP', label: '이미지', tone: 'img', preview: 'image' },
  ppt: { badge: 'PPT', label: 'PPT', tone: 'ppt', preview: '' },   // PPT·한글은 브라우저가 미리 보여 주지 못함
  pptx: { badge: 'PPT', label: 'PPT', tone: 'ppt', preview: '' },
  hwp: { badge: 'HWP', label: '한글', tone: 'hwp', preview: '' },
  hwpx: { badge: 'HWP', label: '한글', tone: 'hwp', preview: '' }
};

// 영상 링크로 알아볼 사이트
const VIDEO_HOSTS = ['youtube.com', 'youtu.be', 'vimeo.com', 'tv.naver.com', 'tiktok.com'];

// 이메일 모양인지 검사 (예: hong@example.com)
// 영문·숫자와 . _ % + - 만 허용해서, 메일 링크 뒤에 ?나 따옴표 같은 엉뚱한 값이 붙지 않게 함
function isEmail(text) {
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(String(text));
}

// 전화번호 모양인지 검사: 숫자·+·-·공백만 쓰고, 숫자는 9~15자리
function isPhone(text) {
  const value = String(text);
  const digits = value.replace(/[^0-9]/g, ''); // 숫자만 남김
  return /^[0-9+\-\s]+$/.test(value) && digits.length >= 9 && digits.length <= 15;
}

// 도메인이 같거나 그 하위 도메인인지 (www.instagram.com → instagram.com 인정)
function hostMatches(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

// http·https 주소면 URL 객체, 아니면 null (javascript: 같은 위험한 주소를 걸러 냄)
function webUrl(text) {
  try {
    const url = new URL(String(text || '').trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch (error) {
    return null; // 주소 모양이 아님
  }
}

// 주소를 보고 어떤 SNS인지 알아냄 → { type: 'instagram', url: 'https://...' }, 지원하지 않는 주소면 null
// 'instagram.com/hong'처럼 https:// 없이 붙여 넣어도 알아본다
function detectSns(text) {
  const value = String(text || '').trim();
  if (value === '') return null;

  const url = webUrl(/^https?:\/\//i.test(value) ? value : 'https://' + value);
  if (!url) return null;

  const host = url.hostname.toLowerCase();
  const sns = SNS_LIST.find(function (item) {
    return item.domains.some(function (domain) {
      return hostMatches(host, domain);
    });
  });
  if (!sns) return null;

  // https로 통일하고, 공유 링크 끝에 붙는 ?추적값 같은 건 떼어 냄
  return { type: sns.type, url: 'https://' + host + url.pathname };
}

// 파일 이름의 확장자 (소문자): '포트폴리오.PDF' → 'pdf'
function fileExt(name) {
  const match = /\.([A-Za-z0-9]+)$/.exec(String(name));
  return match ? match[1].toLowerCase() : '';
}

// 확장자를 뺀 파일 이름: '포트폴리오.pdf' → '포트폴리오' (종류는 배지가 보여 주므로)
function fileBaseName(name) {
  return String(name).replace(/\.[A-Za-z0-9]+$/, '') || String(name);
}

// 파일 크기를 읽기 쉽게: 12988211 → '12.4MB'
function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + 'MB';
  return Math.max(1, Math.round(bytes / 1024)) + 'KB';
}

// 포트폴리오 항목 하나를 검사해서 화면에 쓸 정보로 바꿈 (주소의 정보는 누구나 꾸밀 수 있어서 다시 검사)
//   파일: { kind: 'file', id, name, size, title(직접 정한 제목, 없을 수 있음) }    영상·링크: { kind: 'link', title, url }
function cleanWork(item) {
  if (!item || typeof item !== 'object') return null;

  if (item.kind === 'link') {
    const url = webUrl(item.url);
    if (!url) return null;
    const host = url.hostname.toLowerCase();
    const video = VIDEO_HOSTS.some(function (domain) {
      return hostMatches(host, domain);
    });
    const kindName = video ? '영상' : '링크';
    const site = host.replace(/^www\./, '');
    const title = String(item.title || '').trim().slice(0, 40) || site;
    return {
      kind: 'link',
      url: url.href,
      title: title,
      badge: kindName,
      tone: video ? 'video' : 'link',
      meta: title === site || title === host ? kindName : kindName + ' · ' + site // 제목이 사이트 주소이면 메타 줄에 또 쓰지 않음
    };
  }

  if (item.kind === 'file') {
    const name = String(item.name || '').trim().slice(0, 80);
    const type = FILE_TYPES[fileExt(name)];
    if (!type || !/^[a-z0-9]{4,40}$/.test(String(item.id))) return null; // 올릴 수 없는 형식이거나 이상한 id
    return {
      kind: 'file',
      id: String(item.id),
      title: String(item.title || '').trim().slice(0, 40) || fileBaseName(name), // 직접 정한 제목, 없으면 확장자를 뺀 파일 이름
      fileName: name,                    // 내려받을 때 쓰는 원래 파일 이름
      badge: type.badge,
      tone: type.tone,
      preview: type.preview,
      meta: type.label + ' · ' + formatSize(Number(item.size) || 0)
    };
  }
  return null;
}

// 명함 정보를 주소(# 뒤)에 넣을 수 있는 글자로 바꿈: JSON → UTF-8 바이트 → base64url
function encodeCard(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data)); // 한글이 깨지지 않게 UTF-8 바이트로
  let binary = '';
  bytes.forEach(function (byte) {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); // 주소에 써도 안전한 글자로
}

// encodeCard의 반대: 주소의 글자를 명함 정보로 되돌림 (망가진 글자면 null)
function decodeCard(text) {
  try {
    const binary = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, function (ch) {
      return ch.charCodeAt(0);
    });
    const data = JSON.parse(new TextDecoder().decode(bytes));
    return data && typeof data === 'object' ? data : null;
  } catch (error) {
    return null;
  }
}

// 오늘 날짜를 2026.11.27 모양으로
function today() {
  const now = new Date();
  return now.getFullYear() + '.' + String(now.getMonth() + 1).padStart(2, '0') + '.' + String(now.getDate()).padStart(2, '0');
}

// 검색 결과·브라우저 탭 제목: '김하늘 | 브랜드 디자이너 · 하늘스튜디오'
function cardHeadline(data) {
  const role = [data.title, data.company].filter(Boolean).join(' · ');
  return String(data.name || '') + (role ? ' | ' + role : '');
}

// 검색 결과 설명 문장: 한 줄 소개 + 어떤 명함인지
function cardSummary(data) {
  const role = [data.title, data.company].filter(Boolean).join(' · ');
  const intro = data.intro ? String(data.intro) + '. ' : '';
  return intro + String(data.name || '') + (role ? '(' + role + ')' : '') + '의 온라인 명함이에요. 연락처를 저장하고 바로 연락할 수 있어요.';
}

// 검색엔진과 AI가 읽는 구조화 데이터(JSON-LD): 화면에 보이는 정보와 똑같이 만든다
function buildJsonLd(data) {
  const person = { '@type': 'Person', name: String(data.name || '') };
  if (data.title) person.jobTitle = String(data.title);
  if (data.company) person.worksFor = { '@type': 'Organization', name: String(data.company) };
  if (data.intro) person.description = String(data.intro);
  if (data.email && isEmail(data.email)) person.email = 'mailto:' + data.email;
  if (data.phone && isPhone(data.phone)) person.telephone = String(data.phone);

  // sameAs: 흩어진 SNS 계정이 같은 사람이라고 알려 줌
  const sameAs = (Array.isArray(data.sns) ? data.sns : []).map(function (item) {
    return detectSns(item && item.url);
  }).filter(Boolean).map(function (item) {
    return item.url;
  });
  if (sameAs.length > 0) person.sameAs = sameAs;

  const page = { '@context': 'https://schema.org', '@type': 'ProfilePage', mainEntity: person };
  if (data.updatedAt) page.dateModified = String(data.updatedAt).slice(0, 10).replace(/\./g, '-'); // 2026.11.27 → 2026-11-27
  return page;
}

// 명함(.mcard) 안을 정보(data)로 새로 그린다
//   options.links  : true면 전화·문자·이메일·SNS·포트폴리오가 실제로 눌리는 링크가 된다 (공개 명함 페이지)
//   options.sample : 비어 있는 칸 대신 보여 줄 예시 정보 (만들기 화면 미리보기). 예시 글자 뒤에는 화면 낭독기용 '(예시)'가 붙음
//   data.companyIntro : 기업 직원 명함의 회사 소개 (직원 본인의 한 줄 소개와 따로, 직함 아래 회사 줄로 그림)
function renderCard(card, data, options) {
  const opt = options || {};
  const sample = opt.sample || {};

  // 칸 값 고르기: 비어 있으면 예시 값을 쓰고 예시라고 표시해 둠
  function pick(key) {
    const value = String(data[key] || '').trim();
    if (value !== '') return { text: value, sample: false };
    if (sample[key]) return { text: sample[key], sample: true };
    return { text: '', sample: false };
  }

  // 태그를 하나 만들어 부모 안에 붙이는 도우미
  // 예시 글자(isSample)는 흐린 색(.is-sample) + 화면 낭독기에만 들리는 '(예시)'를 붙임 (색만으로 알리지 않게)
  function add(parent, tag, className, text, isSample) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text; // 글자 그대로 넣음 (입력한 글이 HTML로 실행되지 않게)
    if (isSample) {
      el.classList.add('is-sample');
      if (text && tag !== 'ul') {
        const hint = document.createElement('span');
        hint.className = 'mcard-sr';
        hint.textContent = ' (예시)';
        el.appendChild(hint);
      }
    }
    parent.appendChild(el);
    return el;
  }

  // 장식용 아이콘(<i>)을 붙이는 도우미 (화면 낭독기에서는 숨김)
  function addIcon(parent, iconName) {
    add(parent, 'i', 'fa-solid ' + iconName).setAttribute('aria-hidden', 'true');
  }

  const name = pick('name');
  const title = pick('title');
  const company = pick('company');
  const intro = pick('intro');
  const phone = data.showPhone === false ? { text: '' } : pick('phone'); // 번호를 비공개로 하면 전화·문자 버튼 없음
  const email = pick('email');

  const template = TEMPLATES.includes(data.template) ? data.template : 'basic';
  card.className = 'mcard tpl-' + template; // 템플릿 디자인 입히기
  card.replaceChildren();                    // 안을 비우고 처음부터 다시 그림

  add(card, 'div', 'mcard-cover');           // 커버 (템플릿에 따라 숨김)
  const initial = Array.from(name.text)[0];  // 이름 첫 글자
  const photo = photoFileId(data.photo);     // 프로필 사진 파일 id (없으면 '')
  if (!photo) {
    add(card, 'div', 'mcard-avatar', initial, name.sample).setAttribute('aria-hidden', 'true'); // 첫 글자는 장식 (이름은 바로 아래에 글자로 있음)
  } else {
    const avatar = add(card, 'div', 'mcard-avatar has-photo');
    add(avatar, 'span', 'mcard-initial', initial, name.sample).setAttribute('aria-hidden', 'true'); // 사진을 못 불러오면 보일 첫 글자
    showPhoto(avatar, photo, (name.sample ? '' : name.text + ' ') + '프로필 사진'); // 사진은 의미 있는 이미지라 대체 텍스트를 붙임
  }
  add(card, opt.links ? 'h1' : 'p', 'mcard-name', name.text, name.sample); // 공개 페이지에서는 이름이 페이지 제목(h1)

  if (title.text || company.text) {          // 직함 · 회사
    const role = add(card, 'p', 'mcard-role');
    if (title.text) add(role, 'span', '', title.text, title.sample);
    if (title.text && company.text) role.append(' · ');
    if (company.text) add(role, 'span', '', company.text, company.sample);
  }

  // 기업 직원 명함: 회사 소개는 회사 줄로 따로 (직원 본인을 소개하는 말처럼 보이지 않게)
  const companyIntro = String(data.companyIntro || '').trim().slice(0, 60);
  if (companyIntro) {
    const line = add(card, 'p', 'mcard-company');
    addIcon(line, 'fa-building');
    line.append(' ' + companyIntro);
  }

  if (intro.text) add(card, 'p', 'mcard-intro', intro.text, intro.sample);

  // 전화·문자·이메일 버튼 (공개 페이지에서는 형식이 맞는 값만 링크로 만듦)
  const actions = [];
  if (phone.text && (!opt.links || isPhone(phone.text))) {
    const number = phone.text.replace(/[^0-9+]/g, ''); // 링크에는 숫자와 +만
    actions.push({ icon: 'fa-phone', label: '전화', href: 'tel:' + number, sample: phone.sample });
    actions.push({ icon: 'fa-comment', label: '문자', href: 'sms:' + number, sample: phone.sample });
  }
  if (email.text && (!opt.links || isEmail(email.text))) {
    actions.push({ icon: 'fa-envelope', label: '이메일', href: 'mailto:' + email.text, sample: email.sample });
  }
  if (actions.length > 0) {
    const box = add(card, 'div', 'mcard-actions');
    actions.forEach(function (action) {
      const button = add(box, opt.links ? 'a' : 'span', 'mcard-action', '', action.sample);
      if (opt.links) button.href = action.href;
      addIcon(button, action.icon);
      button.append(' ' + action.label);
      if (action.sample) add(button, 'span', 'mcard-sr', ' (예시)'); // 화면 낭독기용 표시
    });
  }

  // 연락처 저장 버튼 (공개 페이지에서는 view_script.js가 눌렀을 때 할 일을 붙임)
  const save = add(card, opt.links ? 'button' : 'span', 'mcard-save');
  if (opt.links) save.type = 'button';
  addIcon(save, 'fa-user-plus');
  save.append(' 연락처 저장');

  // SNS 로고: 지원하는 주소인지 다시 검사해서 넣음 (주소에 엉뚱한 링크가 섞여 와도 걸러짐)
  let snsItems = (Array.isArray(data.sns) ? data.sns : []).map(function (item) {
    return detectSns(item && item.url);
  }).filter(Boolean);
  let snsSample = false;
  if (snsItems.length === 0 && sample.sns) {
    snsItems = sample.sns;
    snsSample = true;
  }
  if (snsItems.length > 0) {
    const list = add(card, 'ul', 'mcard-sns', '', snsSample);
    snsItems.forEach(function (item) {
      const info = SNS_LIST.find(function (sns) {
        return sns.type === item.type;
      });
      const link = add(add(list, 'li'), opt.links ? 'a' : 'span', 'mcard-sns-link');
      if (opt.links) {
        link.href = item.url;
        link.target = '_blank'; // 새 탭으로 열기
        link.rel = 'noopener';  // 새 탭이 이 페이지를 건드리지 못하게
      }
      if (opt.links) link.setAttribute('aria-label', info.label + ' (새 창)'); // 새 탭으로 열린다는 것도 알림 (예: '인스타그램 (새 창)')
      const logo = add(link, 'img');
      logo.src = info.logo;
      logo.alt = info.label + (snsSample ? ' (예시)' : ''); // 대체 텍스트 (예: 인스타그램)
    });
  }

  // 포트폴리오: 파일(서버 모드는 서버에, 데모 모드는 만든 사람 브라우저에 보관)과 영상·링크
  const works = (Array.isArray(data.portfolio) ? data.portfolio : []).map(cleanWork).filter(Boolean);
  if (works.length > 0) {
    const box = add(card, 'div', 'mcard-works');
    const head = add(box, 'div', 'mcard-works-head');
    add(head, opt.links ? 'h2' : 'p', 'mcard-works-title', '포트폴리오'); // 공개 페이지에서는 소제목(h2)
    add(head, 'span', 'mcard-works-count', '자료 ' + works.length + '개');
    const list = add(box, 'ul', 'mcard-works-list');

    works.forEach(function (work) {
      const item = add(list, 'li', 'mcard-work');
      add(item, 'span', 'mcard-work-badge tone-' + work.tone, work.badge).setAttribute('aria-hidden', 'true'); // 종류는 아래 글자로도 알려 줌
      const text = add(item, 'div', 'mcard-work-text');
      add(text, 'p', 'mcard-work-name', work.title);
      add(text, 'p', 'mcard-work-meta', work.meta);
      const buttons = add(item, 'div', 'mcard-work-buttons');

      const viewable = work.kind === 'link' || Boolean(work.preview); // PPT·한글은 브라우저가 미리 보여 주지 못해서 '받기'만
      if (!opt.links) {                    // 미리보기에서는 모양만 보여 줌
        if (viewable) add(buttons, 'span', 'mcard-work-btn', '보기');
        if (work.kind === 'file') add(buttons, 'span', 'mcard-work-btn is-strong', '받기');
        return;
      }
      if (work.kind === 'link') {          // 영상·링크: 새 탭으로 열기
        const view = add(buttons, 'a', 'mcard-work-btn', '보기');
        view.href = work.url;
        view.target = '_blank';
        view.rel = 'noopener';
        view.setAttribute('aria-label', work.title + ' 보기 (새 창)');
        return;
      }
      // 파일: 보기·받기 (눌렀을 때 할 일은 view_script.js가 붙임). 미리 볼 수 없는 형식은 받기만
      [['view', '보기', ''], ['download', '받기', ' is-strong']].filter(function (info) {
        return info[0] !== 'view' || viewable;
      }).forEach(function (info) {
        const button = add(buttons, 'button', 'mcard-work-btn' + info[2], info[1]);
        button.type = 'button';
        button.dataset.fileId = work.id;
        button.dataset.action = info[0];
        button.setAttribute('aria-label', work.title + ' ' + info[1]); // 어떤 파일의 버튼인지 화면 낭독기에 알려 줌
      });
    });
  }
}


// ===== 파일 내려받기 =====
// 파일(blob)을 내려받게 함: 임시 주소를 가진 링크를 만들어 대신 눌러 줌
function downloadBlob(blob, fileName) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); // 파일을 가리키는 임시 주소
  link.download = fileName;              // 내려받을 파일 이름
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () {
    URL.revokeObjectURL(link.href);      // 임시 주소 정리
  }, 1000);
}


// ===== 포트폴리오 파일 보관함 (서버 또는 IndexedDB) =====
// 서버 모드(node server.js로 연 경우)에는 올린 파일을 서버에 보관해서, 어느 기기에서 연 명함 페이지에서도 보기·받기가 된다.
// 데모 모드(파일을 바로 연 경우)에는 서버가 없어서 올린 파일을 이 브라우저의 IndexedDB에만 보관한다.
// 그래서 데모 모드에서는 같은 브라우저에서 연 명함 페이지에서만 보기·받기가 되고, 다른 기기에서는 받을 수 없다.
const FILE_DB_NAME = 'onlineCardFiles';

// 서버 모드인지 (api_script.js의 API가 서버를 찾았는지. API가 없는 페이지에서는 데모 모드)
function useServerFiles() {
  return typeof API !== 'undefined' && API.isServer();
}
const memoryFiles = new Map(); // IndexedDB를 못 쓰는 브라우저에서 임시로 쓰는 보관함 (새로고침하면 사라짐)
let fileDbPromise = null;

// 보관함 열기 (한 번 연 것은 다시 씀)
function openFileDb() {
  if (!fileDbPromise) {
    fileDbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB를 쓸 수 없는 브라우저'));
        return;
      }
      const request = indexedDB.open(FILE_DB_NAME, 1);
      request.onupgradeneeded = function () {
        request.result.createObjectStore('files'); // 처음 열 때 'files' 칸을 만듦 (키: 파일 id)
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error);
      };
    });
  }
  return fileDbPromise;
}

// 보관함에 요청 하나를 보내고 결과를 돌려받는 도우미 (mode: 'readonly' 읽기만, 'readwrite' 쓰기)
function fileDbRequest(mode, work) {
  return openFileDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction('files', mode);
      const request = work(tx.objectStore('files'));
      tx.oncomplete = function () {
        resolve(request.result);
      };
      tx.onerror = function () {
        reject(tx.error);
      };
      tx.onabort = function () {
        reject(tx.error);
      };
    });
  });
}

// 파일 보관: 보관함에 저장했으면 true, 못 해서 메모리에만 뒀으면 false
// 서버 모드: 서버에 올리고 true (못 올리면 API.ApiError로 실패를 알림. name: 파일 이름, 없으면 blob.name)
function saveFile(id, blob, name) {
  if (useServerFiles()) {
    return API.uploadFile(id, blob, name || blob.name).then(function () {
      return true;
    });
  }
  return fileDbRequest('readwrite', function (store) {
    return store.put(blob, id);
  }).then(function () {
    return true;
  }, function () {
    memoryFiles.set(id, blob);
    return false;
  });
}

// 파일 꺼내기: 없으면 null (서버 모드: 서버에서 받아 옴, 없거나 못 받으면 null)
// 데모 모드: 이 브라우저 보관함에 없으면 사이트에 미리 올려 둔 예시 파일(demo/files/<id>)을 찾아봄
function loadFile(id) {
  if (useServerFiles()) return API.loadFile(id);
  if (memoryFiles.has(id)) return Promise.resolve(memoryFiles.get(id));
  return fileDbRequest('readonly', function (store) {
    return store.get(id);
  }).then(function (blob) {
    return blob || null;
  }, function () {
    return null;
  }).then(function (blob) {
    return blob || loadDemoFile(id);
  });
}

// 사이트에 함께 올린 예시 파일 (GitHub Pages 같은 웹 주소로 연 데모에서만. 파일로 연 페이지는 받을 수 없음)
function loadDemoFile(id) {
  if (!/^https?:$/.test(location.protocol) || !/^[a-z0-9]{4,40}$/.test(String(id))) return Promise.resolve(null);
  return fetch('demo/files/' + encodeURIComponent(id)).then(function (response) {
    return response.ok ? response.blob() : null;
  }).catch(function () {
    return null;
  });
}

// 파일 하나 지우기 (서버 모드: 서버에서 지움, 못 지워도 화면은 그대로 진행)
function deleteFile(id) {
  if (useServerFiles()) {
    return API.deleteFile(id).catch(function () {});
  }
  memoryFiles.delete(id);
  return fileDbRequest('readwrite', function (store) {
    return store.delete(id);
  }).catch(function () {});
}

// 파일 모두 지우기 (서버 모드: 아무것도 안 함 — 서버의 파일은 명함을 지우거나 탈퇴할 때 서버가 함께 지움)
function clearFiles() {
  if (useServerFiles()) return Promise.resolve();
  memoryFiles.clear();
  return fileDbRequest('readwrite', function (store) {
    return store.clear();
  }).catch(function () {});
}

// ===== 프로필 사진 =====
// 명함의 photo 칸에는 파일 보관함(서버 또는 이 브라우저)에 넣은 사진의 파일 id만 들어간다.
// 사진은 card_script.js가 가운데를 정사각형으로 잘라 줄인 JPEG로 만들어 saveFile로 넣는다.
// 공개 정보(주소)에도 id만 들어가므로, 데모 모드에서는 만든 사람 브라우저에서만 사진이 보이고 다른 기기에서는 이름 첫 글자가 보인다.

// 프로필 사진 파일 id가 올바른 모양인지: 맞으면 id, 아니면 '' (주소에 엉뚱한 값이 섞여 와도 걸러짐)
function photoFileId(value) {
  const id = String(value || '');
  return /^[a-z0-9]{4,40}$/.test(id) ? id : '';
}

// 데모 모드: 파일 id → 사진의 임시 주소(Promise). 미리보기를 다시 그릴 때마다 새로 만들지 않고 한 번 만든 주소를 계속 씀
const photoUrls = new Map();

// 사진을 img로 만들어 box(.mcard-avatar 등) 안에 넣음 (alt: 대체 텍스트, 장식이면 '')
//   서버 모드: 파일 주소를 바로 넣음 / 데모 모드: 이 브라우저 보관함에서 꺼낸 뒤에 넣음
//   못 불러오면(지운 사진, 다른 기기에서 연 데모 명함) img를 넣지 않거나 지워서, 뒤에 있는 첫 글자가 그대로 보임
function showPhoto(box, id, alt) {
  const img = document.createElement('img');
  img.className = 'mcard-photo';
  img.alt = alt;
  img.addEventListener('error', function () {
    img.remove();                            // 깨진 그림 표시 대신 첫 글자
  });
  if (useServerFiles()) {
    img.src = '/api/files/' + encodeURIComponent(id); // 주인이거나, 공개 명함에 넣은 사진이면 서버가 보내 줌
    box.appendChild(img);
    return;
  }
  if (!photoUrls.has(id)) {
    photoUrls.set(id, loadFile(id).then(function (blob) {
      if (!blob) photoUrls.delete(id);       // 못 꺼냈으면 기억하지 않음 (다음에 다시 꺼내 봄)
      return blob ? URL.createObjectURL(blob) : '';
    }));
  }
  photoUrls.get(id).then(function (url) {
    if (!url) return;
    img.src = url;
    box.appendChild(img);
  });
}

// 데모 모드에서 사진 파일을 지울 때: 만들어 둔 임시 주소도 정리
function forgetPhoto(id) {
  const url = photoUrls.get(id);
  photoUrls.delete(id);
  if (url) {
    url.then(function (href) {
      if (href) URL.revokeObjectURL(href);
    });
  }
}

// 파일 미리보기 창(<dialog class="file-dialog">)을 채워서 엶
//   work: cleanWork가 돌려준 파일 정보, blob: loadFile로 꺼낸 파일 (없으면 null)
function showFileDialog(dialog, work, blob) {
  const body = dialog.querySelector('.file-dialog-body');
  const download = dialog.querySelector('.file-dialog-download');
  const urls = []; // 창을 닫을 때 정리할 임시 주소들

  if (dialog.cleanup) dialog.cleanup(); // 전에 열었던 파일의 내용과 임시 주소부터 정리
  dialog.cleanup = function () {
    body.replaceChildren();
    urls.forEach(function (url) {
      URL.revokeObjectURL(url);
    });
    dialog.cleanup = null;
  };
  if (!dialog.dataset.ready) {          // 닫힐 때 정리하는 일은 한 번만 등록
    dialog.addEventListener('close', function () {
      if (dialog.cleanup && !dialog.open) dialog.cleanup(); // 닫히자마자 다른 파일을 열었으면 새 내용은 남겨 둠
    });
    dialog.dataset.ready = '1';
  }

  function tempUrl(file) {
    const url = URL.createObjectURL(file);
    urls.push(url);
    return url;
  }
  function message(text) {
    const p = document.createElement('p');
    p.className = 'file-dialog-message';
    p.textContent = text;
    body.appendChild(p);
  }

  dialog.querySelector('.file-dialog-title').textContent = work.title;

  if (!blob) {
    message(useServerFiles()
      ? '파일을 불러오지 못했어요. 인터넷 연결을 확인하거나 잠시 뒤에 다시 시도해 주세요.'      // 서버에서 받아 오지 못함
      : '이 파일은 명함을 만든 사람의 브라우저에만 보관돼 있어서, 이 기기에서는 열 수 없어요.'); // 데모 모드: 만든 사람 브라우저에만 있음
    download.hidden = true;
  } else {
    if (work.preview === 'image') {
      const img = document.createElement('img');
      img.src = tempUrl(blob);
      img.alt = work.title + ' 미리보기';
      body.appendChild(img);
    } else if (work.preview === 'pdf') {
      // PDF를 창 안에 넣으면 브라우저의 PDF 보기 칸이 키보드 포커스를 붙잡아 Esc로 창을 닫을 수 없어서, 새 탭으로 연다
      const box = document.createElement('div');
      box.className = 'file-dialog-pdf';
      const badge = document.createElement('span');
      badge.className = 'mcard-work-badge tone-pdf';
      badge.textContent = 'PDF';
      badge.setAttribute('aria-hidden', 'true');
      const text = document.createElement('p');
      text.textContent = 'PDF는 새 탭에서 크게 볼 수 있어요.';
      const open = document.createElement('a');
      open.className = 'file-dialog-open';
      open.textContent = '새 탭에서 보기';
      open.href = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })); // PDF로만 열리게 형식을 정해 줌
      open.target = '_blank';
      open.rel = 'noopener';
      setTimeout(function () {
        URL.revokeObjectURL(open.href);   // 새 탭이 다 읽을 시간을 넉넉히 둔 뒤 정리
      }, 10 * 60 * 1000);
      box.append(badge, text, open);
      body.appendChild(box);
    } else {
      message(work.badge + ' 파일은 브라우저에서 미리 볼 수 없어요. 받기를 눌러 원본 파일로 확인해 주세요.');
    }
    download.href = tempUrl(blob);
    download.download = work.fileName; // 제목을 바꿨어도 원래 파일 이름으로 내려받기
    download.hidden = false;
  }

  if (!dialog.open) dialog.showModal(); // 모달로 열기: 포커스가 창 안(닫기 버튼)으로 들어가고 Esc로 닫힘
  dialog.querySelector('.file-dialog-close').focus(); // PDF 보기 칸이 포커스를 가져가지 않게 닫기 버튼에 둠
}
