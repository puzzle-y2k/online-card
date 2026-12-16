// ===== 서버 연결 도우미 (API) =====
// 모든 페이지가 가장 먼저 불러오는 스크립트다. (순서: api_script.js → template_script.js → 페이지 스크립트)
// 페이지를 서버(node server.js)로 열었는지, 파일을 바로 열었는지(데모 모드) 알아보고,
// 서버 모드일 때 쓸 함수(로그인, 명함 저장, 파일 올리기, 통계 …)를 API 하나에 모아 둔다.
//   API.detect()   → 'server'(서버 모드) 또는 'local'(데모 모드: test/test 로그인, localStorage 저장)
//   API.isServer() → 서버 모드인지 (서버가 그려 준 공개 명함 페이지 /c/<주소>는 요청 없이 바로 서버 모드)
//   API.loadConfig() → 서버 설정이 꼭 필요할 때 읽기 (공개 명함 페이지에서는 detect()가 설정을 읽지 않음)
//   API.detectCounter() → 데모 모드인데 Vercel 조회수 함수(/api/counter)가 있는지 (있으면 조회수만 실제로 셈, docs/VERCEL.md)
// 서버 함수들은 Promise를 돌려주고, 실패하면 API.ApiError(status, code, message, field)로 알린다.
// message는 사용자에게 그대로 보여 줘도 되는 한국어 문장이다.

const API = (function () {
  'use strict';

  const DETECT_TIMEOUT = 3000;               // 서버가 있는지 기다리는 최대 시간 (3초)
  const MARKER = { 'X-Requested-With': 'onlinecard' }; // 우리 화면이 보낸 요청이라는 표시 (서버가 다른 사이트의 요청을 막을 때 봄)
  const unauthorizedHandlers = [];           // 로그인이 풀렸을 때(401) 부를 함수들
  let detectPromise = null;                  // detect()는 한 번만 실제로 확인하고 결과를 다시 씀

  // 상태 코드별 기본 안내 (서버가 안내 문장을 못 보냈을 때)
  const DEFAULT_ERRORS = {
    0: ['NETWORK', '인터넷 연결을 확인해 주세요.'],
    400: ['INVALID_INPUT', '입력한 내용을 다시 확인해 주세요.'],
    401: ['UNAUTHORIZED', '로그인이 필요해요. 다시 로그인해 주세요.'],
    403: ['FORBIDDEN', '요청을 처리할 수 없어요. 페이지를 새로고침한 뒤 다시 시도해 주세요.'],
    404: ['NOT_FOUND', '찾을 수 없어요.'],
    409: ['CONFLICT', '이미 처리된 요청이에요. 페이지를 새로고침해 주세요.'],
    413: ['PAYLOAD_TOO_LARGE', '보낸 내용이 너무 커요.'],
    429: ['RATE_LIMITED', '요청이 너무 많아요. 잠시 뒤에 다시 시도해 주세요.'],
    500: ['SERVER_ERROR', '서버에 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.']
  };

  // 서버 요청이 실패했을 때 던지는 오류
  class ApiError extends Error {
    constructor(status, code, message, field) {
      super(message);
      this.name = 'ApiError';
      this.status = status;       // HTTP 상태 코드 (인터넷이 끊겼으면 0)
      this.code = code;           // 'EMAIL_TAKEN' 같은 오류 코드 (경우를 나눌 때 씀)
      this.field = field || '';   // 문제가 있는 입력칸 이름 (예: 'email'), 없으면 ''
      this.retryAfter = 0;        // 429일 때 몇 초 뒤에 다시 하면 되는지
      this.data = null;           // 서버가 보낸 응답 본문(JSON) 전체 — 없으면 null
    }
  }

  // 응답 본문(JSON)과 상태 코드로 ApiError 만들기
  function makeError(status, data, retryAfter) {
    const info = data && data.error ? data.error : {};
    const fallback = DEFAULT_ERRORS[status] || DEFAULT_ERRORS[status >= 500 ? 500 : 400];
    const error = new ApiError(status, info.code || fallback[0], info.message || fallback[1], info.field);
    error.retryAfter = Number(retryAfter) || 0;
    error.data = data === undefined ? null : data;  // 응답 본문 전체 (예: 409 CARD_CONFLICT면 error.data.card = 서버의 최신 명함)
    return error;
  }

  // 인터넷이 끊겼거나 서버가 꺼졌을 때의 오류
  function networkError() {
    return new ApiError(0, 'NETWORK', DEFAULT_ERRORS[0][1]);
  }

  // 로그인이 풀렸다고(401) 등록된 함수들에 알림
  function notifyUnauthorized(error) {
    api.user = null;
    unauthorizedHandlers.slice().forEach(function (handler) {
      try {
        handler(error);
      } catch (handlerError) {
        // 한 함수의 오류가 다른 함수를 막지 않게
      }
    });
  }

  // 응답을 JSON으로 읽어서 성공이면 내용, 실패면 ApiError
  function readResponse(response, options) {
    if (response.status === 204) return null;            // 내용 없는 성공
    return response.text().then(function (text) {
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (parseError) {
        data = null;                                      // JSON이 아닌 응답 (프록시 오류 페이지 등)
      }
      if (response.ok) return data;
      const error = makeError(response.status, data, response.headers.get('Retry-After'));
      if (response.status === 401 && !options.quiet401) notifyUnauthorized(error);
      throw error;
    }, function () {
      throw networkError();                               // 내용을 받는 도중에 끊김
    });
  }

  // 서버에 JSON 요청 보내기
  //   method: 'GET'·'POST'·'PUT'·'PATCH'·'DELETE', path: '/api/cards', body: 보낼 객체(없으면 null)
  //   opts.quiet401: true면 401이어도 onUnauthorized 함수를 부르지 않음 (me·login에서 씀)
  function request(method, path, body, opts) {
    const options = opts || {};
    const headers = Object.assign({ Accept: 'application/json' }, MARKER, options.headers || {});
    const init = { method: method, headers: headers, credentials: 'same-origin', cache: 'no-store' }; // 로그인 쿠키를 같이 보냄
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let pending;
    try {
      pending = fetch(path, init);
    } catch (fetchError) {
      return Promise.reject(networkError());
    }
    return pending.then(function (response) {
      return readResponse(response, options);
    }, function () {
      throw networkError();                               // 서버에 닿지 못함
    });
  }

  // 응답 형식이 JSON인지
  function isJson(response) {
    return /application\/json/i.test(response.headers.get('Content-Type') || '');
  }

  // 서버 모드인지 알아보기 (한 번만 확인하고 결과를 계속 씀)
  //   file://로 연 페이지 → 바로 'local' (요청을 보내지 않음)
  //   서버가 그려 준 공개 명함 페이지(/c/<주소>) → 바로 'server' (요청을 보내지 않음. 느린 휴대폰 인터넷에서도 기다리지 않게)
  //   그 밖 → /api/health가 3초 안에 { ok: true }로 답하면 'server' (설정 /api/config도 같이 읽음), 아니면 'local'
  //   (Live Server 같은 단순 파일 서버는 404나 HTML을 돌려주므로 'local'이 됨)
  function detect() {
    if (detectPromise) return detectPromise;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      api.mode = 'local';
      detectPromise = Promise.resolve('local');
      return detectPromise;
    }
    if (isServerRendered()) {
      markServer();                                       // 서버가 없으면 이 페이지가 올 수 없으니 확인할 필요가 없음
      return detectPromise;
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const init = { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal: controller ? controller.signal : undefined };

    const check = fetch('/api/health', init).then(function (response) {
      if (!response.ok || !isJson(response)) throw new Error('서버 없음');
      return response.json();
    }).then(function (health) {
      if (!health || health.ok !== true) throw new Error('서버 없음');
      return fetch('/api/config', init).then(function (response) {
        return response.ok && isJson(response) ? response.json() : null;
      }).catch(function () {
        return null;                                      // 설정을 못 읽어도 서버 모드 (cardUrl은 지금 주소를 씀)
      });
    }).then(function (config) {
      api.config = config;
      api.mode = 'server';
      return 'server';
    });
    let timer = null;
    const timeout = new Promise(function (resolve, reject) {
      timer = setTimeout(function () {
        if (controller) controller.abort();               // 3초가 지나면 기다리던 요청을 멈추고
        reject(new Error('시간 초과'));                   // 데모 모드로 결정
      }, DETECT_TIMEOUT);
    });

    detectPromise = Promise.race([check, timeout]).then(function (mode) {
      clearTimeout(timer);
      return mode;
    }, function () {
      clearTimeout(timer);
      // 서버가 없음 (404, HTML 응답, 시간 초과, 연결 실패). 단, 기다리는 사이 페이지를 다 읽어 보니
      // 서버가 그려 준 공개 명함 페이지였으면 서버 모드 (detect()를 <head>에서 너무 일찍 부른 경우)
      api.mode = isServerRendered() ? 'server' : 'local';
      return api.mode;
    });
    return detectPromise;
  }

  // 서버가 그려 준 공개 명함 페이지인지: /c/<주소>에는 서버가 <script type="application/json" id="cardData">를 넣어 보낸다
  // (status가 들어 있는 JSON일 때만 인정 — 단순 파일 서버로 연 페이지에 빈 자리만 있어도 속지 않게)
  function isServerRendered() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return false;
    const element = document.getElementById('cardData');
    if (!element || element.tagName !== 'SCRIPT' || !/application\/json/i.test(element.type || '')) return false;
    try {
      const data = JSON.parse(element.textContent);
      return Boolean(data) && typeof data.status === 'string';
    } catch (error) {
      return false;
    }
  }

  // 요청 없이 서버 모드로 정함
  function markServer() {
    api.mode = 'server';
    if (!detectPromise) detectPromise = Promise.resolve('server');
  }

  // 서버 모드인지. detect()를 아직 안 불렀어도 서버가 그려 준 공개 명함 페이지면 바로 true
  // (template_script.js의 loadFile 등이 detect()를 기다리지 않고 불러도 서버에서 파일을 받게)
  function isServer() {
    if (api.mode === 'unknown' && isServerRendered()) markServer();
    return api.mode === 'server';
  }

  // 서버 설정(/api/config)을 읽어 API.config에 넣고 돌려줌 → config 또는 null (성공할 때까지 한 번만 요청)
  // 공개 명함 페이지에서는 detect()가 설정을 기다리지 않으므로, 설정이 꼭 필요한 코드만 이 함수를 부른다
  let configPromise = null;
  function loadConfig() {
    if (api.config) return Promise.resolve(api.config);
    if (configPromise) return configPromise;
    if (api.mode === 'local') return Promise.resolve(null);  // 데모 모드에는 서버 설정이 없음
    configPromise = fetch('/api/config', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } }).then(function (response) {
      return response.ok && isJson(response) ? response.json() : null;
    }).catch(function () {
      return null;
    }).then(function (config) {
      if (config) api.config = config;
      configPromise = null;                               // 실패했으면 다음에 다시 시도할 수 있게
      return config || null;
    });
    return configPromise;
  }

  // 명함 주소의 앞부분: 서버 설정의 publicUrl → (공개 명함 페이지면) 공유 미리보기 주소(og:url)의 앞부분 → 지금 주소
  // og:url은 서버가 PUBLIC_URL로 만들어 넣어 주므로, 설정을 읽지 않아도 공유 주소가 맞게 나옴
  function publicOrigin() {
    if (api.config && api.config.publicUrl) return api.config.publicUrl;
    if (isServerRendered()) {
      const meta = document.querySelector('meta[property="og:url"]');
      if (meta && meta.content) {
        try {
          return new URL(meta.content).origin;
        } catch (error) {
          // 주소 모양이 아니면 아래의 지금 주소를 씀
        }
      }
    }
    return location.origin;
  }

  // 로그인이 풀렸을 때(401) 부를 함수 등록 → 등록을 취소하는 함수를 돌려줌
  function onUnauthorized(handler) {
    unauthorizedHandlers.push(handler);
    return function () {
      const index = unauthorizedHandlers.indexOf(handler);
      if (index >= 0) unauthorizedHandlers.splice(index, 1);
    };
  }

  // 받은 user를 API.user에 넣고 돌려줌
  function keepUser(data) {
    api.user = data && data.user ? data.user : null;
    return api.user;
  }

  // ----- 회원 -----
  // 지금 로그인한 사람 (안 했으면 null). 인터넷이 끊긴 경우 등은 ApiError
  // 서버는 로그인하지 않은 사람에게 200 { user: null }로 답한다 (예전 서버의 401도 null로 받아 줌, onUnauthorized는 부르지 않음)
  function me() {
    return request('GET', '/api/auth/me', null, { quiet401: true }).then(keepUser, function (error) {
      if (error.status === 401) {
        api.user = null;
        return null;
      }
      throw error;
    });
  }

  // 가입: { name, email, password, agreeTerms, agreePrivacy } → user (가입하면 바로 로그인됨)
  function signup(form) {
    return request('POST', '/api/auth/signup', form).then(keepUser);
  }

  // 로그인 → user. 틀리면 ApiError(401, 'INVALID_CREDENTIALS')
  function login(email, password, remember) {
    return request('POST', '/api/auth/login', { email: email, password: password, remember: Boolean(remember) }, { quiet401: true }).then(keepUser);
  }

  function logout() {
    return request('POST', '/api/auth/logout', null).then(function () {
      api.user = null;
    });
  }

  // 내 정보 바꾸기: { name } → user
  function updateAccount(fields) {
    return request('PATCH', '/api/account', { name: fields && fields.name }).then(keepUser);
  }

  // 이메일 바꾸기 → user. 비밀번호가 틀리면 ApiError(400, 'WRONG_PASSWORD', field: 'password'),
  // 이미 가입된 이메일이면 ApiError(409, 'EMAIL_TAKEN', field: 'email'). 다른 기기의 로그인은 풀림
  function changeEmail(newEmail, password) {
    return request('POST', '/api/account/email', { email: newEmail, password: password }).then(keepUser);
  }

  // 비밀번호 바꾸기 (현재 비밀번호가 틀리면 ApiError(400, 'WRONG_PASSWORD', field: 'currentPassword'))
  function changePassword(currentPassword, newPassword) {
    return request('POST', '/api/account/password', { currentPassword: currentPassword, newPassword: newPassword }).then(function () {
      return null;
    });
  }

  // 회원 탈퇴 (비밀번호가 틀리면 ApiError(400, 'WRONG_PASSWORD', field: 'password'))
  function deleteAccount(password) {
    return request('DELETE', '/api/account', { password: password }).then(function () {
      api.user = null;
    });
  }

  // 내 정보 내려받기 주소 (<a href="…">로 쓰면 JSON 파일이 내려받아짐)
  function exportUrl() {
    return '/api/account/export';
  }

  // ----- 명함 -----
  // 내 명함 목록 (각 명함에 서버가 정한 slug가 붙어 있음, 최근에 만든 것이 앞)
  function listCards() {
    return request('GET', '/api/cards', null).then(function (data) {
      return data.cards;
    });
  }

  // 명함 저장: card(대시보드의 명함 객체), pub(publicData(card)) → 서버의 명함 (slug·rev 포함)
  //   card.rev(서버가 준 판 번호)가 있으면 baseRev로 함께 보낸다. 그사이 다른 기기가 먼저 고쳤으면
  //   ApiError(409, 'CARD_CONFLICT')로 실패하고, error.data.card에 서버의 최신 명함(slug·rev 포함)이 들어 있다
  function saveCard(card, pub) {
    const body = { card: card, public: pub };
    if (typeof card.rev === 'number') body.baseRev = card.rev;
    return request('PUT', '/api/cards/' + encodeURIComponent(card.id), body).then(function (data) {
      return data.card;
    });
  }

  // 명함 지우기 (이미 없는 명함이어도 성공으로 봄)
  function deleteCard(id) {
    return request('DELETE', '/api/cards/' + encodeURIComponent(id), null).then(function () {
      return null;
    }, function (error) {
      if (error.status === 404) return null;
      throw error;
    });
  }

  // 명함 주소 직접 정하기 → { slug, url }. 이미 쓰는 주소: 409 'SLUG_TAKEN', 규칙에 안 맞음: 400 'SLUG_INVALID'
  function changeSlug(id, slug) {
    return request('PATCH', '/api/cards/' + encodeURIComponent(id) + '/slug', { slug: slug });
  }

  // 명함 페이지 주소 (기다리지 않고 바로 계산): 'https://card.example.com/c/k3x9a2q?src=qr'
  function cardUrl(slug, src) {
    return String(publicOrigin()).replace(/\/+$/, '') + '/c/' + slug + (src ? '?src=' + encodeURIComponent(src) : '');
  }

  // ----- 포트폴리오 파일 -----
  // 파일 올리기 → { id, name, size }. onProgress(0~1)로 얼마나 올렸는지 알려 줌 (그래서 fetch 대신 XMLHttpRequest)
  function uploadFile(id, blob, name, onProgress) {
    return new Promise(function (resolve, reject) {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', '/api/files/' + encodeURIComponent(id));
      xhr.setRequestHeader('X-Requested-With', MARKER['X-Requested-With']);
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(name || (blob && blob.name) || '')); // 한글 이름도 헤더에 넣을 수 있게
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('Accept', 'application/json');
      if (typeof onProgress === 'function') {
        xhr.upload.onprogress = function (event) {
          if (event.lengthComputable) onProgress(event.loaded / event.total);
        };
      }
      xhr.onload = function () {
        let data = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch (parseError) {
          data = null;
        }
        if (xhr.status >= 200 && xhr.status < 300 && data && data.file) {
          if (typeof onProgress === 'function') onProgress(1);
          resolve(data.file);
          return;
        }
        const error = makeError(xhr.status || 500, data, xhr.getResponseHeader('Retry-After'));
        if (xhr.status === 401) notifyUnauthorized(error);
        reject(error);
      };
      xhr.onerror = xhr.ontimeout = xhr.onabort = function () {
        reject(networkError());
      };
      xhr.send(blob);
    });
  }

  // 파일 받기 → Blob (없거나, 볼 수 없거나, 인터넷이 끊겼으면 null)
  function loadFile(id) {
    return fetch('/api/files/' + encodeURIComponent(id), { credentials: 'same-origin', cache: 'no-cache' }).then(function (response) {
      return response.ok ? response.blob() : null;
    }).catch(function () {
      return null;
    });
  }

  // 파일 지우기 (이미 없는 파일이어도 성공으로 봄)
  function deleteFile(id) {
    return request('DELETE', '/api/files/' + encodeURIComponent(id), null).then(function () {
      return null;
    }, function (error) {
      if (error.status === 404) return null;
      throw error;
    });
  }

  // ----- 통계 -----
  // 최근 days일 통계 → { from, to, cards: { 명함 id: { 'YYYY-MM-DD': { views, qr, link, search, ai, saves, call, sms, email, sns, works } } } }
  function stats(days) {
    return request('GET', '/api/stats?days=' + encodeURIComponent(days || 90), null);
  }

  // ----- Vercel 조회수 카운터 (데모 모드에서만) -----
  // Vercel에 올린 데모 사이트에는 조회수와 버튼 클릭 수만 세는 함수가 있다 (api/counter.js, 저장은 Upstash Redis).
  // 서버 모드는 서버가 직접 세므로 쓰지 않는다. GitHub Pages·Live Server·파일로 연 페이지에는 이 함수가 없어서 예전처럼 예시 통계를 보여 준다.
  let counterPromise = null;                 // detectCounter()도 한 번만 확인

  // 조회수 함수가 있는지 → Promise<boolean> (GET /api/counter가 3초 안에 { ok: true }로 답하면 true)
  //   저장소(Redis)가 아직 연결되지 않았어도 true: 통계 화면이 '불러오지 못했어요'라고 솔직히 알리게
  function detectCounter() {
    if (counterPromise) return counterPromise;
    const web = location.protocol === 'http:' || location.protocol === 'https:';
    const hashing = typeof crypto !== 'undefined' && Boolean(crypto.subtle); // 명함마다 statId를 만들 때 SHA-256이 필요 (https나 localhost에서만 있음)
    if (api.mode === 'server' || !web || !hashing) {
      api.counter = false;
      counterPromise = Promise.resolve(false);
      return counterPromise;
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(function () {
      if (controller) controller.abort();     // 3초가 지나면 없는 것으로
    }, DETECT_TIMEOUT);
    counterPromise = fetch('/api/counter', {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      return response.ok && isJson(response) ? response.json() : null;
    }).then(function (data) {
      return Boolean(data && data.ok === true);
    }, function () {
      return false;                           // 404(함수 없음)·연결 실패·시간 초과
    }).then(function (found) {
      clearTimeout(timer);
      api.counter = found;
      return found;
    });
    return counterPromise;
  }

  // 조회수 함수를 쓰는 중인지 (detectCounter()가 끝난 뒤에 의미가 있음)
  function hasCounter() {
    return api.counter === true;
  }

  // 공개 명함(view.html#…)에서 일어난 일 하나를 알림 (기다리지 않고 보내기만 함, 실패해도 조용히 넘어감)
  //   sid: 명함 주소에 들어 있는 공개 값 statId, type: 'view' · 'saves' · 'call' · …, src: 'qr'이면 QR로 연 것
  function countEvent(sid, type, src) {
    try {
      fetch('/api/counter', {
        method: 'POST',
        keepalive: true,                       // 전화·문자 링크로 페이지를 떠나도 끝까지 보내짐
        credentials: 'omit',                   // 쿠키가 필요 없음
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: type, sid: String(sid), src: String(src || '') })
      }).catch(function () {});
    } catch (sendError) {
      // 보내지 못해도 화면은 그대로
    }
  }

  // 내 명함들의 통계 (statKey는 명함을 만든 브라우저에만 있는 비밀값)
  //   → { from, to, cards: { statId: { 'YYYY-MM-DD': { views, qr, link, saves, call, sms, email, sns, works } } } }
  function counterStats(keys, days) {
    return request('POST', '/api/counter-stats', { keys: keys, days: days || 90 });
  }

  // ----- 기업 -----
  function getCompany() {
    return request('GET', '/api/company', null);           // → { company, cards: [{ key, slug, url, active }] }
  }

  function saveCompany(company, people) {
    return request('PUT', '/api/company', { company: company, people: people }); // → { cards }
  }

  function deleteCompany() {
    return request('DELETE', '/api/company', null).then(function () {
      return null;
    });
  }

  // ----- 공개 명함 기록 -----
  // 공개 명함 페이지에서 일어난 일을 알림 (기다리지 않고 보내기만 함, 실패해도 조용히 넘어감)
  //   type: 'view' · 'saves' · 'call' · 'sms' · 'email' · 'sns' · 'works', extra: { src: '?src= 값' }
  function track(slug, type, extra) {
    const info = extra || {};
    function send() {
      try {
        fetch('/api/public/cards/' + encodeURIComponent(slug) + '/events', {
          method: 'POST',
          keepalive: true,                                   // 전화·문자 링크로 페이지를 떠나도 끝까지 보내짐
          credentials: 'same-origin',                        // 명함 주인이면 쿠키로 알아보고 세지 않음
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: type, src: String(info.src || '') })
        }).catch(function () {});
      } catch (sendError) {
        // 보내지 못해도 화면은 그대로
      }
    }
    if (api.mode === 'unknown' && isServerRendered()) markServer(); // 공개 명함 페이지는 detect()를 기다리지 않고 바로 보냄
    if (api.mode === 'server') send();
    else if (api.mode === 'unknown') {
      detect().then(function (mode) {
        if (mode === 'server') send();
      });
    }
  }

  const api = {
    mode: 'unknown',     // detect() 뒤에 'server' 또는 'local' (서버가 그려 준 공개 명함 페이지에서는 처음부터 'server')
    user: null,          // 로그인한 사람 { id, name, email, createdAt } (me·login·signup 뒤에 채워짐)
    config: null,        // 서버 설정 (/api/config) — 서버 모드가 아니면 null. 공개 명함 페이지에서는 loadConfig()를 불러야 채워짐
    counter: false,      // Vercel 조회수 함수를 쓰는지 (detectCounter() 뒤에 정해짐, 데모 모드에서만 true가 될 수 있음)
    ApiError: ApiError,
    detect: detect,
    isServer: isServer,
    loadConfig: loadConfig,
    request: request,
    onUnauthorized: onUnauthorized,
    me: me,
    signup: signup,
    login: login,
    logout: logout,
    updateAccount: updateAccount,
    changeEmail: changeEmail,
    changePassword: changePassword,
    deleteAccount: deleteAccount,
    exportUrl: exportUrl,
    listCards: listCards,
    saveCard: saveCard,
    deleteCard: deleteCard,
    changeSlug: changeSlug,
    cardUrl: cardUrl,
    uploadFile: uploadFile,
    loadFile: loadFile,
    deleteFile: deleteFile,
    stats: stats,
    detectCounter: detectCounter,
    hasCounter: hasCounter,
    countEvent: countEvent,
    counterStats: counterStats,
    getCompany: getCompany,
    saveCompany: saveCompany,
    deleteCompany: deleteCompany,
    track: track
  };
  if (isServerRendered()) markServer();     // 공개 명함 페이지 끝에서 불러왔으면(cardData를 이미 읽음) 처음부터 서버 모드
  return api;
})();
