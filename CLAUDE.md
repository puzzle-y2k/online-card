# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트 개요

웹 기말 프로젝트로 만드는 "온라인 명함" 서비스다. 프레임워크, 번들러, npm 패키지 없이 순수 HTML/CSS/JavaScript 화면과, Node.js 내장 모듈만 쓰는 서버(`server.js` + `server/`)로 이루어져 있다. 같은 화면이 두 가지 모드로 동작한다.

- **서버 모드(실제 서비스)**: `node server.js`로 켜서 `http://localhost:3000`으로 연다. 회원가입·로그인, 서버 저장, 바뀌지 않는 명함 주소 `/c/<slug>`와 QR, 실제 조회·클릭 통계, 어느 기기에서나 열리는 포트폴리오 파일, 서버가 미리 그린 명함 페이지(메신저 미리보기용 OG)를 제공한다.
- **데모 모드**: `index.html`을 파일로 바로 열거나(file://) `/api`가 없는 정적 서버(VS Code Live Server 등)로 열면 예전처럼 동작한다(계정 test/test, localStorage, `view.html#…` 주소, 예시 통계, IndexedDB 파일).
- 어느 모드인지는 페이지마다 `js/api_script.js`의 `API.detect()`가 정한다. 새 기능은 서버 모드에 붙이되 데모 모드를 깨뜨리지 않는다.
- 정식 출시용이 아니라서 검색엔진·AI 노출 기능은 모두 뺐다(사용자 요청). 모든 페이지에 `<meta name="robots" content="noindex">`를 넣고, 서버도 HTML·`/c/` 페이지에 `X-Robots-Tag: noindex`를 붙인다. canonical·JSON-LD·`robots.txt`·`sitemap.xml`·IndexNow·검색 노출 스위치·마케팅(소식 받기) 동의는 없다. 실제로 동작하지 않는 기능은 화면에 두지 않는다.

## 실행

- 서버 모드: `node server.js`(또는 `npm start`), Node 22 이상. 환경 변수(`PORT`, `HOST`, `DATA_DIR`, `PUBLIC_URL`, `TRUST_PROXY`)와 배포·백업·보안 메모는 `docs/SERVER.md`에 있다(`README.md`는 서비스 소개). 켜면 이 컴퓨터 주소와 같은 와이파이 휴대폰용 주소(QR 시험용)를 출력한다.
- 데이터는 `data/`(`db.json`, 올린 파일 `files/`, 하루 한 번 백업 `backups/` 7개)에 쌓이고 `.gitignore`에 들어 있다. 같은 `DATA_DIR`로 서버를 두 개 켤 수 없다(`server.lock`).
- 데모 모드: 브라우저에서 `index.html`을 바로 연다(macOS: `open index.html`). 수정한 뒤에는 새로고침해서 확인한다.
- 테스트: `npm test`(= `node --test tests/`, `tests/index.js`가 모든 `*.test.js`를 불러옴). 하나만 돌릴 때는 `node --test tests/cards.test.js`. 화면 스크립트는 `node --check js/파일.js`로 문법만 확인한다(`package.json`의 `"type": "module"` 때문에 ESM으로 읽지만 통과한다). 화면은 브라우저로 직접 확인한다.
- 비밀번호를 잊은 사용자: 서버를 끈 상태에서 `npm run admin -- reset-password <이메일>`로 임시 비밀번호를 발급한다(메일 서버가 없어서 스스로 재설정하는 기능은 없다).
- 공개하기 전에 `js/site_config.js`의 운영자 정보(이름·문의 이메일·시행일·호스팅 업체)를 채운다. 비어 있으면 약관·로그인 화면에 '공개 전에 안내 예정' 같은 중립 문구가 보인다.

## 구조

- 폴더: HTML 페이지는 맨 위 폴더에, CSS는 `css/`, 스크립트는 `js/`, 아이콘·이미지·SNS 로고는 `assets/`(`assets/logos/`), 데모 예시 데이터는 `demo/`, 문서·로고 원본·제안서는 `docs/`에 둔다.
- 페이지마다 HTML 하나에 전용 CSS/JS를 짝지어 두고, 이름은 `css/<페이지>_style.css`, `js/<페이지>_script.js` 형식을 따른다. HTML에서는 `css/…`·`js/…` 상대 경로로 부른다.
  - `index.html`(`login_`): 로그인·회원가입. 진입점이다.
  - `card.html`(`card_`): 로그인 후 대시보드.
  - `view.html`(`view_`): QR·주소로 여는 공개 명함.
  - `policy.html`(`policy_`): 이용약관·개인정보 처리방침.
  - `notfound.html`(`css/notfound_style.css`): 서버가 없는 주소에 보내는 404 페이지라서 경로를 `/`로 시작하는 절대 경로로 쓴다.
- 페이지끼리 공유하는 파일은 넷이다. 각 페이지는 `api_script.js` → (`template_script.js`) → (`site_config.js`) → 페이지 스크립트 순서로 불러온다.
  - `template_style.css`: 명함·포트폴리오·파일 미리보기 창.
  - `template_script.js`: 그리기·검사·주소 인코딩·파일 보관함.
  - `api_script.js`: 서버와 이야기하는 전역 `API` 객체. 모드 판단, 인증, 명함, 파일, 통계, 기업, 공개 명함 기록.
  - `site_config.js`: 운영 정보 `SITE`.
  - 그래서 리셋 같은 전역 규칙(`* { box-sizing: border-box; }` 등)과 색 변수는 페이지 CSS마다 따로 넣어야 한다.
- 서버(`server/`):
  - 모듈: `app.js`(라우팅), `http.js`(보안 헤더·CSP·본문 크기·시간 제한), `static.js`(파일 허용 목록), `db.js`(JSON 저장소), `auth.js`, `account.js`, `cards.js`, `files.js`, `stats.js`, `company.js`, `cardpage.js`(`/c/:slug` 렌더링: 제목·OG·`cardData`, 늘 noindex), `ratelimit.js`, `lock.js`, `admin.js`(운영자 도구).
  - API 목록과 오류 코드는 `docs/SERVER.md`의 'API 요약'에 있다. 오류는 `{ error: { code, message, field } }` 모양이고 `message`는 사용자에게 그대로 보여 주는 한국어다.
  - 저장은 `data/db.json` 하나다. 바꾸는 요청은 하나의 트랜잭션으로 처리해서 디스크에 기록(fsync)한 뒤에 답하고, 저장이 안 되면 바꾼 내용을 되돌린 뒤 503 `STORAGE_UNAVAILABLE`로 답한다(그래서 503이면 아무것도 바뀌지 않은 것이다). 조회 기록만 0.5초씩 모아서 쓴다. 서버가 비정상 종료돼 `server.lock`이 남아 있으면 다음 시작 때 모든 로그인 세션을 지운다(로그아웃·비밀번호 변경이 되살아나지 않게). 규모를 키울 때는 `server/db.js`를 `node:sqlite`로 바꾸는 것을 `docs/SERVER.md`가 안내한다.
  - 파일 허용 목록: 맨 위 폴더의 `*.html`과 `css/`·`js/`·`assets/` 안의 파일만 보낸다(`OPEN_FOLDERS`). 새 폴더에 공개 파일을 두면 `server/static.js`에도 추가한다. `server/`·`tests/`·`data/`·`docs/`·`demo/`·`server.js`·`*.md`·docx는 절대 보내지 않는다.
  - CSP: 인라인 `<script>`, `style=""` 속성, `onclick` 같은 인라인 이벤트를 쓰지 않는다. JS에서 `el.style.x = …`는 괜찮다. CDN은 지금 쓰는 파일만 허용한다(qrcode-generator 1.4.4, Font Awesome 7.3.1). CDN 파일을 더하거나 버전을 바꾸면 `server/http.js`의 CSP도 같이 고친다.
  - 같은 함수를 두 번 만들지 않으려고, 서버는 `js/template_script.js`를 `node:vm`으로 읽어 `cardHeadline`·`cardSummary`를 그대로 쓴다. 그래서 **`template_script.js`의 맨 바깥에서는 상수·함수 선언만 하고 `document`·`window`를 바로 건드리지 않는다**(테스트가 이를 확인한다).
- 로그인 페이지(`index.html`)
  - `#login`(기본)과 `#signup` 두 화면을 `data-page`로 바꾼다. 서버 모드는 `API.login`·`API.signup`, 데모 모드는 test/test만 받고, 회원가입 화면에는 가입 칸 대신 한 줄 안내와 '데모로 로그인하기' 버튼만 둔다(사용자 요청으로 서버 켜는 설명은 넣지 않는다). 모드마다 다른 요소는 `data-server-only`·`data-local-only`로 나눈다.
  - 비밀번호 규칙(`#signupRules`)의 화면 낭독기용 상태 글자(`.rule-state`)는 ', 충족.'/', 미충족.'처럼 마침표로 끝낸다(칸 설명으로 이어 읽을 때 규칙마다 끊기게). 넓은 화면 소개 칸 제목(h2 `.intro-title`, 최대 30px)은 h1(32px)보다 작게 둔다.
  - `?next=#화면`(`^#[a-z]+$`만 허용)으로 대시보드의 원래 화면에 돌아가고, `?reason=expired|deleted|logout`이면 안내 문구를 보여 준다.
  - 비밀번호 문의 줄은 `SITE.contactEmail`이 있으면 `mailto:`, 없으면 `policy.html#privacy-password`로 간다.
  - Font Awesome `<link>`는 `media="print"`로 두었다가 `login_script.js`가 다 받은 뒤 `all`로 바꾼다. 아이콘을 받느라 첫 화면이 늦어지지 않게 하려는 것이다.
- `card.html`은 메뉴를 눌러도 다른 HTML로 넘어가지 않는 한 페이지 구조다.
  - 메뉴 링크는 `href="#make"`처럼 쓰고, `card_script.js`가 `hashchange` 때마다 `<main>` 바로 아래 `<section>` 중 `data-page`가 그 값인 것만 보이게 하고(나머지는 `hidden`) 해당 링크에 `.active`와 `aria-current="page"`를 붙인다. 없는 값이면 `data-page="home"`을 보여 준다.
  - section에 `#값`과 같은 `id`를 달지 않는다. 브라우저가 그 id 위치로 자동 스크롤해 제목이 가려지기 때문이다.
  - 화면이 바뀌면 그 section의 `<h1 tabindex="-1">`로 포커스를 옮기고 `document.title`을 `<h1> - 온라인 명함`으로 바꾼다. 코드에서 다른 화면으로 보낼 때는 `goPage(화면, 포커스줄요소)`를 쓴다(같은 화면이면 `hashchange`가 안 일어나서 직접 처리함). 건너뛰기 링크(`[data-skip]`)는 `<header class="sidebar">`의 첫 요소다.
  - 버튼은 화면마다 파란 주 버튼 하나만 두고, 휴대폰에서는 주 버튼을 맨 앞에 꽉 차게 둔다(글자가 줄바꿈되지 않게). 공유 기능이 있는 터치 기기에서는 발행 완료·QR 화면의 주 버튼이 '공유하기'다(`setShareButtons`가 문서 순서도 앞으로 옮겨 Tab 순서가 보이는 순서와 같게 함). 확인 창은 `askConfirm(제목, 내용, 버튼글자, { busyText, run })`을 쓴다.
  - 메뉴를 추가할 때는 `.menu` 안의 알맞은 묶음 목록(`ul.menu-list`)에 `<li><a href="#값">`을 넣고, `<main>` 바로 아래에 같은 이름의 `<section data-page>`를 함께 만든다. 묶음 이름 `p.menu-title`의 id는 바로 아래 ul의 `aria-labelledby`로 잇는다. 휴대폰용 '전체 메뉴' 창(`#menuSheet`)은 `buildMenuSheet()`가 `.menu-title`과 `ul.menu-list`로 만들어서 따로 고칠 필요가 없다. 휴대폰에서 위 메뉴 바는 고정하지 않고, 가로 메뉴는 `centerMenuLink`·`updateMenuFade`가 다룬다. 넓은 화면에서 창이 낮으면 `.menu` 목록만 스크롤되고(`data-vfade` 그림자) `.side-foot`(데모 안내·내 정보·로그아웃)은 늘 보인다. 높이 960px 이하에서는 여백을 줄이고 `.mode-help`를 숨겨 메뉴 9개가 높이 789px 창(맥북 기본)까지 스크롤 없이 보이게 한다. 메뉴를 더하면 이 높이를 다시 확인한다.
  - 화면 낭독기: 숨겼다 보이는 알림(화면 아래 `.status-dock`의 저장·끊김·잠깐 알림, 기업 `#coMapInfo`)은 `announceLive(text)`로 늘 문서에 있는 `#srLive`가 읽는다(알림 칸 자체에는 `aria-live`를 달지 않음). `.status-dock`은 `<main>`의 마지막 자식이다(`position: fixed`라 화면 위치는 같음). 단계 표시는 `setStepState(item, n, now)`가 지금 단계에 `aria-current="step"`, 끝난 단계에 체크 표시와 '(완료)'를 붙인다. 명함 목록 버튼 이름과 QR 대체 글은 `cardLabel(card)`(이름 · 직함)로 만들어 같은 이름의 명함도 구분한다. 꼭 입력할 칸은 `required`와 label 안의 `<span class="req" aria-hidden="true">*</span>`로 표시한다.
  - 메뉴 구성은 제안서의 기능 6가지를 따르되, '내 명함 › 명함 리스트'(`#cards`)가 맨 앞에 있고, '통계·개인정보'는 `#stats`와 `#privacy`로 나눴고 '설정 › 계정'(`#account`)이 있다. '검색·AI 노출' 화면(`#search`), 홈의 '할 일'(검색 점검) 목록, 개인정보 화면의 검색 노출 스위치는 정식 출시용이 아니라서 사용자 요청으로 뺐다. `policy.html`이 `card.html#privacy`와 `#account`를 가리키므로 이 이름을 바꾸지 않는다.
- 대시보드가 처음 열릴 때: `body.is-booting`과 `#boot`(불러오는 중)가 화면을 가리고 있다가 `API.detect()` → `bootLocal()` 또는 `bootServer()` → `finishBoot()` 순서로 연다(`card_script.js` 14장).
  - 서버 모드에서 로그인이 안 돼 있으면 `index.html?next=…`로 보낸다. 다른 요청이 401이면 '로그인이 만료됐어요' 창을 띄운다.
  - 모드에 따라 다른 고정 문구는 `data-mode="local|server"`를 붙여 두면 `body[data-app-mode]` CSS가 하나만 보여 준다. 코드 안의 문구는 `API.isServer()`로 나눈다.
- 명함 칸: 홈 '나의 명함'(`#cardList`, 칸 모양)과 '명함 리스트' 화면(`#cardRows`, 한 줄씩)은 같은 `addCardTile(목록, 명함)`으로 그리고(열기·수정·QR·지우기 버튼 포함), `.card-rows`의 container query가 넓으면 '미리보기 · 이름과 상태 · 버튼' 한 줄, 좁으면 버튼 줄을 아래로 내린다. 홈 목록 맨 끝에는 점선 '명함 추가' 칸(`.card-add-btn[data-new-card]`)이 있다. 조회수 숫자는 `[data-views="명함 id"]`로 두 곳을 함께 바꾸고(`renderStatsViews`), 지운 뒤에는 지금 화면의 목록 제목(`#cardListTitle`·`#cardRowsTitle`)으로 포커스를 옮긴다.
- 명함 목록과 화면 갱신: 명함을 바꾸는 코드는 `saveCards()` 다음에 `refreshAll()`을 불러 모든 화면을 다시 그린다. 명함이 없으면 `data-empty`, 있으면 `data-has-cards`가 붙은 요소만 보인다. QR·포트폴리오·개인정보 화면의 `.card-select`는 `selectedId` 하나를 같이 쓰고, 통계 화면의 `data-all` 칸만 따로 `statsTarget`을 쓴다.
  - 데모 모드: `localStorage`의 `onlineCards`(배열)에 저장한다. 예전 한 장짜리 `onlineCard`가 남아 있으면 처음 열 때 목록으로 옮기고 지운다.
  - 서버 모드: `saveCards()`는 Promise를 돌려준다.
    - 명함마다 마지막으로 서버가 받은 JSON(`slug`·`rev` 제외)과 비교해서, 바뀐 명함만 `API.saveCard(card, publicData(card))`로 보내고 지운 명함은 `API.deleteCard`로 지운다. 명함마다 요청을 하나씩 차례로 보낸다(`syncCard`).
    - 서버가 준 `slug`와 `rev`는 명함에 합친다.
    - 다른 기기가 먼저 고쳤으면 서버가 409 `CARD_CONFLICT`와 최신 명함을 돌려준다. 그러면 `handleConflict`·`replaceCard`가 바꿔 넣고 알려 준다.
    - 창에 다시 돌아오면 `refreshCardsFromServer`가 목록을 새로 받는다(10초에 한 번까지, 저장 안 된 변경이 있으면 건너뜀).
    - 저장 상태는 아래 상태 막대(13장)에 보이고, 화면 안 문구는 `statusAfterSave`로 서버가 확인한 뒤에야 '바꿨어요'라고 쓴다.
  - 명함은 계정당 20장까지다(`maxCards()`, 한도에서 `[data-new-card]` 버튼이 꺼짐).
  - sessionStorage: `onlineCardDraft`(만들던 명함 자동 저장, 사용자 id별, 시작할 때의 사본 `base` 포함)와 `onlineCardPending`(로그인 만료 때 못 보낸 변경 `{userId, at, cards, removed}`). 2시간 안에 다시 로그인하면 되살린다(`STASH_MAX_AGE`). 그보다 오래됐거나 다른 사용자의 것은 열 때 `dropStaleStash`가 지운다. 로그아웃·회원 탈퇴·모든 데이터 지우기 때는 `clearStash()`로 지우고, 로그인 만료 창과 로그인 화면(`?reason=expired`)에서 남은 임시 저장을 '지우기'로 지울 수 있게 한다. 저장 안 된 변경·만들던 명함이 있으면 `beforeunload`와 로그아웃이 먼저 묻는다(`editorDirty()`, `leaveDraftThen`).
  - 데모 사이트 예시 데이터: 웹 주소(http·https)로 연 데모 모드에서 명함이 하나도 없으면 `loadDemoCards`가 `demo/cards.json`(내 데이터 내려받기 파일과 같은 모양 `{ cards, company }`)으로 한 번만 채운다(`onlineCardDemoSeeded`). 파일을 넣으려면 내용을 `demo/files/<파일 id>`에 두면 `loadFile`이 브라우저 보관함에 없을 때 `loadDemoFile`로 받아 온다(지금 예시에는 파일·사진 없이 링크 자료만 있다). 서버 모드는 `demo/`를 쓰지 않는다(정적 허용 목록에도 없음).
- 명함 제작 화면은 `draft`(복사본)를 고치다가 발행할 때 `EDITABLE_KEYS` 항목만 목록의 명함에 덮어쓴다. 그래서 개인정보 화면에서만 바꾸는 `showEmail`·`showSns`·`showPortfolio`와 포트폴리오는 다시 발행해도 그대로다. 페이지를 열면 제작 화면은 새 명함부터 시작한다(만들던 초안이 있으면 되살리고 알려 줌). 서버 모드의 발행은 그 명함이 저장될 때까지 기다렸다가 완료 화면을 보여 주고, 실패하면 3단계에 남는다(고치는 중에는 '발행' 대신 '반영'이라고 쓴다).
  - 다른 기기와 겹치지 않게 `applyDraft`는 `draftBase`(고치기 시작할 때의 사본)와 달라진 칸만 명함에 덮어쓴다. 더 새로운 서버 명함이 오면(발행 중 충돌, 창에 돌아와 목록을 새로 받음, 새로고침 뒤 초안 복원) `rebaseDraft(latest)`가 사용자가 고친 칸만 남기고 나머지는 서버 값으로 바꾼 뒤, 바뀐 항목 이름을 알려 준다.
  - 휴대폰(≤768px)에서는 1~3단계 아래에 '이전 / 다음·발행하기' 막대가 붙어 있고, ≤1100px에서는 3단계 미리보기를 `placePreview()`가 발행 버튼 위로 옮긴다.
  - 프로필 사진(`photo`, 파일 id 글자)은 2단계에서 고른다. `makePhotoBlob`이 가운데를 정사각형으로 잘라 400×400 JPEG(위치 정보 같은 EXIF가 빠짐)로 만들고, `saveFile`로 바로 보관한 뒤 `draft.photo`에 넣는다(서버에는 `profile.jpg`로 올라감). `renderCard`는 `showPhoto`로 사진을 첫 글자 위에 덮고, 못 불러오면 img를 지워 첫 글자를 보여 준다. 서버는 `cardFileIds`(포트폴리오+사진)로 공개 여부·명함 삭제·고아 파일 정리를 판단한다. 데모 모드는 `dropUnusedPhoto`가 어느 명함에도 안 쓰는 사진을 지우고, 서버 모드는 화면에서 지우지 않는다(서버가 정리함).
  - 휴대폰 번호 칸은 칠 때마다 `formatPhone`으로 하이픈을 넣는다(010-1234-5678, 02-123-4567). 커서 앞의 숫자 개수로 커서 자리를 되살린다. 한글 조합 중에는 건드리지 않고 `compositionend`에서 정리한다. `+`로 시작하는 해외 번호는 그대로 둔다.
- 명함 템플릿: 명함 HTML은 `template_script.js`의 `renderCard(요소, 정보, 옵션)`가 그리고, 템플릿은 `.mcard`에 붙는 `tpl-이름` 클래스가 색(`--c-*` 변수)과 배치만 바꾼다.
  - 옵션 `links`는 공개 페이지용(실제 링크·`<h1>` 이름·SNS 링크 이름에 '(새 창)'), `sample`은 빈 칸을 예시로 채우는 만들기 화면용(예시 글자는 `--c-sample` 색과 화면 낭독기용 '(예시)')이다. 대시보드의 '받는 사람 화면' 미리보기는 공개 페이지와 똑같이 그린다(주인용 줄을 명함 안에 넣지 않는다).
  - 포트폴리오(`data.portfolio`)와 기업 소개(`data.companyIntro`, `.mcard-company`)도 `renderCard`가 그린다.
  - 템플릿을 추가할 때는 `css/template_style.css`의 `.tpl-새이름` 블록, `template_script.js`의 `TEMPLATES`, `card.html` 템플릿 목록(명함 제작과 기업 템플릿 두 곳)의 라디오 `<label class="template-option">`을 함께 추가한다(썸네일은 `card_script.js`가 예시 정보로 그린다). 새 템플릿에는 `--c-line-strong`(테두리만 있는 버튼, 그 배경과 3:1 이상)도 정하고, 프로필 동그라미 배경 때문에 만들기 2단계의 예시 첫 글자가 묻히면 `--c-avatar-sample`(3:1 이상, 지금 gradient·bold·forest)을 정한다. 예시 글자에는 opacity를 쓰지 않는다.
  - `.mcard`는 줄 간격 1.5를 스스로 정해 어느 페이지에서나 같게 보인다. 포트폴리오 목록(`.mcard-works-list`)은 container query로 폭이 340px보다 좁으면 보기·받기 버튼(44px·15px)이 제목 아래 줄로 내려간다. 대시보드 미리보기는 `.phone-screen .mcard { width: 100% }`, 템플릿 썸네일은 `.template-thumb`의 container query로 zoom을 줄여 좁은 휴대폰에서도 잘리지 않는다.
  - 한 페이지에 명함이 여러 장(썸네일) 그려지므로 명함 안 요소는 `id` 대신 클래스로 찾는다. `view_script.js`가 `.mcard-save`, `a.mcard-action`, `.mcard-sns a`, `.mcard-works button[data-file-id][data-action]`, `a.mcard-work-btn`을 찾으므로 이 이름을 유지한다.
  - 예시 인물은 모든 페이지에서 김하늘 / 브랜드 디자이너 / 하늘스튜디오 / name@example.com으로 맞춘다.
- 발행과 명함 주소: `publicData(card)`가 공개할 정보만 고른다. 빈 칸과 끈 항목(`showPhone` 등)은 아예 빼서, 어떤 주소로도 숨긴 정보가 나오지 않는다.
  - 서버 모드: 명함마다 서버가 만든 7글자 `slug`로 `/c/<slug>`가 주소다. 정보를 고쳐도 주소와 QR이 그대로다(제안서의 약속).
    - QR은 `API.cardUrl(slug, 'qr')`로 `?src=qr`을 붙여 QR 유입을 센다. 복사·공유는 붙이지 않은 주소를 쓴다.
    - QR 공유 화면에서 '내 주소 바꾸기'(`API.changeSlug`)를 하면 예전 주소는 301로 새 주소에 연결된다.
    - 지운 명함의 주소는 다른 사람이 쓰지 못하게 영원히 예약해 둔다(`retired`, 다시 내주지 않음). 그래서 계정마다 평생 만들 수 있는 주소는 2,500개까지다(`SLUG_LIMIT`).
  - 데모 모드: 공개 정보를 `encodeCard`(JSON → UTF-8 → base64url)로 바꿔 `view.html#` 뒤에 붙인 주소다. 저장하지 않고 그때그때 만들어서 정보를 바꾸면 주소와 QR이 바뀐다. 예전 `view.html#…` 주소는 서버 모드에서도 열린다.
  - 주소의 정보는 누구나 꾸밀 수 있다. 그래서 `renderCard`는 글자를 `textContent`로만 넣고, SNS·이메일·전화번호·포트폴리오 링크(`cleanWork`)를 다시 검사해서 맞는 것만 링크로 만든다. 서버도 `/c/` 페이지에 넣는 글자를 모두 이스케이프한다.
  - QR 라이브러리는 qrcode-generator 1.4.4(cdnjs)다.
- 공개 명함(`view.html`)
  - 서버가 `/c/<slug>`를 보낼 때 `<base href="/">`, 제목·설명·OG(`og:url`이 바뀌지 않는 `/c/` 주소)·robots noindex와 `<script type="application/json" id="cardData">`를 넣는다. 공유 주소는 `og:url`에서 읽는다(`API.cardUrl`, `view_script.js`의 `shareUrl`). `view_script.js`는 `cardData`를 먼저 읽고, 없으면 주소의 `#`를 푼다.
  - `<base>` 때문에 이 페이지에서는 `href="#…"` 링크를 쓰지 않는다. `view.html`의 `<title>`과 description은 하나씩만 둔다(서버가 바꿔 넣음).
  - 상태: `ok`, `missing`(404), `inactive`(410, 퇴사 직원), 깨진 주소, 불러오기 실패. 열 수 없는 상태에는 명함 주소를 다시 넣어 여는 칸 같은 행동을 먼저 보여 주고(입력한 주소는 늘 이 사이트의 `/c/…`로만 연다), 가입 권유는 작게 둔다. 방문자에게 보이는 말은 '링크' 대신 '주소'로 통일한다(404 페이지도 같음). 주소 칸 이름은 `.state-label-text`에 넣는다(옆의 필수 표시 * 유지). 바닥글 약관 링크는 `<nav class="footer-nav" aria-label="약관과 정책">` 안에 둔다.
  - 명함 아래에는 주인용 상태 대신 '최종 수정 날짜' 한 줄만 둔다.
  - 서버 모드에서는 `API.track`으로 `view`(`?src=qr`이면 QR, 나머지는 링크)와 `call`·`sms`·`email`·`sns`·`works`·`saves` 클릭을 기록하고, 보낸 뒤 주소창의 `?src`·`utm_*`를 지운다.
  - '공유하기'(Web Share API, 안 되면 복사)와 'QR 코드' 창이 있다. 연락처 저장(.vcf)은 `vcardText`가 줄바꿈·제어 문자를 정리해 가짜 연락처가 끼어들지 못하게 한다.
- 통계
  - 데모 모드는 실제 기록이 아니라 예시 데이터이고, 화면에도 '예시 데이터'라고 표시한다.
    - `dayStats`는 명함 id와 날짜로 정해진 난수(FNV-1a + mulberry32)를 만든다. 그래서 새로고침해도 숫자가 같다.
    - 공개하지 않은 버튼은 0으로 나온다. 유입은 QR과 링크 둘로만 나눈다(`STAT_KEYS`).
  - 서버 모드는 `API.stats(180)`의 실제 숫자를 `realDayStats`로 읽고, 홈·통계 화면에 들어올 때(30초에 한 번까지) 새로 받는다.
    - 서버가 집계할 때 빼는 것: 주인 본인, 로봇, 같은 사람의 30분 안 재방문.
    - IP 하나당 명함마다 하루 20회까지만 센다.
    - 유입 구분(QR·링크)은 방문자가 보낸 값(`?src=qr`)이라 대략적인 숫자라고 안내한다.
    - IP·브라우저 정보는 하루마다 바뀌는 비밀값과 섞은 해시로 메모리에만 잠깐 둔다.
  - 그래프는 라이브러리 없이 `setChart(figure, points, title)`가 SVG로 그린다. ResizeObserver로 다시 그리므로, 숨겨진 화면은 폭이 0이라 보일 때 그려진다. 계열은 하나(`--blue`)이고, 마우스·←→ 키 말풍선(Esc로 닫힘)과 '표로 보기'가 함께 있다. 유입 경로·많이 누른 버튼·부서별 인원의 순위 막대(`renderRankList`)는 길이가 옆 글자의 %와 같은 전체 대비 비율이다.
- 포트폴리오 파일: 쓰는 함수는 `template_script.js`의 `saveFile`·`loadFile`·`deleteFile`·`clearFiles`다. 모드에 따라 저장하는 곳이 다르다.
  - 데모 모드: IndexedDB `onlineCardFiles`에 보관한다(못 쓰면 메모리). 그래서 보기·받기는 같은 브라우저에서만 되고, 다른 기기에서는 안내 문구가 나온다.
  - 서버 모드: `API.uploadFile`로 서버에 올린다.
    - 한 번에 2개씩 올리는 대기열(`UPLOAD_PARALLEL`)과 진행 막대가 있고, 업로드가 성공한 뒤에야 명함에 넣는다.
    - 서버 제한: 파일 20MB, 계정 200MB, 동시 3개, `Content-Length` 필수.
    - 서버는 확장자로 파일 형식을 정하고, 주인이거나 그 주인의 공개 명함에 걸린 파일만 내준다.
  - 명함 주소·공개 정보에는 파일 id·이름·크기(와 직접 정한 제목)만 들어가고 내용은 안 들어간다.
  - 자료 제목은 연필 버튼(`openTitleDialog`, `#titleDialog`)으로 바꾼다. 파일은 직접 정한 `title`이 있을 때만 저장하고, 없으면 확장자를 뺀 파일 이름(`fileBaseName`)을 보여 준다. 받기는 제목과 상관없이 원래 파일 이름(`cleanWork`의 `fileName`)으로 내려받는다.
  - 자료는 `MAX_WORKS`(6개)까지 올릴 수 있다. 지우기는 확인 창을 거친다.
  - 미리보기 창(`showFileDialog`)에서 PDF는 창 안에 넣지 않고 새 탭으로 연다. Chrome의 PDF 보기 칸이 키보드 포커스를 붙잡아 Esc로 창이 닫히지 않기 때문이다. PPT·한글처럼 미리 볼 수 없는 파일에는 '보기' 버튼을 만들지 않는다.
- 기업 일괄 등록:
  - CSV만 받는다. UTF-8로 읽고, 깨지면 EUC-KR(한글 엑셀)로 다시 읽는다.
  - 열은 `CO_FIELDS`의 낱말로 자동 매핑한다.
  - 같은 사람은 이메일(없으면 이름+번호)로 알아본다(`personKey`). 명단을 다시 올렸을 때 변동을 비교하는 데 쓴다.
  - 직원 명함은 `onlineCards` 목록에 넣지 않는다.
  - 데모 모드: 결과를 `localStorage`의 `onlineCompany`에 저장하고, 직원 주소는 `view.html#…`로 만든다.
  - 서버 모드: `API.saveCompany(company, people)`로 보낸다(`people = [{ key: personKey, public: employeeData }]`).
    - 서버가 직원마다 고정 주소를 주고, 그 주소를 `coLinks`에 둔다.
    - 명단에서 빠진 사람의 주소는 비활성(410)이 된다. 다시 들어오면 같은 주소가 살아난다.
    - 회사 업로드는 한 시간에 20번까지다.
  - 회사 소개는 직원 소개 칸이 아니라 `companyIntro`로 넣는다.
  - 휴대폰에서는 명단 표가 행마다 카드처럼 쌓인다(`.stack-table`, `tableCell`).
- 계정(`#account`): 이름 변경, 이메일 변경(현재 비밀번호 확인, 다른 기기 로그아웃), 비밀번호 변경, 내 데이터 내려받기(`API.exportUrl()`), 로그아웃, 회원 탈퇴(비밀번호 확인 뒤 명함·파일·통계·기업 명함을 모두 지우고 `index.html?reason=deleted`)가 있다. 데모 모드에서는 '데모 계정'과 로그아웃 버튼만 보여 준다(사용자 요청, 설명을 덧붙이지 않는다). 그래서 메뉴 바의 데모 안내(`.mode-note`)에도 이 화면으로 보내는 '자세히' 링크를 두지 않는다.
- 이용약관·개인정보 처리방침(`policy.html`): `#terms`·`#privacy` 두 문서를 대시보드와 같은 방식으로 바꾼다.
  - `data-site="키"`가 붙은 자리에 `js/site_config.js` 값을 글자로 넣는다.
  - 다른 페이지가 깊은 링크(`#privacy-rights`, `#privacy-stats`, `#privacy-password`, `#terms-company` 등)로 가리키므로 id를 바꾸지 않는다.
  - 처리방침은 서버가 실제로 하는 일(저장 항목, 백업 7일 보관, 통계 해시, 쿠키 `oc_sid` 하나, 검색엔진에 올리지 않음)을 그대로 적었다. 서버 동작을 바꾸면 처리방침도 같이 고친다. 약관은 제1~13조이고(검색·AI 노출 조항을 빼며 번호를 당김), 조항끼리 가리키는 번호도 함께 맞춘다.
  - 본문은 16px·줄 간격 1.7·폭 42em(약 40자)이다. 휴대폰(≤600px)에서 표는 줄마다 카드처럼 쌓이므로, 표에는 role(table/rowgroup/row/columnheader/rowheader/cell)을 적고 내용 칸이 둘 이상이면 칸마다 `<span class="cell-label" aria-hidden="true">칸 이름</span>`을 넣는다. `policy_script.js`의 `markReadingClause`가 지금 읽는 조항의 목차 링크에 `aria-current="true"`를 붙이므로, 목차 링크의 href는 조항 h2의 id와 같아야 한다.
- SNS는 X·인스타그램·스레드만 지원하며, 서비스 목록과 도메인은 `template_script.js`의 `SNS_LIST`에 있다(`detectSns`가 붙여 넣은 주소의 도메인으로 알아보고 `?추적값`은 뗀다). 로고는 사용자가 넣은 원본 PNG(`docs/logo-originals/`의 `x-logo-black.png`, `Instagram_Glyph_Black.png`, `threads-logo-black.png`, 2400~4500px)를 128px로 줄인 `assets/logos/` 사본을 쓴다. 검정 글리프라 다크 템플릿에서는 `filter: invert(1)`로 흰색으로 바꾼다.
- 아이콘·이미지: 파비콘·앱 아이콘·공유 미리보기 이미지(`og-image.png`)·`site.webmanifest`는 `assets/`에 있고, 각 페이지 `<head>`에 같은 네 줄(icon, apple-touch-icon, manifest, theme-color)을 넣는다. 단 `view.html`에는 manifest를 넣지 않는다(홈 화면에 추가하면 대시보드가 아니라 그 명함이 열리게).
- 색과 아이콘
  - 주 색상 `#0064FF`와 글자·배경 색은 페이지 CSS마다 `:root` 변수(`--blue` 등)로 둔다. 값은 `css/card_style.css`와 똑같이 복사한다. 색을 바꿀 때는 `css/`의 모든 페이지 CSS(`card_`, `login_`, `view_`, `policy_`, `notfound_style.css`)를 같이 고친다.
  - `#0064FF` 글자는 흰 배경에서 대비가 4.92:1이라, 그 뒤에 까는 연파랑 배경을 `--blue-light`(`#F0F6FF`)보다 진하게 하면 접근성 기준 4.5:1에 못 미친다.
  - `--text-weak`(`#6B7684`)도 흰 배경에서만 4.5:1을 넘는다(`--bg` 위 4.26, `--hover` 위 4.19). 그래서 회색 배경 위 글자에는 `--text-sub`를 쓴다. 회색·연파랑 배경 위 빨간 글자는 `--red-dark`를 쓴다.
  - 입력 오류는 모든 페이지에서 14px(줄 간격 1.5) 빨간 글자(`.field-error`)와 빨간 테두리로 같게 보이고, 예시(`예: name@example.com`)는 줄이 바뀌지 않게 묶는다. 폼 전체가 실패한 이유(`.form-error`, 확인 창 `.dialog-error`)는 모든 페이지에서 연빨강 상자 + 느낌표 아이콘 + `--red-dark` 15px/600이다.
  - 글자 기준(모든 페이지): 본문 16px(줄 간격 1.5), 주 설명 15px/1.6, 보조 설명 14px/1.5 `--text-sub`, 날짜 같은 메타 13px이고 12px 이하는 쓰지 않는다(장식 아이콘·파일 종류 배지만 12px). 긴 글은 `max-width: 40em`. 입력칸 이름표는 15px/600 `--text-sub`, 화면 제목 h1은 모든 페이지 800이다. `--text-weak`는 흰 배경 위 짧은 메타·아이콘에만 쓰고 문장 설명은 `--text-sub`로 쓴다.
  - 누름 영역은 44px 이상이다(대시보드 `.btn` 48px, `.btn-sm` 44px, `.btn-icon` 44×44). 표·문장 속 글자 링크는 `inline-flex`·`min-height: 44px`·음수 margin으로 줄 높이는 그대로 두고 누름 영역만 넓힌다. 바닥글 약관 링크는 로그인·공개 명함·404 모두 14px·44px에 점 구분이다.
  - 모든 페이지 CSS 맨 위에 `:where(:focus-visible)` 안전망(2px `--blue`, offset 2px)이 있다. 새 페이지 CSS에도 넣고, `outline: none`은 다른 포커스 표시가 있을 때만 쓴다. 목록 점을 없앤(`list-style: none`) ul/ol에는 `role="list"`를 단다(사파리 VoiceOver가 목록으로 읽게).
  - 상태를 색으로만 나누지 않는다: 꺼진 `.btn`은 흰 바탕 + `--text-sub` 글자 + 점선 outline(처리 중 `aria-busy` 버튼은 원래 색), 켜짐/꺼짐 점(`.dot`)은 채운 초록/속이 빈 회색 동그라미, 끝난 단계는 체크 표시다.
  - 아이콘은 cdnjs CDN의 Font Awesome 7.3.1을 쓰며, `<link>`는 `card.html`, `view.html`, `index.html`에 있다. 다른 페이지에서 아이콘을 쓰려면 이 `<link>`를 `integrity` 속성까지 그대로 그 페이지 `<head>`에 넣는다(버전을 바꾸면 `integrity` 해시와 서버 CSP도 바꿔야 한다). CDN이라 오프라인에서는 아이콘이 보이지 않는다.
- docs/UXUI_3장_제안서_template.docx 파일을 읽고 구조를 만든다, 단 오프라인 명함은 제작하지 않는다 

## 코드 스타일

UI 문구와 주석은 한국어로 쓴다. 코드 줄 끝에 그 줄이 하는 일을 설명하는 학습용 주석을 다는 스타일이므로, UI/UX는 토스처럼 흰색 과 #0064FF 이 색 코드를 사용한다

- 시험 데이터와 예시에는 가짜 인물(김하늘, 박바다, 이서준, `@example.com`, `010-0000-0000` 꼴)만 쓴다.
- 서버 코드도 같은 스타일(한국어 주석, 작은 모듈)이고, 새 API를 만들면 `docs/SERVER.md`의 API 표와 `tests/`의 테스트를 함께 추가한다.

# 웹 접근성 체크리스트

웹 접근성이란 장애인, 고령자 등 다양한 사용자가 웹 콘텐츠에 동등하게 접근하고 이용할 수 있도록 보장하는 것이다.

한국에서는 「장애인차별금지법」에 따라 공공기관의 웹 접근성 준수가 의무화되어 있다.

다음 체크리스트를 기준으로 자신이 만든 웹 페이지를 점검해 보자.

---

## 1. 이미지 대체 텍스트

- [ ]  의미 있는 이미지에는 `alt` 속성으로 내용을 설명했는가?
- [ ]  장식용 이미지에는 `alt=""` (빈 값)를 사용했는가?
- [ ]  버튼 안의 아이콘에는 `aria-label`로 기능을 설명했는가?

### 코드 예시

① 의미 있는 이미지

```html
<!-- 좋은 예 -->
<img src="cat.jpg" alt="고양이가 햇살 아래 자고 있는 모습">
```

② 장식용 이미지

```html
<!-- 장식 이미지 -->
<img src="divider.png" alt="">
```

③ 아이콘 버튼

```html
<!-- 아이콘 버튼 -->
<button aria-label="검색">
    <i class="fa fa-search"></i>
</button>
```

---

## 2. 키보드 접근성

- [ ]  마우스 없이 `Tab`만으로 모든 기능에 접근할 수 있는가?
- [ ]  현재 포커스된 요소가 시각적으로 표시되는가? (`outline` 제거 금지)
- [ ]  모달이나 팝업이 열리면 포커스가 그 안으로 이동하는가?
- [ ]  드롭다운 메뉴를 키보드로 조작할 수 있는가?

---

## 3. 색상 및 대비

- [ ]  텍스트와 배경의 명도 대비가 4.5:1 이상인가? (WCAG AA 기준)
- [ ]  정보 전달을 색상에만 의존하지 않는가?
    - 예: 오류를 빨간색만으로 표시하지 않고 텍스트도 함께 제공
- [ ]  색각 이상자도 콘텐츠를 구분할 수 있는가?

대비 확인 도구

WebAIM Contrast Checker

https://webaim.org/resources/contrastchecker/

---

## 4. 폼 접근성

- [ ]  모든 입력 필드에 `label` 태그가 연결되어 있는가?
- [ ]  필수 입력 항목에 `required` 속성과 시각적 표시()가 있는가?
- [ ]  오류 발생 시 오류 내용과 수정 방법을 명확히 안내하는가?
- [ ]  `placeholder`만으로 레이블을 대신하지 않는가?

### 코드 예시

```html
<!-- 좋은 예 -->
<label for="email">
    이메일
    <span aria-hidden="true">*</span>
</label>

<input
    type="email"
    id="email"
    name="email"
    required
    aria-describedby="email-error"
>

<span id="email-error" role="alert">
    올바른 이메일 형식을 입력하세요.
</span>
```

---

## 5. 구조와 의미

- [ ]  제목 태그(`h1`~`h6`)를 순서대로 사용하고 있는가?
- [ ]  내비게이션에 `<nav>`, 주요 콘텐츠에 `<main>` 태그를 사용했는가?
- [ ]  목록은 `<ul>` / `<ol>` / `<li>` 태그로 마크업했는가?
- [ ]  표에는 `<th>` 태그와 `scope` 속성을 사용했는가?

---

## 6. 미디어

- [ ]  영상에 자막이 제공되는가?
- [ ]  3초 이상 번쩍이는 콘텐츠가 없는가? (광과민성 발작 예방)
- [ ]  자동 재생되는 오디오에 정지 기능이 있는가?

---

## 7. 접근성 검사 도구

| 도구 | 유형 | 사용법 |
| --- | --- | --- |
| axe DevTools | Chrome 확장 | 개발자 도구에서 접근성 오류 자동 검사 |
| WAVE | Chrome 확장 | 페이지의 접근성 문제를 시각적으로 표시 |
| Lighthouse | Chrome 내장 | F12 → Lighthouse → 접근성 점수 확인 |
| NVDA | 스크린 리더 | 시각장애인이 실제 사용하는 환경 테스트(무료) |

---

## 웹 접근성 최종 점검

- [ ]  이미지 접근성 확인 완료
- [ ]  키보드 접근성 확인 완료
- [ ]  색상 및 대비 확인 완료
- [ ]  폼 접근성 확인 완료
- [ ]  HTML 구조 및 의미 확인 완료
- [ ]  미디어 접근성 확인 완료
- [ ]  접근성 검사 도구로 최종 확인 완료
