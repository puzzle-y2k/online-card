// 포트폴리오 파일 올리기·받기·지우기, 공개 규칙, 형식·크기·용량 제한 테스트
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PEOPLE, makeClient, newId, sampleCard, saveCard, signedUpClient, startServer } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a3e0d2a30000000049454e44ae426082', 'hex'); // 1×1 PNG

// 파일 올리기 (api_script.js의 uploadFile처럼 X-File-Name에 encodeURIComponent한 이름)
function upload(client, id, name, bytes, headers) {
  return client.request('PUT', '/api/files/' + id, {
    body: bytes,
    headers: Object.assign({ 'Content-Type': 'application/octet-stream' }, name === null ? {} : { 'X-File-Name': encodeURIComponent(name) }, headers || {})
  });
}

// 포트폴리오에 파일을 붙인 명함
function cardWithFile(file, overrides) {
  return sampleCard(Object.assign({ portfolio: [{ kind: 'file', id: file.id, name: file.name, size: file.size }] }, overrides || {}));
}

describe('포트폴리오 파일', function () {
  let server;
  let haneul;
  let bada;
  before(async function () {
    server = await startServer();
    haneul = await signedUpClient(server.base, PEOPLE.haneul);
    bada = await signedUpClient(server.base, PEOPLE.bada);
  });
  after(async function () {
    await server.stop();
  });

  test('올리면 201 { file }, 주인은 받을 수 있고 안전한 헤더가 붙는다', async function () {
    const id = newId();
    const res = await upload(haneul, id, '포트폴리오 이미지.png', PNG);
    assert.equal(res.status, 201);
    assert.deepEqual(res.data, { file: { id: id, name: '포트폴리오 이미지.png', size: PNG.length } });
    assert.ok(fs.existsSync(path.join(server.dataDir, 'files', id)));

    const got = await haneul.get('/api/files/' + id);
    assert.equal(got.status, 200);
    assert.ok(got.buffer.equals(PNG));
    assert.equal(got.headers.get('content-type'), 'image/png');
    assert.equal(got.headers.get('content-security-policy'), 'sandbox');
    assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(got.headers.get('content-disposition'), 'inline; filename="_____ ___.png"; filename*=UTF-8\'\'%ED%8F%AC%ED%8A%B8%ED%8F%B4%EB%A6%AC%EC%98%A4%20%EC%9D%B4%EB%AF%B8%EC%A7%80.png');
    const download = await haneul.get('/api/files/' + id + '?download=1');
    assert.match(download.headers.get('content-disposition'), /^attachment; /);
    const etag = got.headers.get('etag');
    assert.equal((await haneul.get('/api/files/' + id, { headers: { 'If-None-Match': etag } })).status, 304);
  });

  test('공개 규칙: 주인의 활성 명함 공개 정보에 있는 파일만 누구나 받을 수 있다', async function () {
    const file = { id: newId(), name: 'resume.pdf', size: 9 };
    await upload(haneul, file.id, file.name, Buffer.from('%PDF-1.4\n'));
    const anonymous = makeClient(server.base);
    assert.equal((await anonymous.get('/api/files/' + file.id)).status, 404); // 아직 어느 명함에도 없음

    const hiddenCard = cardWithFile(file, { showPortfolio: false });   // 명함에는 있지만 포트폴리오를 숨김
    await saveCard(haneul, hiddenCard);
    assert.equal((await anonymous.get('/api/files/' + file.id)).status, 404);

    const shown = Object.assign({}, hiddenCard, { showPortfolio: true });
    await saveCard(haneul, shown);
    const pdf = await anonymous.get('/api/files/' + file.id);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match(pdf.headers.get('content-disposition'), /^inline; filename="resume\.pdf"/);
    assert.equal(pdf.headers.get('content-security-policy'), 'sandbox');
  });

  test('공격: 남의 비공개 파일 id를 내 명함에 적어도 그 파일은 공개되지 않는다', async function () {
    const secret = { id: newId(), name: 'secret.png', size: PNG.length };
    await upload(haneul, secret.id, secret.name, PNG);                 // 김하늘의 비공개 파일
    const trap = cardWithFile(secret, { name: '박바다' });              // 박바다가 그 id를 자기 공개 명함에 넣음
    assert.equal((await saveCard(bada, trap)).status, 201);
    assert.equal((await makeClient(server.base).get('/api/files/' + secret.id)).status, 404);
    assert.equal((await bada.get('/api/files/' + secret.id)).status, 404);
    assert.equal((await upload(bada, secret.id, 'overwrite.png', PNG)).status, 409); // 덮어쓰기도 안 됨
    assert.equal((await upload(bada, secret.id, 'overwrite.png', PNG)).data.error.code, 'FILE_ID_TAKEN');
    assert.equal((await bada.del('/api/files/' + secret.id)).status, 404);
    assert.equal((await haneul.get('/api/files/' + secret.id)).status, 200); // 주인은 그대로 받음
  });

  test('형식은 확장자로만 정한다: 허용 목록 밖은 415, 그림이라 속인 HTML도 image/png로만 보냄', async function () {
    for (const name of ['virus.exe', 'page.html', 'icon.svg', 'script.js', 'noext', 'archive.zip']) {
      const res = await upload(haneul, newId(), name, Buffer.from('<html><script>alert(1)</script></html>'));
      assert.equal(res.status, 415, name);
      assert.equal(res.data.error.code, 'FILE_TYPE');
    }
    const fakeId = newId();
    await upload(haneul, fakeId, 'fake.PNG', Buffer.from('<html><script>alert(1)</script></html>'), { 'Content-Type': 'text/html' });
    const fake = await haneul.get('/api/files/' + fakeId);
    assert.equal(fake.headers.get('content-type'), 'image/png');      // 브라우저가 보낸 text/html은 무시
    const slides = newId();
    await upload(haneul, slides, '발표 자료.pptx', Buffer.from('PK fake pptx'));
    const pptx = await haneul.get('/api/files/' + slides);
    assert.equal(pptx.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    assert.match(pptx.headers.get('content-disposition'), /^attachment; /); // 미리 볼 수 없는 형식은 늘 내려받기
    const hwp = newId();
    await upload(haneul, hwp, '보고서.hwp', Buffer.from('HWP fake'));
    assert.match((await haneul.get('/api/files/' + hwp)).headers.get('content-disposition'), /^attachment; /);
  });

  test('이름·id·로그인·CSRF 검사', async function () {
    assert.equal((await upload(haneul, newId(), null, PNG)).status, 400);                  // 이름 없음
    assert.equal((await upload(haneul, 'BAD-ID', 'a.png', PNG)).status, 400);
    assert.equal((await upload(haneul, newId(), 'empty.png', Buffer.alloc(0))).status, 400); // 빈 파일
    assert.equal((await upload(makeClient(server.base), newId(), 'a.png', PNG)).status, 401);
    const noCsrf = await haneul.request('PUT', '/api/files/' + newId(), { body: PNG, csrf: false, headers: { 'X-File-Name': 'a.png' } });
    assert.equal(noCsrf.status, 403);
    const tricky = newId();
    const res = await upload(haneul, tricky, '../../etc/passwd.png', PNG);
    assert.equal(res.status, 201);
    assert.equal(res.data.file.name, '.._.._etc_passwd.png');          // 폴더 구분 기호는 _로
    assert.ok(fs.existsSync(path.join(server.dataDir, 'files', tricky))); // 디스크에는 id 이름으로만 저장
  });

  test('20MB가 넘는 파일은 413 FILE_TOO_LARGE', async function () {
    const res = await upload(haneul, newId(), 'big.pdf', Buffer.alloc(20 * 1024 * 1024 + 1));
    assert.equal(res.status, 413);
    assert.equal(res.data.error.code, 'FILE_TOO_LARGE');
    assert.equal(fs.readdirSync(path.join(server.dataDir, 'files')).filter(function (name) {
      return name.startsWith('.upload-');
    }).length, 0);                                                       // 임시 파일이 남지 않음
  });

  test('지우기: 주인만 204, 명함을 지우면 그 명함에만 쓰던 파일도 지워진다', async function () {
    const loose = newId();
    await upload(haneul, loose, 'loose.png', PNG);
    assert.equal((await haneul.del('/api/files/' + loose)).status, 204);
    assert.equal((await haneul.get('/api/files/' + loose)).status, 404);
    assert.ok(!fs.existsSync(path.join(server.dataDir, 'files', loose)));

    const only = { id: newId(), name: 'only.png', size: PNG.length };
    const shared = { id: newId(), name: 'shared.png', size: PNG.length };
    await upload(haneul, only.id, only.name, PNG);
    await upload(haneul, shared.id, shared.name, PNG);
    const first = sampleCard({ portfolio: [{ kind: 'file', id: only.id, name: only.name, size: only.size }, { kind: 'file', id: shared.id, name: shared.name, size: shared.size }] });
    const second = cardWithFile(shared, { name: '김하늘 둘째' });
    await saveCard(haneul, first);
    await saveCard(haneul, second);
    assert.equal((await haneul.del('/api/cards/' + first.id)).status, 204);
    assert.equal((await haneul.get('/api/files/' + only.id)).status, 404);   // 이 명함에만 있던 파일은 지워짐
    assert.equal((await haneul.get('/api/files/' + shared.id)).status, 200); // 다른 명함이 쓰는 파일은 남음
  });

  test('프로필 사진: 공개 명함의 photo는 누구나 받고, 남의 명함에 적은 사진은 안 보이며, 명함을 지우면 사진도 지워진다', async function () {
    const photo = newId();
    await upload(haneul, photo, 'profile.jpg', PNG);
    const anonymous = makeClient(server.base);
    assert.equal((await anonymous.get('/api/files/' + photo)).status, 404);   // 아직 어느 명함에도 없음

    const card = sampleCard({ photo: photo });
    assert.equal((await saveCard(haneul, card)).status, 201);
    const got = await anonymous.get('/api/files/' + photo);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('content-type'), 'image/jpeg');             // 형식은 확장자로 (사진은 늘 profile.jpg로 올림)
    assert.match(got.headers.get('content-disposition'), /^inline; /);       // <img>로 바로 보여 줄 수 있게

    const other = newId();
    await upload(haneul, other, 'secret.jpg', PNG);
    assert.equal((await saveCard(bada, sampleCard({ name: '박바다', photo: other }))).status, 201); // 남의 사진 id를 내 명함에
    assert.equal((await anonymous.get('/api/files/' + other)).status, 404);

    assert.equal((await haneul.del('/api/cards/' + card.id)).status, 204);
    assert.equal((await haneul.get('/api/files/' + photo)).status, 404);      // 이 명함에만 쓰던 사진은 함께 지워짐
    assert.ok(!fs.existsSync(path.join(server.dataDir, 'files', photo)));
  });
});

describe('파일 용량 200MB', function () {
  let server;
  before(async function () {
    server = await startServer();
  });
  after(async function () {
    await server.stop();
  });

  test('합계가 200MB를 넘으면 413 QUOTA, 같은 id로 바꿔 올리기는 기존 크기를 빼고 계산', async function () {
    const client = await signedUpClient(server.base, PEOPLE.seojun);
    const twenty = Buffer.alloc(20 * 1024 * 1024, 7);
    const ids = [];
    for (let i = 0; i < 10; i++) {
      const id = newId();
      ids.push(id);
      assert.equal((await upload(client, id, 'part' + i + '.pdf', twenty)).status, 201);
    }
    const over = await upload(client, newId(), 'one-more.png', PNG);
    assert.equal(over.status, 413);
    assert.equal(over.data.error.code, 'QUOTA');
    assert.equal((await upload(client, ids[0], 'part0-v2.pdf', twenty)).status, 201); // 바꿔 올리기는 괜찮음
    await client.del('/api/files/' + ids[1]);
    assert.equal((await upload(client, newId(), 'after-delete.png', PNG)).status, 201);
    const other = await signedUpClient(server.base, PEOPLE.bada);
    assert.equal((await upload(other, newId(), 'mine.png', PNG)).status, 201);       // 용량은 사람마다 따로
  });
});
