// 서버 모듈을 직접 불러서 하는 작은 테스트: 저장소(원자적 저장·백업), 주인 없는 파일 정리, 이스케이프 도우미, 망가진 db.json
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { allRows, flushDb, getRow, openDb, putRow } from '../server/db.js';
import { sweepOrphanFiles } from '../server/files.js';
import { cookieText, escapeHtml, jsonForScript } from '../server/http.js';
import { hostForUrl, isLoopbackHost, lanUrls } from '../server/util.js';
import { createLimiter } from '../server/ratelimit.js';
import { seoulToday, startServer } from './helpers.js';

describe('저장소와 파일 정리 (모듈 직접)', function () {
  let dir;
  before(function () {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onlinecard-unit-'));
    fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ version: 1, users: { u1: { id: 'u1', name: '김하늘' } } }));
    openDb(dir);
  });
  after(function () {
    flushDb();                                                       // 남은 저장 예약을 끝낸 뒤 폴더 지우기
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('읽고, 바꾸고, 저장하면 하루 한 번 백업을 남긴다', function () {
    assert.equal(getRow('users', 'u1').name, '김하늘');
    assert.equal(getRow('users', 'constructor'), null);              // 프로토타입 이름은 행이 아님
    putRow('users', 'u2', { id: 'u2', name: '박바다' });
    flushDb();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
    assert.equal(saved.users.u2.name, '박바다');
    assert.deepEqual(Object.keys(saved).sort(), ['cards', 'companies', 'files', 'retired', 'sessions', 'slugs', 'stats', 'users', 'version']);
    const backup = JSON.parse(fs.readFileSync(path.join(dir, 'backups', 'db-' + seoulToday() + '.json'), 'utf8'));
    assert.equal(backup.users.u2, undefined);                        // 백업은 덮어쓰기 전 내용
    assert.equal(fs.existsSync(path.join(dir, 'db.json.tmp')), false);
    assert.equal((fs.statSync(path.join(dir, 'db.json')).mode & 0o777), 0o600); // 나만 읽고 쓰는 파일
  });

  test('하루가 지나도 어느 명함에도 안 붙은 파일만 정리한다', async function () {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    const files = path.join(dir, 'files');
    ['orphan1', 'used1', 'photo1', 'fresh1', 'other1'].forEach(function (id) {
      fs.writeFileSync(path.join(files, id), 'x');
    });
    putRow('files', 'orphan1', { id: 'orphan1', ownerId: 'u1', name: 'a.png', ext: 'png', size: 1, createdAt: old, updatedAt: old });
    putRow('files', 'used1', { id: 'used1', ownerId: 'u1', name: 'b.png', ext: 'png', size: 1, createdAt: old, updatedAt: old });
    putRow('files', 'photo1', { id: 'photo1', ownerId: 'u1', name: 'profile.jpg', ext: 'jpg', size: 1, createdAt: old, updatedAt: old });
    putRow('cards', 'card0', { id: 'card0', ownerId: 'u1', kind: 'personal', data: { photo: 'photo1', portfolio: [] }, public: { name: '김하늘', photo: 'photo1' } }); // 프로필 사진으로 쓰는 파일
    putRow('files', 'fresh1', { id: 'fresh1', ownerId: 'u1', name: 'c.png', ext: 'png', size: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    putRow('files', 'other1', { id: 'other1', ownerId: 'u2', name: 'd.png', ext: 'png', size: 1, createdAt: old, updatedAt: old });
    putRow('cards', 'card1', { id: 'card1', ownerId: 'u1', kind: 'personal', data: { portfolio: [{ kind: 'file', id: 'used1' }] }, public: { name: '김하늘' } });
    putRow('cards', 'card2', { id: 'card2', ownerId: 'u1', kind: 'personal', data: {}, public: { name: '김하늘', portfolio: [{ kind: 'file', id: 'other1' }] } }); // 남의 파일을 가리킴
    await sweepOrphanFiles();
    assert.deepEqual(allRows('files').map(function (file) {
      return file.id;
    }).sort(), ['fresh1', 'photo1', 'used1']);
    assert.equal(fs.existsSync(path.join(files, 'orphan1')), false);
    assert.equal(fs.existsSync(path.join(files, 'other1')), false);   // 남의 명함에 적혀 있어도 주인 명함이 아니면 정리
    assert.equal(fs.existsSync(path.join(files, 'used1')), true);
  });
});

describe('이스케이프 도우미', function () {
  test('jsonForScript: </script>와 줄 구분 문자가 <script> 안에서 안전', function () {
    const lineSeparator = String.fromCharCode(0x2028);
    const value = { name: '</script><script>alert(1)</script>', note: 'A & B' + lineSeparator + String.fromCharCode(0x2029) };
    const text = jsonForScript(value);
    assert.ok(!/[<>&]/.test(text));
    assert.ok(!text.includes(lineSeparator));
    assert.deepEqual(JSON.parse(text), value);
  });

  test('escapeHtml과 쿠키 글자', function () {
    assert.equal(escapeHtml('<a href="x">\'&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    assert.equal(cookieText('oc_sid', 'abc', { maxAge: 60, secure: true }), 'oc_sid=abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure');
    assert.equal(cookieText('oc_sid', 'abc'), 'oc_sid=abc; Path=/; HttpOnly; SameSite=Lax');
  });
});

describe('횟수 제한기 메모리 (SEC-01)', function () {
  test('열쇠는 길이와 상관없이 같은 크기로 기억하고, 같은 값은 같은 열쇠', function () {
    const limiter = createLimiter(2, 60000);
    const huge = 'x'.repeat(1000000);
    assert.equal(limiter.hit(huge).ok, true);
    assert.equal(limiter.hit(huge).ok, true);
    assert.equal(limiter.hit(huge).ok, false);                        // 같은 값 → 같은 열쇠
    assert.equal(limiter.size(), 1);
    limiter.reset(huge);
    assert.equal(limiter.size(), 0);
  });

  test('열쇠가 50,000개로 꽉 차도 새 열쇠를 막지 않고, 가장 오래된 기록부터 비움 (SEC-10)', function () {
    const limiter = createLimiter(5, 60000);
    for (let i = 0; i < 50000; i++) limiter.hit('ip-' + i);
    assert.equal(limiter.size(), 50000);
    assert.equal(limiter.hit('new-key').ok, true);                    // 꽉 찼다고 새 사람을 막지 않음
    assert.equal(limiter.size(), 50000);                              // 가장 오래된 기록(ip-0) 하나를 비우고 받음
    for (let i = 0; i < 4; i++) limiter.hit('ip-49999');
    assert.equal(limiter.hit('ip-49999').ok, false);                  // 최근 기록은 그대로 셈 (6번째 → 막힘)
    assert.equal(limiter.hit('ip-0').ok, true);                       // 비워진 기록은 새로 셈
  });

  test('끝난 기록은 앞에서부터 치우고, 다시 쓰는 열쇠는 맨 뒤로 (오래된 것부터 비우는 순서가 맞게)', async function () {
    const limiter = createLimiter(1, 40);
    limiter.hit('a');
    limiter.hit('b');
    await new Promise(function (resolve) {
      setTimeout(resolve, 60);
    });
    assert.equal(limiter.hit('a').ok, true);                          // 창이 끝난 'a'는 새로 셈 (맨 뒤로 옮겨짐)
    assert.equal(limiter.hit('a').ok, false);
    assert.equal(limiter.size(), 2);
  });
});

describe('다른 기기에서 여는 주소 (lanUrls)', function () {
  test('루프백 HOST면 [], 0.0.0.0·::·빈 값이면 바깥 IPv4 전부, 특정 주소면 그 주소 하나', function () {
    for (const host of ['127.0.0.1', '127.0.0.2', 'localhost', 'LOCALHOST', '::1', '[::1]', '::ffff:127.0.0.1', 'app.localhost']) {
      assert.equal(isLoopbackHost(host), true, host);
      assert.deepEqual(lanUrls(host, 3000), [], host);
    }
    const expected = [];
    Object.values(os.networkInterfaces()).forEach(function (list) {
      (list || []).forEach(function (item) {
        if (item.family === 'IPv4' && !item.internal) expected.push('http://' + item.address + ':3000');
      });
    });
    for (const host of ['0.0.0.0', '::', '']) {
      assert.equal(isLoopbackHost(host), false, host);
      assert.deepEqual(lanUrls(host, 3000), expected, host);         // 지금까지와 같음
    }
    assert.deepEqual(lanUrls('192.168.0.12', 3000), ['http://192.168.0.12:3000']);
    assert.deepEqual(lanUrls('fe80::1', 3000), ['http://[fe80::1]:3000']);
    assert.equal(hostForUrl('::1'), '[::1]');
    assert.equal(hostForUrl('127.0.0.1'), '127.0.0.1');
  });
});

describe('망가진 db.json', function () {
  test('서버가 켜지지 않고, 파일 내용(이메일 등)을 로그에 찍지 않는다', async function () {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onlinecard-broken-'));
    fs.writeFileSync(path.join(dir, 'db.json'), '{"users":{"u1":{"email":"leak@example.com"');
    let message = '';
    try {
      const server = await startServer({}, { dataDir: dir });
      await server.stop();
    } catch (error) {
      message = error.message;
    }
    fs.rmSync(dir, { recursive: true, force: true });
    assert.match(message, /데이터 파일을 읽지 못했어요/);
    assert.match(message, /backups/);
    assert.ok(!message.includes('leak@example.com'));
  });
});
