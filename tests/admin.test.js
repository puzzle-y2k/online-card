// 운영 도구(server/admin.js reset-password)와 데이터 폴더 잠금(server.lock) 테스트
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PEOPLE, ROOT, makeClient, signedUpClient, startServer } from './helpers.js';

// 운영 도구 실행 → { code: 끝난 번호(0이면 성공), stdout, stderr }
function runAdmin(args, dataDir) {
  return new Promise(function (resolve) {
    execFile(process.execPath, [path.join(ROOT, 'server', 'admin.js')].concat(args), {
      cwd: ROOT,
      env: Object.assign({}, process.env, { DATA_DIR: dataDir })
    }, function (error, stdout, stderr) {
      resolve({ code: error ? error.code : 0, stdout: stdout, stderr: stderr });
    });
  });
}

// 이미 끝난 프로세스의 번호 (강제 종료로 남은 잠금 파일 흉내용)
function deadPid() {
  return new Promise(function (resolve) {
    const child = spawn(process.execPath, ['-e', '']);
    child.on('exit', function () {
      resolve(child.pid);
    });
  });
}

describe('운영 도구: 비밀번호 다시 만들기', function () {
  test('사용법 안내와 db.json이 없는 폴더', async function () {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'onlinecard-admin-'));
    const usage = await runAdmin([], empty);
    assert.equal(usage.code, 1);
    assert.match(usage.stderr, /사용법: node server\/admin\.js reset-password <이메일>/);
    const missing = await runAdmin(['reset-password', 'haneul@example.com'], empty);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /데이터 파일을 찾지 못했어요/);
    assert.equal(fs.existsSync(path.join(empty, 'server.lock')), false); // 실패해도 잠금은 풀림
    const typo = path.join(empty, 'no-such-folder');
    const noFolder = await runAdmin(['reset-password', 'haneul@example.com'], typo);
    assert.equal(noFolder.code, 1);
    assert.match(noFolder.stderr, /데이터 폴더를 찾지 못했어요/);
    assert.equal(fs.existsSync(typo), false);                            // 잘못 친 경로에 폴더를 만들지 않음
    fs.rmSync(empty, { recursive: true, force: true });
  });

  test('서버가 켜져 있으면 거절, 끄고 실행하면 임시 비밀번호만 알려 주고 모든 세션을 끊는다', async function () {
    let server = await startServer();
    try {
      await resetFlow();
    } finally {
      await server.stop();                                            // 실패해도 서버가 남지 않게
    }

    async function resetFlow() {
    const dataDir = server.dataDir;
    const client = await signedUpClient(server.base, PEOPLE.haneul);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'server.lock'), 'utf8')).role, 'server'); // 켜져 있는 동안 잠금

    const refused = await runAdmin(['reset-password', PEOPLE.haneul.email], dataDir);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /서버가 켜져 있어서 바꿀 수 없어요/);
    assert.equal(refused.stdout, '');
    assert.equal((await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password })).status, 200);

    const second = await startServer({}, { dataDir: dataDir }).then(function (other) {
      return other.stop({ keepData: true }).then(function () {
        return 'started';
      });
    }, function (error) {
      return error.message;
    });
    assert.match(second, /같은 데이터 폴더\(DATA_DIR\)를 쓰는 서버나 운영 도구가 이미 실행 중이에요/); // 같은 폴더로 서버 두 개는 안 켜짐

    await server.stop({ keepData: true });
    assert.equal(fs.existsSync(path.join(dataDir, 'server.lock')), false); // 끄면 잠금이 풀림
    const res = await runAdmin(['reset-password', ' HANEUL@Example.com '], dataDir);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stderr, '');
    const lines = res.stdout.trim().split('\n');
    assert.equal(lines.length, 2);                                      // 임시 비밀번호와 짧은 안내만
    const match = /^임시 비밀번호: ([a-z2-9]{12})$/.exec(lines[0]);
    assert.ok(match, lines[0]);
    const temp = match[1];
    assert.match(temp, /[a-z]/);
    assert.match(temp, /[0-9]/);
    assert.match(lines[1], /새 비밀번호로 바꾸도록 안내해 주세요/);
    assert.ok(!res.stdout.includes('example.com'));
    assert.ok(!res.stdout.includes('김하늘'));
    assert.ok(!res.stdout.includes('scrypt'));
    const db = fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8');
    assert.ok(!db.includes(temp));                                     // 임시 비밀번호도 해시로만 저장
    assert.equal(Object.keys(JSON.parse(db).sessions).length, 0);      // 모든 세션 삭제
    assert.equal(fs.existsSync(path.join(dataDir, 'server.lock')), false);

    server = await startServer({}, { dataDir: dataDir });
    const oldSession = makeClient(server.base);                        // 다시 켠 서버(새 포트)에 예전 쿠키로
    oldSession.jar.set('oc_sid', client.jar.get('oc_sid'));
    assert.equal((await oldSession.get('/api/auth/me')).data.user, null); // 예전 로그인은 풀림
    const old = await makeClient(server.base).post('/api/auth/login', { email: PEOPLE.haneul.email, password: PEOPLE.haneul.password });
    assert.equal(old.status, 401);
    const fresh = makeClient(server.base);
    assert.equal((await fresh.post('/api/auth/login', { email: PEOPLE.haneul.email, password: temp })).status, 200);
    const changed = await fresh.post('/api/account/password', { currentPassword: temp, newPassword: 'mynew12345' });
    assert.equal(changed.status, 204);                                 // 임시 비밀번호는 규칙에 맞아서 바로 바꿀 수 있음
    }
  });

  test('없는 이메일이면 실패하고 임시 비밀번호를 찍지 않는다', async function () {
    const server = await startServer();
    await signedUpClient(server.base, PEOPLE.bada);
    await server.stop({ keepData: true });
    const res = await runAdmin(['reset-password', 'nobody@example.com'], server.dataDir);
    assert.equal(res.code, 1);
    assert.match(res.stderr, /그 이메일로 가입한 회원이 없어요/);
    assert.ok(!res.stdout.includes('임시 비밀번호'));
    fs.rmSync(server.dataDir, { recursive: true, force: true });
  });

  test('강제 종료로 남은 잠금(꺼진 프로세스 번호)은 알아서 정리하고 진행한다', async function () {
    const server = await startServer();
    await signedUpClient(server.base, PEOPLE.seojun);
    await server.stop({ keepData: true });
    const lock = path.join(server.dataDir, 'server.lock');
    fs.writeFileSync(lock, JSON.stringify({ pid: await deadPid(), role: 'server', startedAt: new Date().toISOString() }));
    const res = await runAdmin(['reset-password', PEOPLE.seojun.email], server.dataDir);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /^임시 비밀번호: /);
    fs.writeFileSync(lock, '{ broken');                                  // 망가진 잠금 파일도 정리
    const again = await startServer({}, { dataDir: server.dataDir });
    assert.equal((await makeClient(again.base).get('/api/health')).status, 200);
    await again.stop();
  });
});
