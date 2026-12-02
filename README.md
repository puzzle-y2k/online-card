# 온라인 명함

QR 한 번으로 열리는 온라인 명함 서비스예요. 웹 기말 프로젝트로 만들었어요.

- 화면은 프레임워크 없이 순수 HTML·CSS·JavaScript로 만들었어요.
- 서버는 Node.js에 들어 있는 기능만 써요. 그래서 `npm install`로 설치할 패키지가 없어요.
- 명함을 만들고, QR과 짧은 주소(`/c/k3x9a2q`)로 나눠 주고, 누가 몇 번 봤는지 통계를 볼 수 있어요.
- 포트폴리오 파일 올리기, 검색·AI 노출 설정, 개인정보 공개 범위 설정, 기업 직원 명함 일괄 만들기도 돼요.

## 실행 방법 두 가지

### 1. 서버 모드 (실제 서비스)

```bash
node server.js
```

- **Node.js 22 이상**이 필요해요. (`node -v`로 확인)
- 켜지면 브라우저에서 `http://localhost:3000`을 열어요.
- 같은 와이파이에 있는 휴대폰으로 QR을 시험하려면, 서버를 켤 때 나오는 `http://192.168.x.x:3000` 주소를 써요.
- 끌 때는 `Ctrl+C`를 눌러요. 데이터를 저장한 뒤 꺼져요.

서버 모드에서 되는 것:

- 회원가입·로그인 (계정은 서버에 저장)
- 명함을 서버에 저장하고 어느 기기에서나 관리
- **바뀌지 않는 명함 주소** `/c/<주소>`: 정보를 고쳐도 주소와 QR이 그대로예요. 주소를 직접 정할 수도 있어요(예: `/c/kim-haneul`).
- 검색엔진·카카오톡 미리보기용 정보(제목·설명·OG·JSON-LD)를 서버가 페이지에 미리 넣어 보내요.
- 진짜 조회·클릭 통계 (QR·링크·검색·AI 중 어디서 왔는지 포함)
- 프로필 사진과 포트폴리오 파일을 서버에 보관해서 다른 기기에서도 보기·받기
- 기업 직원 명함도 바뀌지 않는 주소, 퇴사자 명함은 '사용하지 않는 명함' 안내
- `sitemap.xml`, `robots.txt`

### 2. 데모 모드 (서버 없이)

- `index.html`을 브라우저에서 바로 열어요. (macOS: `open index.html`)
- VS Code Live Server 같은 단순 파일 서버로 열어도 데모 모드예요.
- 로그인은 `test` / `test`, 명함은 이 브라우저의 `localStorage`에 저장돼요.
- 명함 주소는 `view.html#…` 모양이고(정보를 고치면 주소와 QR이 바뀌어요), 통계는 예시 데이터예요.
- 프로필 사진과 포트폴리오 파일은 이 브라우저(IndexedDB)에만 있어서 다른 기기에서는 열 수 없어요(명함에는 사진 대신 이름 첫 글자가 보여요).

어느 모드인지는 페이지가 스스로 정해요. 모든 페이지가 맨 먼저 `api_script.js`를 불러오고 `API.detect()`를 불러요.

- `file://`로 연 페이지 → 요청 없이 바로 데모 모드
- 서버가 그려 준 공개 명함 페이지(`/c/…`, 서버가 넣은 `<script type="application/json" id="cardData">`가 있음) → 요청 없이 바로 서버 모드 (느린 휴대폰 인터넷에서도 조회 기록·파일 받기가 바로 동작해요. 서버 설정이 필요하면 `API.loadConfig()`)
- 그 밖에는 `/api/health`에 물어봐서 3초 안에 `{ ok: true }`가 오면 서버 모드, 아니면(404, HTML, 응답 없음) 데모 모드

## 환경 변수

| 이름 | 기본값 | 설명 |
|---|---|---|
| `PORT` | `3000` | 서버 포트. `0`이면 비어 있는 포트를 골라요. |
| `HOST` | `0.0.0.0` | `0.0.0.0`이면 같은 와이파이의 다른 기기에서도 접속돼요. `127.0.0.1`이면 이 컴퓨터에서만. |
| `DATA_DIR` | 프로젝트 폴더의 `data` | `db.json`, 올린 파일(`files/`), 백업(`backups/`)을 두는 폴더 |
| `PUBLIC_URL` | 없음 | 예: `https://card.example.com`. 명함 주소·QR·canonical·sitemap의 기준 주소. 없으면 접속한 주소를 써요. |
| `TRUST_PROXY` | 없음 | `1`이면 프록시가 보낸 `X-Forwarded-Proto/Host/For`를 믿어요. **프록시 뒤에서만** 켜세요. |
| `INDEXNOW_KEY` | 없음 | IndexNow 키(영문·숫자·`-` 8~128자). `PUBLIC_URL`이 https 인터넷 주소일 때만 켜져요. |
| `INDEXNOW_ENDPOINT` | `https://api.indexnow.org/indexnow` | 테스트에서 가짜 주소로 바꿀 때만 써요. |
| `SOCKET_IDLE_SECONDS` | `60` | 읽기도 쓰기도 진행되지 않는 연결을 끊기까지의 초(1~3600). 보통은 바꿀 필요가 없어요(테스트에서 짧게 씀). |

예: `PORT=4000 PUBLIC_URL=https://card.example.com TRUST_PROXY=1 node server.js`

## 폴더 구조

```
index.html  login_style.css  login_script.js     로그인 (첫 화면)
card.html   card_style.css   card_script.js      대시보드 (메뉴 8개짜리 한 페이지)
view.html   view_style.css   view_script.js      공개 명함 페이지 (/c/<주소>, 옛 view.html#… 주소)
policy.html policy_style.css policy_script.js    이용약관·개인정보 처리방침
notfound.html notfound_style.css                 404 페이지
template_style.css  template_script.js           명함 그리기 공용 코드 (서버도 node:vm으로 같이 씀)
api_script.js                                    서버 연결 도우미 (모든 페이지가 가장 먼저 불러옴)
logos/  assets/                                  SNS 로고, 아이콘·OG 이미지
server.js                                        서버 시작 파일
server/
  config.js     환경 변수와 제한값
  db.js         JSON 파일 저장소 (DATA_DIR/db.json)
  http.js       요청·응답 도우미, 보안 헤더(CSP), gzip, ETag
  ratelimit.js  요청 횟수 제한
  shared.js     template_script.js의 함수를 서버에서 같이 쓰기 (node:vm)
  auth.js       가입·로그인·세션·이름/비밀번호 바꾸기
  account.js    내 정보 내려받기·회원 탈퇴
  cards.js      명함 저장, 명함 주소(slug)
  files.js      포트폴리오 파일·프로필 사진
  stats.js      조회·클릭 기록과 통계
  company.js    기업 일괄 등록
  seo.js        /c/<주소> 서버 렌더링, robots.txt, sitemap.xml
  indexnow.js   IndexNow 알림
  static.js     정적 파일 (허용 목록)
  app.js        주소별로 나눠 주는 라우터
  util.js       작은 도우미
  lock.js       데이터 폴더 잠금 (DATA_DIR/server.lock: 서버와 운영 도구가 동시에 데이터를 고치지 않게)
  admin.js      운영 도구 (비밀번호를 잊은 사용자에게 임시 비밀번호 만들어 주기)
tests/          자동 테스트 (node --test)
data/           서버가 만드는 데이터 폴더 (git에 올리지 않음)
```

## API 요약

모든 응답은 JSON이에요(`Cache-Control: no-store`). 오류는 이런 모양이고, `message`는 화면에 그대로 보여 줘도 되는 한국어 문장이에요.

```json
{ "error": { "code": "EMAIL_TAKEN", "message": "이미 가입된 이메일이에요. 로그인해 주세요.", "field": "email" } }
```

데이터를 바꾸는 요청(GET이 아닌 `/api/*`, `/api/public/*` 제외)은 `X-Requested-With: onlinecard` 헤더가 있어야 하고, `Origin`이 있으면 이 서버 주소여야 해요(아니면 403 `CSRF`). `api_script.js`가 알아서 붙여요.

회원 정보(`user`)는 `{ id, name, email, createdAt, marketing }` 모양이에요. `marketing`은 마케팅 정보 수신 동의(true/false)예요.

| 방법·주소 | 보내는 것 → 받는 것 |
|---|---|
| `GET /api/health` | → `{ ok: true }` |
| `GET /api/config` | → `{ mode, publicUrl, lanUrls, maxFileSize, maxCards, indexNow }` (`lanUrls`: 휴대폰에서 열 주소. `PUBLIC_URL`이 있거나 HOST가 127.0.0.1·localhost·::1이면 `[]`) |
| `POST /api/auth/signup` | `{ name, email, password, agreeTerms, agreePrivacy, agreeMarketing }` → 201 `{ user }` + 쿠키(30일) |
| `POST /api/auth/login` | `{ email, password, remember }` → `{ user }` + 쿠키 · 틀리면 401 `INVALID_CREDENTIALS` |
| `POST /api/auth/logout` | → 204 |
| `GET /api/auth/me` | → `{ user }` · 로그인하지 않았으면 200 `{ user: null }` (로그인이 필요한 다른 기능은 401 `UNAUTHORIZED`) |
| `PATCH /api/account` | `{ name?, marketing? }` (보낸 칸만 바꿈, 동의를 바꾼 시각을 기록) → `{ user }` |
| `POST /api/account/email` | `{ email, password }` → `{ user }` (다른 기기 로그아웃) · 400 `WRONG_PASSWORD` · 409 `EMAIL_TAKEN` |
| `POST /api/account/password` | `{ currentPassword, newPassword }` → 204 (다른 기기 로그아웃) · 틀리면 400 `WRONG_PASSWORD` |
| `GET /api/account/export` | → JSON 파일 내려받기 (회원·명함·기업·통계·파일 목록) |
| `DELETE /api/account` | `{ password }` → 204 (모든 데이터 삭제) |
| `GET /api/cards` | → `{ cards: [명함…] }` (최근 것이 앞, 각 명함에 `slug`) |
| `PUT /api/cards/:id` | `{ card, public, baseRev? }` → 201(처음)·200 `{ card }` (명함마다 `slug`와 판 번호 `rev`) · 409 `CARD_CONFLICT`(다른 기기가 먼저 고침, 본문에 서버의 최신 `card`) · 409 `CARD_LIMIT`(20장) · 409 `SLUG_LIMIT` |
| `DELETE /api/cards/:id` | → 204 (그 명함에만 쓰던 파일도 삭제) |
| `PATCH /api/cards/:id/slug` | `{ slug }` → `{ slug, url }` · 409 `SLUG_TAKEN` · 400 `SLUG_INVALID` |
| `PUT /api/files/:id` | 파일 바이트 + `X-File-Name` + `Content-Length` 헤더 → 201 `{ file: { id, name, size } }` · 411 `LENGTH_REQUIRED` · 413 `FILE_TOO_LARGE`·`QUOTA` · 415 `FILE_TYPE` · 429 `TOO_MANY_UPLOADS`(동시에 3개 넘게) |
| `GET /api/files/:id` | → 파일 (주인, 또는 공개 명함에 올린 파일·프로필 사진) · `?download=1`이면 내려받기 |
| `DELETE /api/files/:id` | → 204 |
| `GET /api/stats?days=90` | → `{ from, to, cards: { 명함id: { 'YYYY-MM-DD': { views, qr, link, search, ai, saves, call, sms, email, sns, works } } } }` |
| `GET /api/company` | → `{ company, cards: [{ key, slug, url, active }] }` |
| `PUT /api/company` | `{ company, people: [{ key, public }] }` (500명까지) → `{ cards }` |
| `DELETE /api/company` | → 204 (직원 명함은 모두 비활성) |
| `GET /api/public/cards/:slug` | → `{ status: 'ok', slug, kind, card }` · 404 · 410(비활성) |
| `POST /api/public/cards/:slug/events` | `{ type, src, ref }` → 항상 204 (조회 기록은 0.5초 동안 모아서 저장) |

명함 판 번호(`rev`): 처음 저장하면 1, 고칠 때마다 1씩 늘어요. 화면은 고치기 시작한 판 번호를 `baseRev`로 보내고, 그사이 다른 기기가 먼저 고쳤으면 서버는 덮어쓰지 않고 409 `CARD_CONFLICT` "다른 기기에서 먼저 고친 내용이 있어요."와 함께 지금 서버에 있는 명함(`card`)을 돌려줘요. `baseRev`가 없으면(옛 화면) 그대로 저장해요. SDK에서는 `API.saveCard`가 `card.rev`를 `baseRev`로 보내고, 모든 `API.ApiError`의 `data`에 응답 본문 전체가 들어 있어요(`error.data.card`).

데이터를 바꾸는 요청은 디스크에 저장된 뒤에 답해요. 저장할 수 없는 상태(디스크가 꽉 참, 폴더 권한 등)면 503 `STORAGE_UNAVAILABLE` "지금은 저장할 수 없어요. 잠시 뒤에 다시 시도해 주세요."로 답하고, 그 요청이 바꾼 것은 **메모리에서도 되돌려요**(그래서 503을 받은 변경은 어디에도 남지 않고, 같은 `baseRev`로 다시 보내도 `CARD_CONFLICT`가 나지 않아요). 저장이 다시 되면 바로 정상으로 돌아와요. (로그아웃은 언제나 돼요)

그 밖의 공통 오류: 400 `INVALID_INPUT`(입력칸 `field`와 함께)·`INVALID_JSON`·`ABORTED`(보내다 끊김), 401 `UNAUTHORIZED`, 403 `CSRF`, 404 `NOT_FOUND`, 408 `REQUEST_TIMEOUT`(아주 느린 요청), 413 `PAYLOAD_TOO_LARGE`, 429 `RATE_LIMITED`(`Retry-After` 헤더).

페이지 주소:

| 주소 | 내용 |
|---|---|
| `/` | `index.html` |
| `/c/<주소>` | 공개 명함 (200 · 없으면 404 · 비활성 직원 명함 410 · 옛 주소는 새 주소로 301) |
| `/robots.txt`, `/sitemap.xml` | 검색엔진용 |

## 데이터 저장과 백업

- **`DATA_DIR/db.json`** 하나에 회원, 로그인 세션(해시), 명함, 주소, 지운 명함의 주소, 파일 목록, 통계, 기업 정보가 모두 들어 있어요.
  임시 파일에 다 쓰고 `fsync`로 디스크에 확실히 쓴 다음 이름을 바꿔 끼워서, 쓰는 도중에 꺼져도 파일이 망가지지 않아요.
  - 데이터를 바꾸는 요청(가입, 명함 저장, 탈퇴 등)은 **디스크에 저장된 뒤에** 답해요. 그래서 서버가 갑자기 꺼져도(kill -9, 정전) '됐어요'라고 답한 변경은 남아요. 동시에 들어온 변경은 저장 한 번으로 묶어요.
  - 조회·클릭 기록(통계)과 기한이 지난 세션 정리만 0.5초 동안 모아서 저장해요. 서버가 갑자기 꺼지면 마지막 0.5초의 조회 수는 빠질 수 있어요.
  - 저장에 실패하면 그 요청이 바꾼 것을 되돌리고 503으로 답해요(조용히 잃지 않게, 실패라고 답한 변경이 남지 않게). 디스크의 파일은 기록이 저장된 뒤에야 지우므로, 탈퇴·명함 삭제가 503이면 파일도 그대로예요. 그 뒤로는 2초마다 다시 저장해 보고, 그사이 데이터를 바꾸는 요청이 오면 그 자리에서 바로 다시 저장해 봐요(디스크가 돌아오면 첫 '다시 시도'부터 저장돼요).
  - 로그아웃은 저장이 막혀도 되돌리지 않아요(안전 먼저): 메모리에서 바로 끊고 저장은 계속 다시 시도해요.
  - `Ctrl+C`나 종료 신호(SIGTERM)를 받으면 바로 저장하고, 저장하지 못했으면 로그에 그렇다고 솔직하게 남기고 잠금 파일(`server.lock`)을 남겨 둬요. 다음에 켤 때 잠금 파일이 남아 있으면(저장하지 못하고 꺼졌거나 갑자기 꺼진 경우) 그사이의 로그아웃·비밀번호 변경이 디스크에 없을 수 있으므로 **모든 로그인을 풀어요**. 사용자는 다시 로그인하면 돼요.
- **`DATA_DIR/files/<파일 id>`**: 올린 포트폴리오 파일과 프로필 사진
- **`DATA_DIR/backups/db-YYYY-MM-DD.json`**: 하루에 한 번 남기는 백업 (최근 7개)
- **`DATA_DIR/server.lock`**: 서버(또는 운영 도구)가 켜져 있는 동안 생기는 잠금 파일이에요. 같은 데이터 폴더로 서버를 두 개 켜거나, 서버가 켜진 채로 운영 도구를 쓰면 데이터를 서로 덮어쓰기 때문에 막아요. 꺼지면 지워지고, 강제 종료로 남은 파일은 다음에 켤 때 알아서 정리해요.
- **백업하기**: `data` 폴더를 통째로 복사하면 돼요. 서버를 끄고 복사하는 게 가장 안전해요.
- **되돌리기**: 서버를 끄고 `data` 폴더를 바꿔 넣은 뒤 켜요. `db.json`이 망가졌다는 안내가 나오면 `backups`의 최근 파일을 `db.json`으로 복사해요.
- 저장하지 않는 것: 비밀번호 원문(scrypt 해시만), 로그인 토큰 원문(SHA-256만), 방문자의 IP·브라우저 정보·이전 페이지 주소(통계는 날짜별 숫자만).
- 지운 명함의 주소는 '지운 명함'으로 남겨 두어서 다른 사람이 가져가지 못해요. (이미 나눠 준 QR이 남의 명함을 열지 않게)
- 지운 명함의 주소는 `retired` 표에 '주소 → 주인' 한 줄로 짧게 남기고 **절대 다시 풀지 않아요**(오래전에 인쇄한 QR이 남의 명함을 열지 않게). 한 줄에 14~40바이트라 100만 줄이어도 14~40MB 정도예요. 늘어나는 양은 한 계정이 만들 수 있는 주소 수(지운 것까지 합쳐 **2,500개**, 넘으면 409 `SLUG_LIMIT`), 기업 명단 올리기(1시간에 20번), 가입 횟수 제한(IP마다 1시간에 20번)으로 묶어 둬요. 계정별로 찾는 색인을 따로 두어서, 표가 커도 명함·계정을 지우는 시간은 늘지 않아요(100만 줄에서 계정 하나 지우기 약 0.2초).
- 서버 한 대(프로세스 하나)용이에요. 저장할 때마다 파일 전체를 다시 쓰므로 데이터가 아주 커지면 느려져요. 크게 늘리려면 `server/db.js`만 Node.js에 들어 있는 `node:sqlite`(SQLite, 설치할 패키지 없음)로 바꾸면 돼요 — 바뀐 줄만 쓰게 되어 파일 전체를 다시 쓰지 않아요.

## 배포할 때

1. **Node.js 22 이상**이 깔린 서버를 준비해요.
2. **사라지지 않는 디스크**에 `DATA_DIR`을 둬요. (컨테이너·클라우드라면 영구 볼륨. 재배포할 때 지워지면 모든 회원과 명함이 사라져요.)
3. **HTTPS**는 앞에 둔 프록시(Nginx, Caddy, 클라우드 로드밸런서 등)가 맡게 하고, 이렇게 켜요.
   ```bash
   PORT=3000 HOST=127.0.0.1 PUBLIC_URL=https://card.example.com TRUST_PROXY=1 DATA_DIR=/var/lib/onlinecard node server.js
   ```
   - `PUBLIC_URL`: QR·공유 주소·검색엔진에 알려 줄 진짜 주소
   - `TRUST_PROXY=1`: https 쿠키(Secure)·HSTS, 실제 방문자 IP로 횟수 제한. 프록시 없이 직접 인터넷에 열 때는 켜지 마세요(누구나 IP를 꾸밀 수 있게 돼요).
   - 프록시에서도 요청 크기·시간 제한을 걸어 두세요. (서버 자체도 헤더 15초, 작은 요청 본문(조회 기록 포함)은 '5초 + 1초에 32KB' 안에 다 와야 하고, 연결한 뒤 첫 요청은 15초 안에·요청이 끝난 뒤 다음 요청은 6초 안에 와야 해요(줄바꿈만 보내며 연결을 붙잡아 둘 수 없음). 주고받는 바이트가 60초 동안 하나도 없는 연결은 끊어요(큰 파일을 요청해 놓고 받지 않으며 버티는 연결 막기, 천천히라도 받고 있는 다운로드는 그대로). 한 IP의 동시 연결은 50개까지예요. 프록시 뒤에서는 모든 연결이 프록시에서 오므로 IP별 연결 제한은 꺼져요.)
4. 서버 프로세스는 **하나만** 띄워요. (JSON 파일 저장소와 메모리의 횟수 제한 기록을 씀)
5. systemd·pm2·클라우드 플랫폼이 종료 신호(SIGTERM)로 끄면 저장하고 꺼져요.
6. 검색엔진에는 `https://도메인/sitemap.xml`을 등록해요. (Google Search Console, 네이버 서치어드바이저) Bing·네이버 등에 바로 알리고 싶으면 `INDEXNOW_KEY`를 정해요.

## 비밀번호를 잊은 사용자 돕기

이메일을 보내는 기능이 없어서 '비밀번호 찾기' 메일은 보낼 수 없어요. 대신 운영자가 임시 비밀번호를 만들어 직접 알려 줘요.

1. 연락해 온 사람이 정말 그 계정의 주인인지 먼저 확인해요. (가입한 이메일로 답장을 받는 등)
2. **서버를 꺼요** (`Ctrl+C`). 서버가 켜져 있으면 운영 도구가 데이터를 덮어쓰지 않으려고 거절해요.
3. 서버를 켤 때와 **같은 `DATA_DIR`**로 실행해요.
   ```bash
   node server/admin.js reset-password haneul@example.com
   # 또는
   npm run admin -- reset-password haneul@example.com
   ```
4. 화면에는 임시 비밀번호와 짧은 안내만 나와요. 다시 볼 수 없으니 바로 사용자에게 직접 전달해요. (이름·이메일 같은 정보는 화면에 찍지 않아요)
5. 서버를 다시 켜요. 그 사람은 모든 기기에서 로그아웃돼 있어요. 임시 비밀번호로 로그인한 뒤 바로 새 비밀번호로 바꾸도록 안내해요.

- 임시 비밀번호는 헷갈리는 글자(i·l·o·0·1)를 뺀 영문 소문자·숫자 12자예요. 저장은 다른 비밀번호처럼 해시로만 해요.
- 없는 이메일이면 '그 이메일로 가입한 회원이 없어요'라고 나오고 아무것도 바꾸지 않아요.
- 서버가 꺼져 있는데도 '서버가 켜져 있어서 바꿀 수 없어요'가 나오면, 안내에 나온 `server.lock` 파일을 지운 뒤 다시 실행해요.

## 보안 메모

- **비밀번호**: `crypto.scrypt`(사람마다 다른 16바이트 소금)로 바꾼 값만 저장하고, `timingSafeEqual`로 비교해요.
- **로그인 세션**: 32바이트 무작위 토큰을 `oc_sid` 쿠키로 주고 서버에는 SHA-256만 저장해요. `HttpOnly; SameSite=Lax`, https면 `Secure`. '로그인 유지'는 30일, 아니면 12시간.
- **CSRF**: 데이터를 바꾸는 요청은 `X-Requested-With` 헤더와 `Origin`을 확인해요.
- **횟수 제한**: 로그인(IP+이메일 15분 10번, IP 15분 30번), 가입(IP 1시간 20번), 조회 기록(IP 1분 120번), 비밀번호 확인(비밀번호·이메일 바꾸기와 탈퇴가 함께 15분 10번), 주소 바꾸기(1시간 20번), 기업 명단 올리기(1시간 20번), 파일 동시 올리기(3개).
  제한기는 열쇠를 SHA-256으로 바꿔 기억하고(보낸 값이 아무리 길어도 크기가 같음) 1분마다 끝난 기록을 지우며, 5만 개가 넘으면 가장 오래된 기록부터 비워요(꽉 찼다고 새 사람을 막지 않음). 로그인은 이메일 100자·비밀번호 64자를 넘으면 제한기를 쓰기 전에 400으로 거절하고, IP 제한을 먼저 보고 넘었으면 이메일 기록은 만들지도 않아요(한 IP가 이메일을 바꿔 가며 퍼부어도 다른 사람의 로그인을 막을 수 없게).
- **이메일 바꾸기**는 비밀번호를 먼저 확인한 뒤에야 '이미 가입된 이메일'인지 알려 줘요. 로그인만 훔친 사람이 다른 사람의 가입 여부를 떠볼 수 없게 하려는 거예요.
- **보안 헤더**: `nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, CSP(우리 서버와 cdnjs의 정확히 그 파일만 — `qrcode-generator/1.4.4/qrcode.min.js`, `font-awesome/7.3.1/` — 인라인 스크립트·`style=""` 금지). 라이브러리 버전을 바꾸면 `server/http.js`의 CSP 주소도 같이 바꿔야 해요. 페이지에 인라인 `<script>`나 `style` 속성을 넣으면 서버 모드에서 막혀요. (`<script type="application/json">` 데이터 칸은 괜찮아요)
- **정적 파일은 허용 목록만**: `server/`, `tests/`, `data/`, 숨김 파일, `*.md`, `*.docx`, `package.json`은 보내지 않고, `../`·`%2e%2e`·역슬래시 같은 경로 공격은 404예요.
- **공개 명함**은 공개 정보(`public`)만 보내고, HTML·JSON 모두 이스케이프해요. 남의 명함 id로 요청하면 404(있는지도 알려 주지 않음).
- **파일**: 형식은 서버가 확장자로 정하고 `nosniff`·`CSP: sandbox`를 붙여요. 누구나 받을 수 있는 건 '파일 주인의 활성 명함 공개 정보에 있는 파일'뿐이에요. 올릴 때는 크기(`Content-Length`)를 미리 알려야 하고, 다 받기 전부터 그 크기만큼 용량을 예약해서 동시에 여러 개를 올려도 200MB를 넘지 못해요.
- **주소(Host)**: `PUBLIC_URL`이 없으면 이 컴퓨터를 가리키는 주소(localhost·*.localhost, 진짜 IP 주소 127.x.x.x·::1, 이 컴퓨터의 IP·이름)로 들어온 요청만 canonical·sitemap에 그대로 쓰고, 그 밖의 Host(`127.evil.example` 같은 이름 포함)는 `localhost`로 바꿔요.
- **통계**: IP·브라우저 정보는 날마다 바뀌는 무작위 값과 섞은 해시로 30분 동안 메모리에서만 비교해요. 명함 주인·봇·30분 안의 반복은 세지 않고, 한 IP는 명함 하나에 하루 동안 항목마다 20번까지만 더할 수 있어요(브라우저 정보를 바꿔 가며 부풀리기 막기). 들어온 길(QR·검색·AI)은 방문자의 브라우저가 알려 주는 값(`?src=qr`, 이전 페이지)이라 꾸밀 수 있어서, 통계는 '대략적인 숫자'예요.
- **로그**: 비밀번호·쿠키·이메일은 찍지 않아요. 브라우저가 보내다 끊은 요청은 서버 오류로 남기지 않아요.

## 테스트

```bash
npm test                          # = node --test tests/
node --test                       # 테스트 파일마다 따로 실행
node --test tests/cards.test.js   # 하나만
```

- 테스트마다 진짜 `server.js`를 빈 포트와 임시 `DATA_DIR`로 켜고, 끝나면 끄고 지워요.
- 바깥 서비스에는 요청하지 않아요. IndexNow 테스트도 이 컴퓨터의 가짜 주소로만 보내요.
- Node 22부터 `node --test 폴더/`는 폴더를 뒤지지 않고 그 경로를 실행하므로, `tests/index.js`가 `*.test.js`를 모두 불러와요.
- 파일 용량 테스트는 임시 폴더에 200MB를 잠깐 써요.
- 시험하는 것: 가입·로그인·로그아웃·세션 기한, 마케팅 동의·이메일 바꾸기, 운영 도구(임시 비밀번호·서버 켜짐 거절·남은 잠금 정리), 틀린 비밀번호·횟수 제한, CSRF, 명함 저장·남의 명함 막기·20장 제한, 주소 만들기·바꾸기·옛 주소 301, 공개 페이지의 meta·JSON-LD·cardData·`</script>` 이스케이프·noindex·404·410, 기록 분류(qr·link·search·ai)와 주인·봇·반복 제외, 파일 올리기·받기·용량·형식·공개 규칙(남의 파일 id 끼워 넣기 공격), 기업 명함, 내보내기·탈퇴, 정적 파일 허용 목록·경로 공격, robots·sitemap, IndexNow.
