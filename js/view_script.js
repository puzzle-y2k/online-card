// ===== 공개 명함 페이지 (view.html) =====
// 명함을 받은 사람이 QR을 찍거나 주소를 눌러 여는 페이지다. 명함 정보를 얻는 길은 두 가지다.
//   1. 서버 모드 /c/k3x9a2q : 서버가 <script type="application/json" id="cardData">에 명함 정보를 넣어 보낸다.
//      제목·설명·공유 미리보기(OG)도 서버가 미리 넣어 두므로 여기서는 다시 넣지 않는다.
//      명함이 열린 것과 버튼을 누른 것은 API.track으로 통계에 보낸다 (무슨 일이 있었는지만, 누가 했는지는 보내지 않음).
//   2. 주소 모드 view.html#<명함 정보> : 옛 주소와 데모 모드. 주소의 # 뒤를 decodeCard로 풀어서 그리고, 통계는 보내지 않는다.
// 불러오는 순서: api_script.js → template_script.js(renderCard 등) → 이 파일 → QR 라이브러리
// 다른 스크립트와 이름(card, data 등)이 겹치지 않게 전체를 함수 하나로 감싸서 바로 실행한다.
(function () {
  'use strict';

  const SITE_NAME = '온라인 명함';
  const hasApi = typeof API !== 'undefined';                // api_script.js를 불러왔는지
  const canRender = typeof renderCard === 'function';       // template_script.js를 불러왔는지 (인터넷이 끊기면 못 불러올 수 있음)

  // 화면 요소
  const cardBox = document.querySelector('.mcard');
  const tools = document.querySelector('.view-tools');
  const statePanel = document.querySelector('.view-state');
  const footer = document.querySelector('.view-footer');
  const promo = document.querySelector('.promo');
  const footerNote = document.querySelector('.footer-note');
  const toast = document.querySelector('.toast');
  const qrDialog = document.querySelector('.qr-dialog');
  const qrCanvas = qrDialog.querySelector('.qr-canvas');
  const qrMessage = qrDialog.querySelector('.qr-message');
  const qrStatus = qrDialog.querySelector('.sheet-status');
  const fileDialog = document.querySelector('.file-dialog');
  const updatedLine = document.querySelector('.view-updated');
  const addressForm = statePanel.querySelector('.state-form');
  const addressInput = addressForm.querySelector('.state-input');
  const addressError = addressForm.querySelector('.state-error');
  let addressErrorText = '';                                // 지금 안내 화면에서 주소를 알아보지 못했을 때 보여 줄 문장

  // 명함을 열 수 없을 때 보여 줄 안내 (inactive는 회사 이름을 넣어야 해서 stateText에서 만듦)
  //   desc는 문장 목록: 한 문장씩 줄을 바꿔 보여 줌 (문장 중간에서 줄이 바뀌지 않게)
  //   form: '주소를 고쳐서 다시 열기' 칸 (먼저 할 일). 보조 링크 '무료 명함 만들기'는 그 아래에 작게
  //   명함을 여는 곳은 이 페이지 어디서나(안내 문장, 입력칸, 오류 문장) 대시보드와 같은 '주소'라고 부름
  const STATES = {
    missing: {                                               // 서버에 없는 주소 (지운 명함, 잘못 입력한 주소)
      art: 'missing',
      title: '명함을 찾을 수 없어요',
      desc: ['명함이 지워졌거나 주소가 잘못된 것 같아요.', '주소를 고쳐서 다시 열 수 있어요.'],
      form: {
        label: '명함 주소',
        value: function () {
          return readableAddress(location.host + location.pathname); // 지금 연 주소를 그대로 넣어 둠 (틀린 글자를 찾기 쉽게)
        },
        placeholder: '예: ' + location.host + '/c/kim-haneul',
        button: '이 주소로 다시 열기',
        error: '명함 주소를 알아보지 못했어요. /c/ 뒤에 영문 소문자·숫자·하이픈(-)으로 된 주소를 입력해 주세요.'
      },
      boxTitle: '이런 경우일 수 있어요',
      hints: [
        '주소를 직접 입력했다면 글자 하나가 틀렸을 수 있어요.',
        '명함 주인이 명함을 지웠다면 더는 열 수 없어요. 명함을 준 사람에게 새 주소를 물어봐 주세요.'
      ]
    },
    broken: {                                                // view.html# 뒤의 정보가 없거나 잘림
      art: 'missing',
      title: '명함을 찾을 수 없어요',
      desc: ['주소에서 명함 정보를 읽지 못했어요.', '받은 주소 전체를 붙여 넣어 다시 열 수 있어요.'],
      form: {
        label: '받은 주소',
        value: function () {
          return '';
        },
        placeholder: '받은 주소 전체를 붙여 넣어 주세요',
        button: '이 주소로 열기',
        error: '명함 정보를 읽지 못했어요. 주소가 잘리지 않게 전체를 다시 복사해서 붙여 넣어 주세요.'
      },
      boxTitle: '이런 경우일 수 있어요',
      hints: [
        '메신저나 메일에서 긴 주소가 두 줄로 나뉘면 중간이 잘릴 수 있어요.',
        '명함을 준 사람에게 주소를 다시 받아 주세요.'
      ]
    },
    failed: {                                                // 명함 그리기 코드를 못 불러옴
      art: 'missing',
      title: '명함을 불러오지 못했어요',
      desc: ['인터넷 연결을 확인한 뒤 다시 불러와 주세요.'],
      retry: true,
      boxTitle: '이렇게 해 보세요',
      hints: [
        '와이파이나 모바일 데이터가 켜져 있는지 확인해 주세요.',
        '잠시 뒤에 다시 열어 주세요.'
      ]
    }
  };


  // ===== 1. 명함 정보 읽기 =====
  // → { from: 'server'|'hash', status: 'ok'|'missing'|'inactive'|'broken'|'failed', card, slug, company }
  function readPage() {
    const box = document.getElementById('cardData');        // 서버가 넣어 준 명함 정보 칸 (/c/주소로 열었을 때만 있음)
    if (box) {
      let payload = null;
      try {
        payload = JSON.parse(box.textContent);
      } catch (error) {
        payload = null;                                     // 망가진 정보면 '찾을 수 없어요'로
      }
      const info = payload && typeof payload === 'object' ? payload : {};
      if (info.status === 'ok' && info.card && typeof info.card === 'object' && info.card.name) {
        return { from: 'server', status: canRender ? 'ok' : 'failed', card: info.card, slug: String(info.slug || '') };
      }
      if (info.status === 'inactive') return { from: 'server', status: 'inactive', company: String(info.company || '') };
      return { from: 'server', status: 'missing' };
    }
    if (!canRender) return { from: 'hash', status: 'failed' };
    const data = decodeCard(location.hash.slice(1));        // 주소의 # 뒤 (card.html에서 발행할 때 encodeCard로 넣은 것)
    if (data && data.name) return { from: 'hash', status: 'ok', card: data, slug: '' };
    return { from: 'hash', status: 'broken' };
  }

  const page = readPage();
  const serverPage = page.from === 'server';                // /c/주소로 연 페이지인지 (통계를 세는 곳)

  // Vercel 조회수 카운터로 세는 데모 주소인지 (api/counter.js, docs/VERCEL.md)
  //   명함을 만든 사이트에 조회수 함수가 있으면 주소(view.html#…)의 명함 정보에 공개 값 sid(statId)가 들어 있다
  //   명함을 만든 브라우저(그 명함이 이 브라우저 localStorage에 있음)에서 연 것은 주인이 본 것이라 세지 않는다
  const counterSid = !serverPage && page.status === 'ok' && hasApi && /^[A-Za-z0-9_-]{16}$/.test(String(page.card.sid || '')) ? page.card.sid : '';
  const counterPage = Boolean(counterSid) && !isOwnCard(counterSid);

  // 이 브라우저가 만든 명함인지: 대시보드(card_script.js)가 저장한 명함 목록 onlineCards에 같은 statId가 있는지
  function isOwnCard(sid) {
    try {
      const list = JSON.parse(localStorage.getItem('onlineCards'));
      return Array.isArray(list) && list.some(function (card) {
        return card && card.statId === sid;
      });
    } catch (error) {
      return false;                                         // 저장소를 못 읽으면 남이 연 것으로 봄
    }
  }

  // 서버 모드인지 알아보기 (포트폴리오 파일을 서버에서 받을지, 이 브라우저에서 꺼낼지 정할 때 씀)
  //   서버가 그린 페이지라도 API의 모드가 정해져야 template_script.js의 loadFile이 서버로 감
  const modeReady = hasApi ? API.detect() : Promise.resolve('local');

  // '무료 명함 만들기' 링크: 서버 모드면 회원가입 화면, 데모 모드면 로그인 화면(test/test)
  function setSignupLinks(mode) {
    document.querySelectorAll('[data-signup]').forEach(function (link) {
      link.setAttribute('href', mode === 'server' ? 'index.html#signup' : 'index.html');
    });
  }
  if (serverPage) setSignupLinks('server');
  else modeReady.then(setSignupLinks);

  // 사람이 읽기 좋은 주소: %EC%BD%94 같은 글자를 한글로 되돌림 (망가진 % 글자면 그대로)
  function readableAddress(text) {
    try {
      return decodeURI(String(text));
    } catch (error) {
      return String(text);
    }
  }


  // ===== 2. 화면 그리기 =====
  // 명함 보여 주기
  function showCard() {
    const data = page.card;
    try {
      renderCard(cardBox, data, { links: true });           // 실제로 눌리는 링크로 그림 (template_script.js)
    } catch (error) {
      showState(serverPage ? 'missing' : 'broken');         // 그릴 수 없는 정보 (주소를 누가 꾸민 경우 등)
      return;
    }
    markNewWindowLinks();
    showUpdated(data.updatedAt);
    cardBox.hidden = false;
    tools.hidden = false;
    promo.hidden = false;
    footerNote.hidden = !(serverPage || counterSid);        // 열람 통계 안내: 통계를 세는 페이지(/c/ 주소, 조회수 카운터가 있는 데모 주소)에서만
    if (!serverPage) addHeadTags(data);                     // 주소 모드: 탭 제목·공유용 정보를 여기서 넣음 (서버 모드는 서버가 이미 넣음)

    cardBox.addEventListener('click', onCardClick);         // 명함 안의 버튼은 이벤트 위임으로 한 번에 처리
    cardBox.addEventListener('auxclick', onCardAuxClick);
    tools.querySelector('[data-tool="share"]').addEventListener('click', shareCard);
    tools.querySelector('[data-tool="qr"]').addEventListener('click', openQrDialog);
    sendView();
  }

  // 새 탭으로 열리는 링크(SNS 로고)에 '(새 창)'을 붙여 화면 낭독기에 알려 줌
  // renderCard가 이미 이름을 붙였으면(aria-label, 또는 이름에 '새 창'이 들어 있으면) 그대로 둠 → 두 번 붙지 않음
  function markNewWindowLinks() {
    cardBox.querySelectorAll('a[target="_blank"]').forEach(function (link) {
      if (link.hasAttribute('aria-label')) return;
      const logo = link.querySelector('img');
      const name = ((logo && logo.alt) || link.textContent).trim();
      if (name && !/새 창/.test(link.textContent + ' ' + name)) link.setAttribute('aria-label', name + ' (새 창)'); // 예: '인스타그램 (새 창)'
    });
  }

  // 명함 아래 '최종 수정 2026.11.30' 줄: 받는 사람이 최신 정보인지 알 수 있게 (날짜 모양이 아니면 보여 주지 않음)
  function showUpdated(value) {
    const match = /^(\d{4})[.-](\d{1,2})[.-](\d{1,2})/.exec(String(value || '').trim()); // '2026.11.30' 또는 '2026-11-30'
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12 || Number(match[3]) < 1 || Number(match[3]) > 31) return;
    const month = match[2].padStart(2, '0');
    const day = match[3].padStart(2, '0');
    const time = updatedLine.querySelector('time');
    time.textContent = match[1] + '.' + month + '.' + day;
    time.dateTime = match[1] + '-' + month + '-' + day;     // 기계가 읽는 날짜 (datetime 속성)
    updatedLine.hidden = false;
  }

  // <head>의 meta 태그를 넣거나 바꿈 (attr: 'name' 또는 'property')
  function setMeta(attr, key, content) {
    let meta = document.head.querySelector('meta[' + attr + '="' + key + '"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute(attr, key);
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', content);
  }

  // 주소 모드에서만: 탭 제목·설명·공유 미리보기를 명함 정보로 넣음 (화면에 보이는 정보로만 만듦)
  function addHeadTags(data) {
    const headline = cardHeadline(data);                    // '김하늘 | 브랜드 디자이너 · 하늘스튜디오'
    const summary = cardSummary(data);
    document.title = headline + ' - ' + SITE_NAME;
    setMeta('name', 'description', summary);
    setMeta('property', 'og:title', headline);
    setMeta('property', 'og:description', summary);
    setMeta('property', 'og:type', 'profile');
  }

  // 명함을 열 수 없을 때의 안내 글자
  function stateText(status) {
    if (status !== 'inactive') return STATES[status] || STATES.missing;
    const company = page.company;                           // 직원 명함을 정리한 회사 이름 (없을 수 있음)
    return {
      art: 'inactive',
      title: '더 이상 사용하지 않는 명함이에요',
      desc: company
        ? [company + '에서 이 명함을 더 이상 쓰지 않아요.', '담당자가 바뀌었을 수 있어요.']
        : ['명함 주인이 이 명함을 더 이상 쓰지 않아요.'],
      // 먼저 할 일: 회사 연락처 찾아보기 (서버가 알려 주는 정보는 회사 이름뿐이라, 국내에서 가장 많이 쓰는 네이버 검색으로 안내)
      search: company ? {
        href: 'https://search.naver.com/search.naver?query=' + encodeURIComponent(company),
        label: '네이버에서 ‘' + company + '’ 찾아보기'
      } : null,
      boxTitle: company ? company + '에 문의해 보세요' : '이렇게 해 보세요',
      hints: [
        '회사 대표 전화나 홈페이지에서 새 담당자를 안내받을 수 있어요.',
        '명함을 준 사람에게 새 명함 주소를 물어봐 주세요.'
      ]
    };
  }

  // 안내 화면 보여 주기 (글자는 모두 textContent로 넣음: 회사 이름에 HTML이 섞여 와도 글자로만 보임)
  function showState(status) {
    const text = stateText(status);
    statePanel.querySelectorAll('[data-art]').forEach(function (art) {
      if (art.dataset.art === text.art) art.removeAttribute('hidden'); // svg에는 hidden 속성값(art.hidden)이 없어서 속성으로 바꿈
      else art.setAttribute('hidden', '');
    });
    statePanel.querySelector('.state-title').textContent = text.title;
    const desc = statePanel.querySelector('.state-desc');
    desc.replaceChildren();
    text.desc.forEach(function (sentence) {
      const line = document.createElement('span');
      line.className = 'state-line';                        // 한 문장 = 한 줄 (CSS에서 block)
      line.textContent = sentence;
      desc.appendChild(line);
    });
    statePanel.querySelector('.state-box-title').textContent = text.boxTitle;
    const list = statePanel.querySelector('.state-hints');
    list.replaceChildren();
    text.hints.forEach(function (hint) {
      const item = document.createElement('li');
      item.textContent = hint;
      list.appendChild(item);
    });
    // 먼저 할 일 (상황마다 하나): 주소 고쳐 다시 열기 · 회사 찾아보기 · 다시 불러오기
    addressForm.hidden = !text.form;
    if (text.form) {
      addressForm.querySelector('.state-label-text').textContent = text.form.label; // 칸 이름만 바꿈 (옆의 필수 표시 * 는 그대로)
      addressForm.querySelector('.state-submit').textContent = text.form.button;
      addressInput.value = text.form.value();
      addressInput.placeholder = text.form.placeholder;
      addressErrorText = text.form.error;
    }
    const search = statePanel.querySelector('.state-search');
    search.hidden = !text.search;
    if (text.search) {
      search.href = text.search.href;
      search.querySelector('.state-search-text').textContent = text.search.label; // 회사 이름도 글자로만 넣음
    }
    statePanel.querySelector('.state-retry').hidden = !text.retry;
    statePanel.querySelector('.state-signup').hidden = Boolean(text.retry); // 인터넷이 끊긴 상황에서는 가입 링크가 쓸모없음
    cardBox.hidden = true;
    updatedLine.hidden = true;
    tools.hidden = true;
    promo.hidden = true;                                    // 안내 화면에는 같은 버튼이 이미 있음
    footerNote.hidden = true;
    statePanel.hidden = false;
    if (!serverPage) document.title = text.title + ' - ' + SITE_NAME; // 서버 모드는 서버가 제목을 정해 보냄
  }

  statePanel.querySelector('.state-retry').addEventListener('click', function () {
    location.reload();                                      // 페이지를 처음부터 다시 불러옴
  });

  // 입력한 주소에서 열 곳 찾기 → 이 사이트 안의 명함 페이지 주소, 알아보지 못하면 ''
  //   다른 사이트 주소를 넣어도 그 사이트로 보내지 않고, 명함 주소 부분(/c/… 또는 # 뒤)만 꺼내 씀
  //   '…/view.html#<명함 정보>' 또는 '#' 뒤 글자만 → view.html#<명함 정보> (정보가 통째로 든 옛 주소)
  //   '…/c/kim-haneul' 또는 'kim-haneul'      → /c/kim-haneul (서버 모드에서만)
  function addressTarget(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const hashAt = text.indexOf('#');
    const code = (hashAt >= 0 ? text.slice(hashAt + 1) : text).replace(/\s+/g, ''); // 두 줄로 나뉘어 붙여 넣은 주소도 이어 붙임
    const data = code ? decodeCard(code) : null;
    if (data && data.name) return 'view.html#' + code;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return ''; // 파일로 연 데모 페이지에는 /c/ 주소가 없음
    const match = /(?:^|\/)c\/([A-Za-z0-9-]{1,40})\/?(?:[?#]|$)/.exec(text) || /^([A-Za-z0-9-]{1,40})$/.exec(text);
    return match ? '/c/' + match[1].toLowerCase() : '';
  }

  addressForm.addEventListener('submit', function (event) {
    event.preventDefault();                                 // 폼을 서버로 보내지 않고 여기서 처리
    const target = addressTarget(addressInput.value);
    if (!target) {
      addressInput.setAttribute('aria-invalid', 'true');   // 화면 낭독기에 '잘못된 값'이라고 알림 (빨간 테두리와 오류 문장도 함께)
      setLiveText(addressError, addressErrorText);
      addressInput.focus();
      return;
    }
    location.assign(target);                                // 같은 사이트 안의 명함 페이지로 이동
  });

  addressInput.addEventListener('input', function () {
    if (addressInput.getAttribute('aria-invalid') !== 'true') return;
    addressInput.removeAttribute('aria-invalid');           // 고치기 시작하면 오류 표시를 지움
    addressError.textContent = '';
  });


  // ===== 3. 통계 보내기 (서버 모드, 또는 Vercel 조회수 카운터가 있는 데모 주소) =====
  const query = new URLSearchParams(location.search);
  const visitSource = query.get('src') || '';                  // 어디서 왔는지 표시 (QR로 열면 'qr')

  // 통계 한 건 보내기: 서버 모드는 서버로, 카운터가 있는 데모 주소는 /api/counter로. 그 밖(파일로 연 데모 등)은 보내지 않음
  function track(type, extra) {
    if (page.status !== 'ok' || !hasApi) return;
    const info = extra || {};
    if (serverPage) {
      if (page.slug) API.track(page.slug, type, info);      // 기다리지 않고 보내기만 함 (실패해도 화면은 그대로)
    } else if (counterPage) {
      API.countEvent(counterSid, type, info.src);           // 명함 주인의 브라우저에서 연 것은 counterPage가 false라 보내지 않음
    }
  }

  // 명함이 열렸다고 알림 (한 번만)
  function sendView() {
    if (!serverPage && !counterSid) return;
    function send() {
      track('view', { src: visitSource });                  // 서버가 QR·링크 가운데 하나로 나눔
      cleanAddress();
    }
    if (document.prerendering) {
      document.addEventListener('prerenderingchange', send, { once: true }); // 브라우저가 미리 불러 둔 페이지는 실제로 볼 때 셈
    } else {
      send();
    }
  }

  // 주소창의 ?src=qr 같은 출처 표시를 지움: 기록한 뒤에는 필요 없고,
  // 그대로 두면 이 주소를 복사해 나눴을 때 받은 사람의 방문까지 'QR 스캔'으로 잘못 세지기 때문
  function cleanAddress() {
    if (!window.history || typeof history.replaceState !== 'function') return;
    const url = new URL(location.href);
    const keys = Array.from(url.searchParams.keys()).filter(function (key) {
      return key === 'src' || /^utm_/.test(key);            // src, utm_source, utm_medium …
    });
    if (keys.length === 0) return;
    keys.forEach(function (key) {
      url.searchParams.delete(key);
    });
    history.replaceState(history.state, '', url.href);      // 페이지를 다시 불러오지 않고 주소만 바꿈 (전체 주소라서 기준 주소의 영향 없음)
  }

  // 명함 안에서 누른 것이 어떤 통계 항목인지 ('' = 세지 않음). renderCard가 만드는 모양을 기준으로 함
  function eventTypeOf(target) {
    if (target.closest('.mcard-save')) return 'saves';      // 연락처 저장
    if (target.closest('.mcard-sns')) return 'sns';         // SNS 로고
    if (target.closest('.mcard-works')) return 'works';     // 포트폴리오 보기·받기
    const href = target.getAttribute('href') || '';
    if (/^tel:/i.test(href)) return 'call';                 // 전화
    if (/^sms:/i.test(href)) return 'sms';                  // 문자
    if (/^mailto:/i.test(href)) return 'email';             // 이메일
    return '';
  }

  // 명함 안을 눌렀을 때: 통계를 보내고, 연락처 저장·파일 보기/받기 버튼이면 그 일을 함
  function onCardClick(event) {
    const target = event.target.closest('a, button');
    if (!target || !cardBox.contains(target)) return;
    const type = eventTypeOf(target);
    if (type) track(type);
    if (target.classList.contains('mcard-save')) saveContact();
    else if (target.dataset.fileId) openFile(target);       // 포트폴리오 파일 (영상·링크는 a 태그라 브라우저가 새 탭으로 엶)
  }

  // 가운데 버튼(휠)으로 링크를 새 탭에 열면 click 대신 auxclick이 일어남
  function onCardAuxClick(event) {
    if (event.button !== 1) return;
    const link = event.target.closest('a[href]');
    if (!link || !cardBox.contains(link)) return;
    const type = eventTypeOf(link);
    if (type) track(type);
  }


  // ===== 4. 연락처 저장 (vCard) =====
  // 명함 정보는 누구나 꾸밀 수 있다 (주소의 # 뒤, 서버에 저장한 글자). 값 안에 줄바꿈이 그대로 들어가면
  // 연락처 앱이 그 뒤를 새 줄로 읽어서 'TEL:가짜 번호'나 두 번째 연락처(BEGIN:VCARD)를 끼워 넣을 수 있다.
  const LINE_BREAKS = new RegExp('\\r\\n|[\\r\\n\\u0085\\u2028\\u2029]', 'g');          // CRLF, CR, LF, NEL, 줄·문단 구분 문자
  const CONTROL_CHARS = new RegExp('[\\u0000-\\u0008\\u000B-\\u001F\\u007F-\\u009F]', 'g'); // 탭·줄바꿈을 뺀 나머지 제어 문자

  // vCard 값으로 안전하게: 줄바꿈은 모두 글자 '\n'으로, 다른 제어 문자는 지우고, 특수문자(\ , ;) 앞에 \를 붙임
  function vcardText(text) {
    return String(text)
      .replace(LINE_BREAKS, '\n')                          // 줄바꿈 모양을 하나(\n)로 모은 뒤
      .replace(CONTROL_CHARS, '')                          // 눈에 안 보이는 제어 문자는 지움
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')                               // 줄바꿈은 vCard 규칙대로 글자 '\n'으로 (진짜 줄이 바뀌지 않게)
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  // 주소 줄(URL:)에 넣을 값: 주소에는 줄바꿈·제어 문자가 있을 수 없으므로 혹시 섞여 있으면 지움
  function vcardUrl(url) {
    return String(url).replace(LINE_BREAKS, '').replace(CONTROL_CHARS, '');
  }

  // 명함 정보로 vCard 파일 내용(글자)을 만듦 (pageUrl: 바뀌지 않는 명함 주소, 주소 모드면 '')
  function buildVcard(info, pageUrl) {
    const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
    lines.push('N:' + vcardText(info.name) + ';;;;');                // 이름 (성과 이름을 나누지 않고 통째로)
    lines.push('FN:' + vcardText(info.name));                         // 연락처에 보일 이름
    if (info.company) lines.push('ORG:' + vcardText(info.company));   // 회사
    if (info.title) lines.push('TITLE:' + vcardText(info.title));     // 직함
    if (info.phone && isPhone(info.phone)) {
      lines.push('TEL;TYPE=CELL:' + String(info.phone).replace(/[^0-9+]/g, '')); // 휴대폰 (숫자와 +만)
    }
    if (info.email && isEmail(info.email)) {
      lines.push('EMAIL;TYPE=INTERNET:' + vcardText(info.email));     // 이메일
    }
    if (pageUrl) lines.push('URL:' + vcardUrl(pageUrl));              // 온라인 명함 주소: 정보가 바뀌어도 여기서 최신 명함을 볼 수 있음
    (Array.isArray(info.sns) ? info.sns : []).forEach(function (item) {
      const sns = detectSns(item && item.url);                        // 지원하는 SNS 주소만
      if (sns) lines.push('URL:' + vcardUrl(sns.url));
    });
    if (info.intro) lines.push('NOTE:' + vcardText(info.intro));      // 한 줄 소개
    lines.push('END:VCARD');
    return lines.join('\r\n');                                        // vCard는 줄바꿈을 \r\n으로
  }

  // 연락처 저장 버튼: 휴대폰 연락처에 바로 넣을 수 있는 vCard(.vcf) 파일을 내려받게 함 (downloadBlob은 template_script.js)
  function saveContact() {
    const info = page.card;
    const file = new Blob([buildVcard(info, serverPage ? shareUrl() : '')], { type: 'text/vcard;charset=utf-8' });
    downloadBlob(file, vcardFileName(info.name));
    notify('연락처 파일을 내려받았어요. 열어서 저장해 주세요.');
  }

  // 파일 이름: 이름의 첫 줄만 쓰고(줄바꿈 뒤에 끼워 넣은 글자는 버림), 제어 문자와 파일 이름에 쓸 수 없는 글자(\ / : * ? " < > |)를 빼고, 너무 길면 줄임
  function vcardFileName(name) {
    const firstLine = String(name || '').split(LINE_BREAKS)[0];
    const clean = firstLine.replace(CONTROL_CHARS, '').replace(/[\\/:*?"<>|]/g, '').trim();
    return (Array.from(clean).slice(0, 40).join('').trim() || '연락처') + '.vcf';
  }


  // ===== 5. 포트폴리오 파일 보기·받기 =====
  // 서버 모드: 서버에 올린 파일이라 어느 기기에서나 열림. 데모 모드: 명함을 만든 사람의 브라우저에만 있어서 다른 기기에서는 안내 문구
  let fileOpener = null;                                    // 미리보기 창을 연 버튼 (창을 닫으면 포커스를 돌려줌)

  function portfolioWorks() {
    return (Array.isArray(page.card.portfolio) ? page.card.portfolio : []).map(cleanWork).filter(Boolean); // 다시 검사한 자료 목록
  }

  function openFile(button) {
    if (button.getAttribute('aria-busy') === 'true') return; // 불러오는 중에 또 누름
    const work = portfolioWorks().find(function (item) {
      return item.kind === 'file' && item.id === button.dataset.fileId;
    });
    if (!work) return;
    // 서버 모드의 PDF 보기: 누른 순간 새 탭을 먼저 열어 두고(파일을 받은 뒤에 열면 팝업으로 막힘), 받으면 그 탭에 PDF를 보여 줌
    // (대시보드와 같은 방식. 옛 주소·데모 모드는 미리보기 창의 '새 탭에서 보기'로 엶)
    const pdfTab = serverPage && button.dataset.action === 'view' && work.preview === 'pdf' ? openLoadingTab(work.title) : null;
    // disabled로 막지 않음: 누른 버튼이 포커스를 잃으면, 창을 닫은 뒤 포커스를 돌려줄 곳이 사라지기 때문
    button.setAttribute('aria-busy', 'true');
    let slowShown = false;
    const slowTimer = setTimeout(function () {
      slowShown = true;
      notify('파일을 불러오는 중이에요…');                  // 큰 파일이라 오래 걸리면 알려 줌
    }, 700);
    modeReady.then(function () {
      return loadFile(work.id);                             // template_script.js: 서버 모드면 서버에서, 데모 모드면 이 브라우저에서
    }).catch(function () {
      return null;
    }).then(function (blob) {
      clearTimeout(slowTimer);
      if (slowShown) hideToast();                           // 다 불러왔으니 '불러오는 중' 알림은 거둠
      button.removeAttribute('aria-busy');
      if (pdfTab) {
        if (blob && !pdfTab.closed) {
          const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })); // PDF로만 열리게 형식을 정해 줌
          pdfTab.location.href = url;
          setTimeout(function () {
            URL.revokeObjectURL(url);                       // 새 탭이 다 읽을 시간을 넉넉히 둔 뒤 정리
          }, 10 * 60 * 1000);
          return;
        }
        if (!pdfTab.closed) pdfTab.close();                 // 못 받았으면 빈 탭을 닫고 아래 미리보기 창에서 안내
      }
      if (blob && button.dataset.action === 'download') {
        downloadBlob(blob, work.fileName);                  // 제목을 바꿨어도 원래 파일 이름으로 내려받기
        return;
      }
      fileOpener = button;
      showFileDialog(fileDialog, work, blob);               // 미리보기 창 (파일을 못 받았으면 안내 문구)
    });
  }

  // 빈 새 탭을 열고 '불러오는 중' 글자를 넣어 둠 → 새 탭 (팝업이 막혔으면 null)
  function openLoadingTab(title) {
    const tab = window.open('', '_blank');
    if (!tab) return null;
    try {
      tab.opener = null;                                    // 새 탭이 이 페이지를 건드리지 못하게 연결을 끊음 (탭은 계속 이 페이지가 다룸)
      tab.document.title = title;
      tab.document.body.textContent = 'PDF를 불러오는 중이에요…';
    } catch (error) {
      // 글자를 못 넣어도 PDF는 그대로 열림
    }
    return tab;
  }

  fileDialog.addEventListener('close', function () {
    if (fileOpener && document.contains(fileOpener)) fileOpener.focus(); // 창을 연 버튼으로 포커스를 돌려줌
    fileOpener = null;
  });


  // ===== 6. 공유하기와 주소 복사 =====
  // 이 명함을 나눌 주소: 서버 모드는 바뀌지 않는 /c/주소 (서버가 넣어 준 공유 미리보기 주소 og:url), 주소 모드는 지금 주소 그대로
  function shareUrl() {
    if (serverPage) {
      const ogUrl = document.querySelector('meta[property="og:url"]'); // 서버가 PUBLIC_URL 기준으로 넣어 준 /c/주소
      if (ogUrl && ogUrl.content) return ogUrl.content;
      return location.origin + '/c/' + encodeURIComponent(page.slug);
    }
    return location.href;
  }

  // 공유하기 버튼: 휴대폰 공유 창(카카오톡, 메시지 등)을 열고, 그런 기능이 없는 브라우저면 주소를 복사함
  function shareCard() {
    const info = page.card;
    const url = shareUrl();
    const share = { title: cardHeadline(info), text: String(info.name) + '님의 온라인 명함이에요.', url: url };
    let canShare = typeof navigator.share === 'function';
    if (canShare && typeof navigator.canShare === 'function') {
      try {
        canShare = navigator.canShare(share);               // 이 주소를 공유 창으로 보낼 수 있는지 (파일로 연 주소 등은 안 됨)
      } catch (error) {
        canShare = false;
      }
    }
    if (!canShare) {
      copyLink(url).then(announceCopy);
      return;
    }
    navigator.share(share).catch(function (error) {
      if (error && error.name === 'AbortError') return;     // 사용자가 공유 창을 그냥 닫음
      copyLink(url).then(announceCopy);                     // 공유가 막힌 환경이면 주소 복사로
    });
  }

  // 명함을 여는 곳은 대시보드와 똑같이 '명함 주소'라고 부름 (주소 복사, 명함 주소를 복사했어요)
  const COPY_DONE = '명함 주소를 복사했어요. 원하는 곳에 붙여 넣어 주세요.';
  const COPY_FAILED = '주소를 복사하지 못했어요. 주소창에서 직접 복사해 주세요.';

  function announceCopy(ok) {
    notify(ok ? COPY_DONE : COPY_FAILED);
  }

  // 글자를 클립보드에 복사 → Promise<복사했으면 true>
  function copyLink(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).then(function () {
        return true;
      }, function () {
        return copyWithSelection(text);                     // 권한이 막혔으면 옛 방식으로
      });
    }
    return Promise.resolve(copyWithSelection(text));        // http로 연 페이지 등 clipboard가 없는 환경
  }

  // 옛 방식 복사: 안 보이는 입력칸에 넣고 선택한 뒤 복사 명령
  function copyWithSelection(text) {
    const active = document.activeElement;
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');                     // 휴대폰 키보드가 올라오지 않게
    field.className = 'copy-buffer';
    (qrDialog.open ? qrDialog : document.body).appendChild(field); // 창이 열려 있으면 창 안에 (창 밖은 선택할 수 없는 상태라서)
    field.select();
    field.setSelectionRange(0, text.length);                // 아이폰 사파리는 select()만으로 선택되지 않을 때가 있음
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (error) {
      ok = false;
    }
    field.remove();
    if (active && typeof active.focus === 'function') active.focus(); // 복사하기 전에 있던 곳으로 포커스를 돌려줌
    return ok;
  }


  // ===== 7. QR 코드 창 =====
  // 명함을 받은 사람이 옆 사람에게 이 명함을 바로 건넬 수 있게 QR을 크게 보여 줌
  let qrOpener = null;                                      // 창을 연 버튼 (닫으면 포커스를 돌려줌)
  let scriptsDone = document.readyState !== 'loading';      // 페이지 끝의 QR 라이브러리까지 다 불러왔는지
  document.addEventListener('DOMContentLoaded', function () {
    scriptsDone = true;
  });

  // QR이 여는 주소: 서버 모드는 바뀌지 않는 주소 + ?src=qr (QR 스캔으로 셈), 주소 모드는 지금 주소
  function qrUrl() {
    if (!serverPage) return location.href;
    const url = new URL(shareUrl());
    url.searchParams.set('src', 'qr');
    return url.href;
  }

  // 화면에 보여 줄 주소: 'https://'를 떼고, # 뒤에 통째로 든 명함 정보(옛 주소)는 '…'로 줄임
  function displayAddress(url) {
    let text = readableAddress(url).replace(/^https?:\/\//, '');
    const hashAt = text.indexOf('#');
    if (hashAt >= 0 && hashAt < text.length - 1) text = text.slice(0, hashAt + 1) + '…';
    return text.length > 64 ? '…' + text.slice(-60) : text; // 그래도 길면 끝부분만
  }

  function openQrDialog(event) {
    qrOpener = event.currentTarget;
    qrStatus.textContent = '';
    // 파일로 바로 연 데모 페이지의 QR은 이 컴퓨터의 파일을 가리켜서 휴대폰에서는 열리지 않음 → 그렇게 안내하고 파일 경로는 숨김
    const demoFile = location.protocol === 'file:';
    qrDialog.querySelector('.sheet-desc').textContent = demoFile ? '이 QR은 이 컴퓨터에서만 열려요.' : '휴대폰 카메라로 찍으면 이 명함이 바로 열려요.';
    const address = qrDialog.querySelector('.qr-address');
    address.textContent = demoFile ? '' : displayAddress(shareUrl());
    address.hidden = demoFile;
    drawQrCode();
    qrDialog.showModal();                                   // 모달로 열기: 포커스가 창 안(닫기 버튼)으로 들어가고 Esc로 닫힘
  }

  function showQrMessage(text) {
    qrCanvas.hidden = true;
    qrMessage.textContent = text;
    qrMessage.hidden = false;
  }

  // QR 코드를 캔버스에 그림 (qrcode-generator 라이브러리)
  function drawQrCode() {
    if (typeof qrcode !== 'function') {                     // 라이브러리를 아직 못 불러옴
      if (!scriptsDone) {                                   // 아직 받는 중: 다 받으면 다시 그림
        showQrMessage('QR 코드를 만드는 중이에요…');
        document.addEventListener('DOMContentLoaded', function () {
          if (qrDialog.open) drawQrCode();
        }, { once: true });
      } else {                                              // 인터넷이 끊겨서 못 받음
        showQrMessage('QR 코드를 만들지 못했어요. 인터넷 연결을 확인한 뒤 다시 열어 주세요.');
      }
      return;
    }
    let qr = null;
    try {
      qr = qrcode(0, serverPage ? 'M' : 'L');               // 0: 크기 자동, M: 화면 반사에도 잘 읽히게 오류 복원 15% (긴 옛 주소는 L: 7%)
      qr.addData(qrUrl());
      qr.make();
    } catch (error) {
      showQrMessage('주소가 너무 길어서 QR 코드를 만들지 못했어요. 주소 복사로 나눠 주세요.');
      return;
    }

    const count = qr.getModuleCount();                      // 한 줄의 칸 수
    const quiet = 4;                                        // 바깥 여백 (QR 규칙상 4칸)
    const cell = Math.max(2, Math.floor(480 / (count + quiet * 2))); // 화면 240px의 2배로 그려서 선명하게
    const size = (count + quiet * 2) * cell;
    qrCanvas.width = size;
    qrCanvas.height = size;
    const ctx = qrCanvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);                         // 흰 바탕
    ctx.fillStyle = '#191F28';
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (qr.isDark(row, col)) ctx.fillRect((col + quiet) * cell, (row + quiet) * cell, cell, cell); // 검은 칸 칠하기
      }
    }
    qrCanvas.setAttribute('aria-label', String(page.card.name) + ' 명함 페이지로 가는 QR 코드');
    qrCanvas.hidden = false;
    qrMessage.hidden = true;
  }

  qrDialog.querySelector('.qr-copy').addEventListener('click', function () {
    copyLink(shareUrl()).then(function (ok) {
      setLiveText(qrStatus, ok ? '명함 주소를 복사했어요.' : COPY_FAILED);
    });
  });

  qrDialog.addEventListener('close', function () {
    if (qrOpener && document.contains(qrOpener)) qrOpener.focus(); // 창을 연 버튼으로 포커스를 돌려줌
  });

  // 창 바깥(어두운 배경)을 누르면 닫기 (QR 창, 파일 미리보기 창)
  [qrDialog, fileDialog].forEach(function (dialog) {
    dialog.addEventListener('click', function (event) {
      if (event.target !== dialog) return;                  // 창 안의 내용을 누름
      const box = dialog.getBoundingClientRect();
      const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      if (!inside) dialog.close();
    });
  });


  // ===== 8. 알림 (토스트) =====
  let toastTimer = 0;

  // 알림 칸(role="status")에 글자 넣기: 같은 문장이 연달아 와도 화면 낭독기가 다시 읽도록 한 번 비웠다가 넣음
  function setLiveText(box, text) {
    box.textContent = '';
    setTimeout(function () {
      box.textContent = text;
    }, 50);
  }

  // 화면 아래에 알림을 잠깐 보여 줌
  function notify(message) {
    clearTimeout(toastTimer);
    setLiveText(toast, message);
    toast.classList.add('is-shown');
    toastTimer = setTimeout(function () {
      toast.classList.remove('is-shown');
      toastTimer = setTimeout(function () {
        toast.textContent = '';                             // 사라진 뒤에는 글자도 비움 (화면 낭독기가 지난 알림을 읽지 않게)
      }, 300);
    }, 3500);
  }

  // 알림을 바로 거둠
  function hideToast() {
    clearTimeout(toastTimer);
    toast.classList.remove('is-shown');
    toastTimer = setTimeout(function () {
      toast.textContent = '';
    }, 300);
  }


  // ===== 9. 시작 =====
  if (page.status === 'ok') {
    showCard();
  } else {
    showState(page.status);
  }
  footer.hidden = false;

  // 주소 모드에서 다른 명함 주소(# 뒤만 다른 주소)를 붙여 넣으면 페이지가 다시 불러와지지 않으므로 직접 다시 불러옴
  if (!serverPage) {
    window.addEventListener('hashchange', function () {
      location.reload();
    });
  }
})();
