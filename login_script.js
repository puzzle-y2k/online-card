// ===== 로그인·회원가입 페이지 (index.html) =====
// 한 페이지 안에서 주소의 #값으로 두 화면을 바꾼다: 로그인(#login, 기본) · 회원가입(#signup)
//   서버 모드(node server.js로 열었을 때): 진짜 계정으로 가입·로그인 (api_script.js의 API.signup·API.login)
//   데모 모드(파일을 바로 열었을 때): 예전처럼 아이디 test / 비밀번호 test로만 들어가고, 가입 대신 안내를 보여 준다
// 차례
//    1. 설정과 주소 읽기       5. 비밀번호 칸 (보기 단추, Caps Lock)   9. 회원가입
//    2. 화면 요소             6. 화면 바꾸기 (#login, #signup)        10. 처음 열 때
//    3. 공용 도우미           7. 모드 맞추기 (서버·데모)
//    4. 입력 검사와 오류       8. 로그인
// 전체를 함수 하나로 감싸서, 같은 페이지에서 불러오는 template_script.js의 전역 이름과 겹치지 않게 한다.

(function () {
  'use strict';

  // ===== 1. 설정과 주소 읽기 =====
  const VIEWS = ['login', 'signup'];                                  // 이 페이지의 화면 이름 (#login, #signup)
  const VIEW_TITLES = { login: '로그인', signup: '회원가입' };         // 브라우저 탭에 보일 화면 이름
  const NEXT_PATTERN = /^#[a-z]+$/;                                    // ?next=로 받는 값은 '#stats'처럼 # + 영문 소문자만
  const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/; // template_script.js의 isEmail과 같은 규칙 (서버도 이 규칙으로 검사)
  // 오류 문장은 대시보드(card_script.js)와 같은 말투·문장으로 맞춘다 (같은 검사는 어느 화면에서나 같은 문장)
  const EMAIL_FORMAT_ERROR = '이메일 형식이 올바르지 않아요. 예: name@example.com'; // 서버·명함 제작 화면과 같은 문장. '예:' 뒤는 줄이 바뀌지 않는 띄어쓰기( )라 예시가 두 줄로 쪼개지지 않음
  const STASH_KEYS = ['onlineCardDraft', 'onlineCardPending'];         // 로그인이 만료될 때 대시보드가 이 탭의 sessionStorage에 임시로 두는 값 (내용은 읽지 않음)
  const DEMO_ID = 'test';                                              // 데모 모드 계정
  const DEMO_PASSWORD = 'test';
  const REASONS = {                                                    // ?reason= 값별 안내 (대시보드가 보내 줌)
    expired: '로그인이 만료됐어요. 다시 로그인해 주세요.',
    deleted: '탈퇴가 완료됐어요. 그동안 이용해 주셔서 고마워요.',
    logout: '로그아웃했어요.'
  };
  const SAMPLE_CARD = {                                                // 왼쪽 소개 칸의 명함 예시 (서비스 전체에서 쓰는 예시 인물: 김하늘 / name@example.com)
    template: 'basic',
    name: '김하늘',
    title: '브랜드 디자이너',
    company: '하늘스튜디오',
    intro: '브랜드의 첫인상을 디자인해요',
    phone: '010-0000-0000',
    email: 'name@example.com',
    sns: [{ url: 'https://www.instagram.com/haneul.example' }, { url: 'https://x.com/haneul_example' }]
  };

  const params = new URLSearchParams(location.search);                // 주소의 ?뒤 값들
  const nextHash = readNext();                                         // 로그인한 뒤 갈 대시보드 화면 (없으면 '')
  let mode = 'unknown';                                                // 'server'(서버 모드) 또는 'local'(데모 모드)
  let pendingFocus = null;                                             // 화면을 바꾼 뒤 제목 대신 포커스를 줄 칸

  // 로그인한 뒤 돌아갈 대시보드 화면: ?next=%23stats → '#stats'
  // 'https://다른사이트'나 '//evil.example' 같은 값은 버려서, 이 주소로 다른 사이트에 보내는 공격을 막는다.
  function readNext() {
    let value = params.get('next') || '';
    const hash = location.hash;
    if (value === '' && params.has('next') && NEXT_PATTERN.test(hash) && !VIEWS.includes(hash.slice(1))) {
      value = hash;                                                    // '?next=#stats'처럼 #을 인코딩하지 않은 주소 (#stats가 주소의 # 부분이 됨)
    }
    return NEXT_PATTERN.test(value) ? value : '';
  }


  // ===== 2. 화면 요소 =====
  const sections = document.querySelectorAll('.auth-inner > section[data-page]'); // 화면 section (로그인, 회원가입)
  const viewLinks = document.querySelectorAll('.view-switch a');      // 위쪽 '로그인 | 회원가입' 링크

  const reasonNotice = document.getElementById('reasonNotice');
  const demoFill = document.getElementById('demoFill');
  const loginForm = document.getElementById('loginForm');
  const loginError = document.getElementById('loginError');
  const loginEmail = document.getElementById('loginEmail');            // 서버 모드: 이메일, 데모 모드: 아이디
  const loginEmailLabel = document.getElementById('loginEmailLabel');
  const loginPassword = document.getElementById('loginPassword');
  const loginRemember = document.getElementById('loginRemember');
  const loginSubmit = document.getElementById('loginSubmit');
  const forgotHelp = document.getElementById('forgotHelp');            // 비밀번호를 잊었을 때 안내 줄
  const stashNote = document.getElementById('stashNote');              // 저장하지 못한 변경이 남아 있다는 안내
  const stashText = document.getElementById('stashText');
  const stashClear = document.getElementById('stashClear');

  const signupForm = document.getElementById('signupForm');
  const signupError = document.getElementById('signupError');
  const signupName = document.getElementById('signupName');
  const signupEmail = document.getElementById('signupEmail');
  const signupPassword = document.getElementById('signupPassword');
  const signupConfirm = document.getElementById('signupConfirm');
  const confirmOk = document.getElementById('signupConfirmOk');
  const rules = document.querySelectorAll('#signupRules .pw-rule');    // 비밀번호 규칙 세 줄
  const agreeAll = document.getElementById('agreeAll');
  const agreeTerms = document.getElementById('agreeTerms');
  const agreePrivacy = document.getElementById('agreePrivacy');
  const agreeMarketing = document.getElementById('agreeMarketing');
  const agreeError = document.getElementById('agreeError');
  const signupSubmit = document.getElementById('signupSubmit');

  const sampleBox = document.querySelector('.intro-sample');
  const sampleCard = document.getElementById('sampleCard');

  const requiredAgreements = [agreeTerms, agreePrivacy];               // [필수] 동의
  const allAgreements = [agreeTerms, agreePrivacy, agreeMarketing];    // 전체 동의가 함께 바꾸는 칸


  // ===== 3. 공용 도우미 =====
  // 서버 모드인지 알아보기 (api_script.js를 못 불러왔으면 데모 모드로 봄)
  function detectMode() {
    return typeof API === 'undefined' ? Promise.resolve('local') : API.detect();
  }

  // 대시보드로 가기: 서버 모드는 로그인 화면을 방문 기록에서 지움 (뒤로 가기를 눌러도 로그인 화면에 갇히지 않게)
  function goToDashboard(hash) {
    if (mode === 'server') location.replace('card.html' + hash);
    else location.href = 'card.html' + hash;                           // 데모 모드: 뒤로 가기로 로그인 화면에 돌아올 수 있음 (예전과 같음)
  }

  // 버튼을 '보내는 중' 상태로 바꾸거나 되돌림 (busyText: 보내는 동안 보일 글자)
  function setBusy(button, busy, busyText) {
    const label = button.querySelector('.btn-label');
    if (busy) {
      button.dataset.label = label.textContent;                        // 원래 글자 기억
      label.textContent = busyText;
      button.disabled = true;                                          // 두 번 누르지 못하게
      button.setAttribute('aria-busy', 'true');                        // 화면 낭독기에 '처리 중'이라고 알림 (빙글빙글 표시도 보임)
    } else {
      if (button.dataset.label) label.textContent = button.dataset.label;
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }

  // 서버 오류를 화면에 보여 줄 한국어 문장으로 (서버가 보낸 문장을 그대로 쓰고, 횟수 제한이면 기다릴 시간을 꼭 넣음)
  function errorText(error) {
    const isApiError = typeof API !== 'undefined' && error instanceof API.ApiError;
    if (!isApiError) return '문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.';
    if (error.code === 'RATE_LIMITED' && error.retryAfter > 0 && error.message.indexOf('뒤에') < 0) {
      return error.message + ' ' + waitText(error.retryAfter) + ' 뒤에 다시 시도해 주세요.';
    }
    return error.message;
  }

  // 초 → '15분', '40초'
  function waitText(seconds) {
    return seconds >= 60 ? Math.ceil(seconds / 60) + '분' : seconds + '초';
  }


  // ===== 4. 입력 검사와 오류 =====
  // 칸의 값 (비밀번호가 아닌 칸은 앞뒤 공백을 뺌)
  function valueOf(input) {
    return input.type === 'password' || input.dataset.secret === 'true' ? input.value : input.value.trim();
  }

  // 입력칸 아래에 오류 문장을 쓰고 칸을 '잘못됨'(aria-invalid)으로 표시. message가 ''면 오류를 지움
  //   link: 오류 문장 뒤에 붙일 링크 (예: 이 이메일로 로그인하기), 없어도 됨
  function setFieldError(input, message, link) {
    const box = document.getElementById(input.id + 'Error');           // 오류 칸 id는 '입력칸 id + Error'
    box.textContent = message;
    if (link) box.append(' ', link);
    if (message) {
      input.setAttribute('aria-invalid', 'true');                      // 화면 낭독기가 '잘못된 입력'이라고 읽음, CSS가 빨간 테두리
    } else {
      input.removeAttribute('aria-invalid');
      delete input.dataset.rejected;                                   // 오류를 지우면 서버가 거절한 값 기록도 지움
    }
  }

  // 로그인 칸 검사 (서버 모드는 이메일, 데모 모드는 아이디)
  function checkLoginId(value) {
    if (mode === 'local') return value === '' ? '아이디를 입력해 주세요.' : '';
    if (value === '') return '이메일을 입력해 주세요.';
    if (value.length > 100) return '이메일은 100자까지 입력할 수 있어요.'; // 서버도 100자가 넘으면 받지 않음 (칸의 maxlength와 같음)
    if (!EMAIL_PATTERN.test(value)) return EMAIL_FORMAT_ERROR;
    return '';
  }

  function checkLoginPassword(value) {
    if (value === '') return '비밀번호를 입력해 주세요.';
    if (value.length > 64) return '비밀번호는 64자까지예요. 다시 확인해 주세요.'; // 서버와 같은 한도·문장 (칸의 maxlength와 같음)
    return '';
  }

  // 회원가입 칸 검사 (서버와 같은 규칙과 문장)
  function checkName(value) {
    if (value === '') return '이름을 입력해 주세요.';
    if (Array.from(value).length > 20) return '이름은 20자까지 입력할 수 있어요.'; // 한글·이모지도 한 글자로 셈
    return '';
  }

  function checkEmail(value) {
    if (value === '') return '이메일을 입력해 주세요.';
    if (value.length > 100) return '이메일은 100자까지 입력할 수 있어요.';
    if (!EMAIL_PATTERN.test(value)) return EMAIL_FORMAT_ERROR;
    return '';
  }

  // 비밀번호 규칙: 8자 이상 + 영문 + 숫자 (서버와 같음)
  function passwordRules(value) {
    return { length: value.length >= 8, letter: /[A-Za-z]/.test(value), digit: /[0-9]/.test(value) };
  }

  function checkNewPassword(value) {
    if (value === '') return '비밀번호를 입력해 주세요.';
    if (value.length > 64) return '비밀번호는 64자까지 만들 수 있어요.';
    const ok = passwordRules(value);
    if (!ok.length || !ok.letter || !ok.digit) return '영문과 숫자를 섞어 8자 이상으로 만들어 주세요.';
    return '';
  }

  function checkConfirm(value) {
    if (value === '') return '비밀번호를 한 번 더 입력해 주세요.';
    if (value !== signupPassword.value) return '비밀번호와 똑같이 입력해 주세요.';
    return '';
  }

  // 폼마다 검사할 칸과 검사 함수 (화면 순서대로: 오류가 여럿이면 맨 위 칸으로 포커스)
  const loginFields = [
    { input: loginEmail, check: checkLoginId },
    { input: loginPassword, check: checkLoginPassword }
  ];
  const signupFields = [
    { input: signupName, check: checkName },
    { input: signupEmail, check: checkEmail },
    { input: signupPassword, check: checkNewPassword },
    { input: signupConfirm, check: checkConfirm }
  ];

  // 서버가 거절한 칸에 오류를 보여 주고, 거절한 값을 기억해 둠 (아래 validateField 참고)
  function setServerFieldError(input, message, link) {
    setFieldError(input, message, link);
    input.dataset.rejected = valueOf(input);
  }

  // 칸 하나 검사해서 오류를 보여 줌 → 오류 문장 ('' = 문제없음)
  // 서버가 거절한 값(예: 이미 가입된 이메일)이 그대로면 형식은 맞아도 서버 오류를 남겨 둔다.
  // (안 그러면 오류 문장 속 링크를 누르려고 칸을 떠나는 순간 오류와 링크가 사라져 버림)
  function validateField(field) {
    const input = field.input;
    if (input.dataset.rejected !== undefined) {
      if (input.dataset.rejected === valueOf(input)) return document.getElementById(input.id + 'Error').textContent;
      delete input.dataset.rejected;                                   // 값을 고쳤으면 서버 오류는 잊고 다시 검사
    }
    const message = field.check(valueOf(input));
    setFieldError(input, message);
    return message;
  }

  // 폼 전체 검사 → 맨 처음 잘못된 칸 (모두 맞으면 null)
  function validateAll(fields) {
    let first = null;
    fields.forEach(function (field) {
      if (validateField(field) && !first) first = field.input;
    });
    return first;
  }

  // 칸을 떠날 때와 고칠 때 바로 검사하기
  //   떠날 때: 뭔가 입력한 칸만 검사 (Tab으로 지나가기만 한 빈 칸에는 오류를 띄우지 않고, 제출할 때 알려 줌)
  //   고칠 때: 이미 오류가 난 칸만 다시 검사해서, 고치는 즉시 오류가 사라짐
  function watchField(field) {
    field.input.addEventListener('blur', function () {
      if (field.input.value !== '') validateField(field);
    });
    field.input.addEventListener('input', function () {
      if (field.input.getAttribute('aria-invalid') === 'true') validateField(field);
    });
  }

  loginFields.concat(signupFields).forEach(watchField);

  // 필수 동의 검사 → 동의하지 않은 첫 칸 (모두 동의했으면 null)
  function checkAgreements() {
    const missing = requiredAgreements.filter(function (box) {
      return !box.checked;
    });
    requiredAgreements.forEach(function (box) {
      if (box.checked) box.removeAttribute('aria-invalid');
      else box.setAttribute('aria-invalid', 'true');
    });
    let message = '';
    if (missing.length === 2) message = '필수 항목인 이용약관과 개인정보 수집·이용에 동의해 주세요.';
    else if (missing[0] === agreeTerms) message = '이용약관에 동의해 주세요.';
    else if (missing[0] === agreePrivacy) message = '개인정보 수집·이용에 동의해 주세요.';
    agreeError.textContent = message;
    return missing.length > 0 ? missing[0] : null;
  }

  // 서버가 알려 준 칸 이름(error.field) → 회원가입 칸
  const SIGNUP_FIELD_INPUTS = { name: signupName, email: signupEmail, password: signupPassword };


  // ===== 5. 비밀번호 칸 (보기 단추, Caps Lock) =====
  // 보기 단추: 누를 때마다 비밀번호를 글자로 보여 주거나 다시 가림 (aria-pressed로 켜짐·꺼짐을 알림)
  document.querySelectorAll('.pw-toggle').forEach(function (button) {
    const input = document.getElementById(button.getAttribute('aria-controls'));
    input.dataset.secret = 'true';                                     // 글자로 보이는 동안에도 앞뒤 공백을 지우지 않게 표시
    button.addEventListener('click', function () {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(show));
    });
  });

  // 보내기 전에 비밀번호를 다시 가림 (브라우저의 비밀번호 저장 기능이 비밀번호 칸으로 알아보게)
  function hidePasswords(form) {
    form.querySelectorAll('.pw-toggle').forEach(function (button) {
      document.getElementById(button.getAttribute('aria-controls')).type = 'password';
      button.setAttribute('aria-pressed', 'false');
    });
  }

  // Caps Lock이 켜져 있으면 비밀번호 칸 아래에 알려 줌 (켜고 끌 때만 글자를 바꿔서 화면 낭독기가 같은 말을 되풀이하지 않게)
  function watchCapsLock(input, hint) {
    function update(event) {
      if (typeof event.getModifierState !== 'function') return;
      const text = event.getModifierState('CapsLock') ? 'Caps Lock이 켜져 있어요.' : '';
      if (hint.textContent !== text) hint.textContent = text;
    }
    input.addEventListener('keydown', update);
    input.addEventListener('keyup', update);
    input.addEventListener('blur', function () {
      hint.textContent = '';                                           // 칸을 떠나면 숨김
    });
  }

  watchCapsLock(loginPassword, document.getElementById('loginCaps'));
  watchCapsLock(signupPassword, document.getElementById('signupCaps'));
  watchCapsLock(signupConfirm, document.getElementById('signupConfirmCaps'));

  // 비밀번호 규칙 체크 표시 바꾸기 (맞춘 규칙은 채운 동그라미 + 파란 글자, 화면 낭독기용 '충족' 글자)
  function updateRules() {
    const ok = passwordRules(signupPassword.value);
    rules.forEach(function (item) {
      const met = ok[item.dataset.rule];
      item.classList.toggle('is-ok', met);
      item.querySelector('.rule-state').textContent = met ? ', 충족' : ', 미충족';
    });
  }

  // 비밀번호 확인이 맞으면 '비밀번호가 같아요' 표시
  function updateConfirmOk() {
    const same = signupConfirm.value !== '' && signupConfirm.value === signupPassword.value;
    confirmOk.textContent = same && signupConfirm.getAttribute('aria-invalid') !== 'true' ? '비밀번호가 같아요.' : '';
  }

  signupPassword.addEventListener('input', function () {
    updateRules();
    if (signupConfirm.getAttribute('aria-invalid') === 'true') validateField(signupFields[3]); // 비밀번호를 고쳐서 확인 칸과 같아지면 오류를 지움
    updateConfirmOk();
  });
  signupConfirm.addEventListener('input', updateConfirmOk);
  signupConfirm.addEventListener('blur', updateConfirmOk);             // 떠날 때 검사(watchField) 결과에 맞춤


  // ===== 6. 화면 바꾸기 (#login, #signup) =====
  // 주소의 #값 → 보여 줄 화면 이름 (모르는 값이면 로그인)
  function currentView() {
    const name = location.hash.slice(1);
    return VIEWS.includes(name) ? name : 'login';
  }

  function sectionOf(view) {
    return Array.from(sections).find(function (section) {
      return section.dataset.page === view;
    });
  }

  // 화면 맨 위로 가서 그 화면 제목(h1)에 포커스 (화면 낭독기가 새 화면 제목을 읽어 줌)
  function focusTitle(view) {
    window.scrollTo(0, 0);
    sectionOf(view).querySelector('h1').focus({ preventScroll: true });
  }

  // 주소의 #값에 맞는 화면만 보이게 함 (moveFocus: 포커스도 옮길지 — 처음 열 때는 옮기지 않음)
  function showView(moveFocus) {
    const view = currentView();
    sections.forEach(function (section) {
      section.hidden = section.dataset.page !== view;                 // 고른 화면만 보이고 나머지는 숨김
    });
    viewLinks.forEach(function (link) {
      if (link.getAttribute('href') === '#' + view) link.setAttribute('aria-current', 'page'); // 지금 화면 링크: 화면 낭독기에 '현재 페이지'
      else link.removeAttribute('aria-current');
    });
    document.title = VIEW_TITLES[view] + ' - 온라인 명함';             // 탭 제목과 방문 기록에도 화면 이름이 보이게

    if (!moveFocus) return;
    if (pendingFocus) {
      pendingFocus.focus();                                            // 예: 이 이메일로 로그인하기 → 비밀번호 칸으로 바로
      pendingFocus = null;
    } else {
      focusTitle(view);
    }
  }

  // 한 화면에 쓴 이메일을 다른 화면의 빈 이메일 칸에 옮겨 줌 (로그인하려다 가입하러 가는 경우 등)
  function carryEmail(view) {
    const from = view === 'signup' ? loginEmail : signupEmail;
    const to = view === 'signup' ? signupEmail : loginEmail;
    const value = from.value.trim();
    if (to.value.trim() === '' && EMAIL_PATTERN.test(value)) to.value = value;
  }

  // 지금 화면의 링크를 다시 누르면 #값이 같아서 hashchange가 안 일어나므로 직접 제목으로 보냄
  viewLinks.forEach(function (link) {
    link.addEventListener('click', function (event) {
      if (link.getAttribute('href') === '#' + currentView()) {
        event.preventDefault();
        focusTitle(currentView());
      }
    });
  });

  window.addEventListener('hashchange', function () {
    carryEmail(currentView());
    showView(true);                                                    // 링크를 눌러 #값이 바뀔 때마다 (뒤로 가기 포함)
  });


  // ===== 7. 모드 맞추기 (서버·데모) =====
  // HTML은 서버 모드 모양으로 써 두고, 데모 모드면 여기서 바꾼다
  //   data-server-only: 서버 모드에서만 보임 (로그인 상태 유지, 비밀번호 문의, 회원가입 폼)
  //   data-local-only : 데모 모드에서만 보임 (데모 안내, 가입 대신 보여 줄 설명)
  function applyMode(detected) {
    mode = detected;
    const local = detected === 'local';
    document.querySelectorAll('[data-server-only]').forEach(function (node) {
      node.hidden = local;
    });
    document.querySelectorAll('[data-local-only]').forEach(function (node) {
      node.hidden = !local;
    });
    if (!local) return;
    loginEmailLabel.textContent = '아이디';                            // 데모 계정은 이메일이 아니라 아이디(test) — 계정은 바로 위 데모 안내에 적혀 있음
    loginEmail.type = 'text';
    loginEmail.placeholder = '예: test';
    if (loginEmail.getAttribute('aria-invalid') === 'true') validateField(loginFields[0]); // 이메일 규칙으로 띄운 오류가 남지 않게
  }

  // 비밀번호 찾기 안내: site_config.js에 문의 이메일(SITE.contactEmail)이 있으면 그 주소로 바로 메일을 쓰는 링크로 바꿈
  //   없으면(아직 정하지 않았거나 site_config.js를 못 불러왔으면) HTML 그대로: 정책 페이지의 '비밀번호를 잊었을 때' 안내
  //   정책 페이지와 같은 안내: 가입할 때 쓴 이메일로 연락하면 운영자가 본인인지 확인하고 임시 비밀번호를 알려 줌
  function setupForgotHelp() {
    const site = typeof SITE !== 'undefined' && SITE ? SITE : {};
    const email = typeof site.contactEmail === 'string' ? site.contactEmail.trim() : '';
    if (!EMAIL_PATTERN.test(email)) return;                           // 비어 있거나 이메일 모양이 아니면 바꾸지 않음
    const service = typeof site.serviceName === 'string' && site.serviceName.trim() ? site.serviceName.trim() : '온라인 명함';
    const link = document.createElement('a');
    link.href = 'mailto:' + email + '?subject=' + encodeURIComponent('[' + service + '] 비밀번호 찾기 요청'); // 메일 제목을 미리 채움
    link.textContent = email;                                         // 주소를 그대로 보여 줌 (메일 앱이 없어도 보고 적을 수 있게)
    forgotHelp.replaceChildren('비밀번호를 잊으셨나요? 가입할 때 쓴 이메일로 ', link, '에 연락해 주세요.');
  }

  // ?reason= 안내 보여 주기 (로그인 만료, 탈퇴 완료, 로그아웃)
  function showReason() {
    const text = REASONS[params.get('reason')];
    if (!text) return;
    reasonNotice.querySelector('.notice-text').textContent = text;
    reasonNotice.hidden = false;
    // 새로고침했을 때 안내가 또 나오지 않게 주소에서 reason만 뺌 (next는 남겨 둠)
    try {
      const rest = new URLSearchParams(location.search);
      rest.delete('reason');
      const query = rest.toString();
      history.replaceState(history.state, '', location.pathname + (query ? '?' + query : '') + location.hash);
    } catch (error) {
      // 주소를 바꿀 수 없는 환경(일부 file:// 등)이면 그대로 둠
    }
  }

  // ----- 로그인 만료로 이 탭에 남은 변경 -----
  // 대시보드는 로그인이 만료되면 저장하지 못한 변경을 이 탭의 sessionStorage에 잠깐 맡겨 두고(다시 로그인하면 이어서 저장),
  // 이 페이지를 ?reason=expired로 연다. 같이 쓰는 컴퓨터라면 남기고 싶지 않을 수 있으므로, 있다는 것만 알리고 지울 수 있게 한다.
  // 값이 있는지만 보고 내용은 읽거나 보여 주지 않는다. 저장 공간을 못 쓰는 브라우저(막아 둔 설정 등)에서도 오류가 나지 않게 try로 감싼다.
  function hasStash() {
    try {
      return STASH_KEYS.some(function (key) {
        return window.sessionStorage.getItem(key) !== null;           // 있는지만 확인
      });
    } catch (error) {
      return false;                                                    // 저장 공간을 쓸 수 없으면 남은 것도 없음
    }
  }

  function showStashNote() {
    if (params.get('reason') === 'expired' && hasStash()) stashNote.hidden = false;
  }

  // 지우기: 두 값을 지우고 결과를 같은 자리(role="status")에 적어 화면 낭독기에 알림
  stashClear.addEventListener('click', function () {
    let cleared = true;
    STASH_KEYS.forEach(function (key) {
      try {
        window.sessionStorage.removeItem(key);
      } catch (error) {
        cleared = false;
      }
    });
    stashText.textContent = cleared && !hasStash()
      ? '이 탭에 임시로 남아 있던 변경을 지웠어요.'
      : '지우지 못했어요. 이 탭을 닫으면 함께 사라져요.';                 // sessionStorage는 탭을 닫으면 없어짐
    stashClear.hidden = true;                                          // 할 일이 끝난 단추는 숨김
    loginEmail.focus();                                                // 단추가 사라져 포커스를 잃지 않게 다음 할 일(로그인)로
  });

  // 아이콘(Font Awesome) 켜기: index.html은 이 <link>를 media="print"로 받아서 CDN이 느리거나 막혀도 로그인 화면을 바로 그리고,
  // 다 받으면 media="all"로 바꿔 명함 예시의 아이콘을 보여 준다 (못 받으면 아이콘 없이 그대로)
  function enableIconStyles() {
    const link = document.querySelector('link[rel="stylesheet"][href*="/font-awesome/"]');
    if (!link || link.media === 'all') return;
    function apply() {
      link.media = 'all';
    }
    if (link.sheet) apply();                                           // 이 스크립트가 돌기 전에 이미 다 받았으면 바로
    else link.addEventListener('load', apply);                         // 아니면 다 받는 순간에
  }

  // 왼쪽 소개 칸에 명함 예시 그리기 (template_script.js를 못 불러왔으면 예시 없이)
  function renderSample() {
    if (typeof renderCard !== 'function') return;
    try {
      renderCard(sampleCard, SAMPLE_CARD, {});                         // links 없이: 눌리지 않는 그림
      sampleBox.hidden = false;
    } catch (error) {
      sampleBox.hidden = true;
    }
  }


  // ===== 8. 로그인 =====
  loginForm.addEventListener('submit', function (event) {
    event.preventDefault();                                            // 페이지가 새로고침되지 않게 막음
    detectMode().then(submitLogin);                                    // 모드를 알아낸 뒤에 (보통은 이미 알고 있음)
  });

  function submitLogin() {
    if (loginSubmit.disabled) return;                                  // 이미 보내는 중이면 또 보내지 않음
    loginError.textContent = '';
    const firstBad = validateAll(loginFields);
    if (firstBad) {
      firstBad.focus();                                                // 맨 처음 잘못된 칸으로 (화면 낭독기가 칸 이름과 오류를 읽음)
      return;
    }
    if (mode === 'local') {
      demoLogin();
      return;
    }

    hidePasswords(loginForm);
    setBusy(loginSubmit, true, '로그인하는 중…');
    API.login(valueOf(loginEmail), loginPassword.value, loginRemember.checked).then(function () {
      goToDashboard(nextHash);                                         // 버튼은 페이지가 바뀔 때까지 '로그인하는 중…'
    }, function (error) {
      setBusy(loginSubmit, false);
      showLoginError(error);
    });
  }

  // 데모 모드 로그인: 하드코딩된 계정(test / test)과 비교
  function demoLogin() {
    if (valueOf(loginEmail) === DEMO_ID && loginPassword.value === DEMO_PASSWORD) {
      goToDashboard(nextHash);
      return;
    }
    loginError.textContent = '아이디 또는 비밀번호가 맞지 않아요. 데모 계정은 아이디 test, 비밀번호 test예요.';
    loginPassword.focus();
    loginPassword.select();                                            // 바로 다시 칠 수 있게 비밀번호를 선택해 둠
  }

  // 서버가 거절한 이유 보여 주기
  function showLoginError(error) {
    const input = error && error.field === 'email' ? loginEmail : error && error.field === 'password' ? loginPassword : null;
    if (input && error.code === 'INVALID_INPUT') {
      setServerFieldError(input, error.message);                       // 빈 칸 등 칸 하나의 문제 → 그 칸 아래에
      input.focus();
      return;
    }
    loginError.textContent = errorText(error);                         // 비밀번호 틀림, 횟수 제한, 인터넷 끊김 → 폼 위 상자 (role="alert"로 바로 읽어 줌)
    if (error && error.code === 'INVALID_CREDENTIALS') {
      loginPassword.focus();
      loginPassword.select();
    } else {
      loginSubmit.focus();                                             // 다시 시도하기 쉽게 버튼에 포커스
    }
  }

  // 회원가입 화면의 '데모로 로그인하기' (데모 모드에만 보임): 데모 계정으로 바로 대시보드에 들어감
  document.getElementById('signupDemo').addEventListener('click', function () {
    goToDashboard(nextHash);
  });

  // 데모 계정 넣기 단추 (데모 모드 안내 안)
  demoFill.addEventListener('click', function () {
    loginEmail.value = DEMO_ID;
    loginPassword.value = DEMO_PASSWORD;
    setFieldError(loginEmail, '');
    setFieldError(loginPassword, '');
    loginError.textContent = '';
    loginSubmit.focus();                                               // Enter만 누르면 들어가게
  });


  // ===== 9. 회원가입 =====
  // 전체 동의: 누르면 아래 세 칸을 모두 같게, 아래 칸을 바꾸면 세 칸이 다 켜졌는지에 맞춰 바뀜
  agreeAll.addEventListener('change', function () {
    allAgreements.forEach(function (box) {
      box.checked = agreeAll.checked;
    });
    if (agreeError.textContent) checkAgreements();                     // 오류가 나 있었으면 다시 검사해서 지움
  });

  allAgreements.forEach(function (box) {
    box.addEventListener('change', function () {
      agreeAll.checked = allAgreements.every(function (item) {
        return item.checked;
      });
      if (agreeError.textContent) checkAgreements();
    });
  });

  signupForm.addEventListener('submit', function (event) {
    event.preventDefault();
    detectMode().then(submitSignup);
  });

  function submitSignup() {
    if (signupSubmit.disabled || mode !== 'server') return;            // 보내는 중이거나, 데모 모드(가입 폼이 숨겨져 있음)
    signupError.textContent = '';
    const firstBad = validateAll(signupFields);
    const firstAgreement = checkAgreements();
    const target = firstBad || firstAgreement;
    if (target) {
      target.focus();                                                  // 맨 위의 잘못된 칸으로
      return;
    }

    hidePasswords(signupForm);
    setBusy(signupSubmit, true, '가입하는 중…');
    API.signup({
      name: valueOf(signupName),
      email: valueOf(signupEmail),
      password: signupPassword.value,
      agreeTerms: agreeTerms.checked,
      agreePrivacy: agreePrivacy.checked,
      agreeMarketing: agreeMarketing.checked
    }).then(function () {
      goToDashboard('#make');                                          // 가입하면 바로 로그인됨 → 첫 명함 만들기로
    }, function (error) {
      setBusy(signupSubmit, false);
      showSignupError(error);
    });
  }

  // 서버가 거절한 이유를 맞는 칸에 보여 주기
  function showSignupError(error) {
    const code = error && error.code;
    const field = error && error.field;
    if (code === 'EMAIL_TAKEN') {
      setServerFieldError(signupEmail, error.message, makeLoginLink()); // '이미 가입된 이메일이에요…' + 이 이메일로 로그인하기
      signupEmail.focus();
      return;
    }
    if (SIGNUP_FIELD_INPUTS[field]) {
      setServerFieldError(SIGNUP_FIELD_INPUTS[field], error.message);
      SIGNUP_FIELD_INPUTS[field].focus();
      return;
    }
    if (field === 'agreeTerms' || field === 'agreePrivacy') {
      const box = field === 'agreeTerms' ? agreeTerms : agreePrivacy;
      box.checked = false;
      box.setAttribute('aria-invalid', 'true');
      agreeError.textContent = error.message;
      box.focus();
      return;
    }
    signupError.textContent = errorText(error);                        // 횟수 제한, 인터넷 끊김 등 → 폼 위 상자
    signupSubmit.focus();
  }

  // '이 이메일로 로그인하기' 링크: 로그인 화면으로 가면서 이메일을 채우고 비밀번호 칸에 포커스
  function makeLoginLink() {
    const link = document.createElement('a');
    link.href = '#login';
    link.className = 'error-link';
    link.textContent = '이 이메일로 로그인하기';
    link.addEventListener('click', function () {
      loginEmail.value = valueOf(signupEmail);
      setFieldError(loginEmail, '');
      loginError.textContent = '';
      pendingFocus = loginPassword;                                    // 화면이 바뀌면 제목 대신 비밀번호 칸으로
    });
    return link;
  }


  // ===== 10. 처음 열 때 =====
  showView(false);                                                     // 주소의 #값에 맞는 화면 (포커스는 그대로)
  showStashNote();                                                     // showReason이 주소에서 reason을 빼기 전의 값(params)으로 판단
  showReason();
  setupForgotHelp();
  updateRules();
  enableIconStyles();
  renderSample();

  detectMode().then(function (detected) {
    applyMode(detected);
    if (detected !== 'server') return;
    // 이미 로그인했으면 대시보드로 (회원가입 화면이었다면 명함 만들기로)
    API.me().then(function (user) {
      if (user) goToDashboard(nextHash || (currentView() === 'signup' ? '#make' : ''));
    }, function () {
      // 확인하지 못했으면(인터넷 끊김 등) 로그인 화면을 그대로 둠 → 로그인할 때 오류를 알려 줌
    });
  });

  // 뒤로 가기로 이 페이지가 메모리에서 그대로 되살아나면, '…하는 중'이던 버튼을 되돌림
  window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    setBusy(loginSubmit, false);
    setBusy(signupSubmit, false);
  });
})();
