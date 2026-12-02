// IndexNow 테스트: 기본은 꺼짐. 켤 때도 진짜 IndexNow가 아니라 이 컴퓨터의 가짜 주소(INDEXNOW_ENDPOINT)로만 보낸다
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PEOPLE, makeClient, sampleCard, saveCard, signedUpClient, startServer, wait } from './helpers.js';

describe('IndexNow 기본값', function () {
  test('키가 없거나 공개 주소가 https 인터넷 주소가 아니면 꺼져 있다', async function () {
    const plain = await startServer();
    assert.equal((await makeClient(plain.base).get('/api/config')).data.indexNow, false);
    await plain.stop();
    const local = await startServer({ INDEXNOW_KEY: 'abcdef1234567890', PUBLIC_URL: 'http://localhost:3000' });
    assert.equal((await makeClient(local.base).get('/api/config')).data.indexNow, false);
    assert.equal((await makeClient(local.base).get('/abcdef1234567890.txt')).status, 404);
    assert.match(local.output(), /IndexNow는 PUBLIC_URL이 https 공개 주소일 때만 켜져요/);
    await local.stop();
  });
});

describe('IndexNow 켜짐 (가짜 받는 곳)', function () {
  let server;
  let mock;
  const received = [];
  const KEY = 'onlinecardtestkey123';

  before(async function () {
    mock = http.createServer(function (req, res) {
      let body = '';
      req.on('data', function (chunk) {
        body += chunk;
      });
      req.on('end', function () {
        received.push({ method: req.method, url: req.url, type: req.headers['content-type'], body: JSON.parse(body) });
        res.writeHead(200);
        res.end();
      });
    });
    await new Promise(function (resolve) {
      mock.listen(0, '127.0.0.1', resolve);
    });
    server = await startServer({
      INDEXNOW_KEY: KEY,
      PUBLIC_URL: 'https://card.example.com',
      INDEXNOW_ENDPOINT: 'http://127.0.0.1:' + mock.address().port + '/indexnow'
    });
  });
  after(async function () {
    await server.stop();
    await new Promise(function (resolve) {
      mock.close(resolve);
    });
  });

  test('키 파일을 보내고, 검색 노출 명함만 묶어서 한 번에 알린다', async function () {
    assert.equal((await makeClient(server.base).get('/api/config')).data.indexNow, true);
    const keyFile = await makeClient(server.base).get('/' + KEY + '.txt');
    assert.equal(keyFile.status, 200);
    assert.equal(keyFile.text, KEY);

    const client = await signedUpClient(server.base, PEOPLE.haneul);
    await saveCard(client, sampleCard({ name: '김하늘 숨김', searchable: false }));  // 검색 노출을 끈 명함은 알리지 않음
    const shown = await saveCard(client, sampleCard({ name: '김하늘' }));
    const slug = shown.data.card.slug;
    for (let i = 0; i < 60 && received.length === 0; i++) await wait(100);         // 처음 알림은 약 3초 뒤
    assert.equal(received.length, 1);
    assert.equal(received[0].method, 'POST');
    assert.equal(received[0].url, '/indexnow');
    assert.match(received[0].type, /^application\/json/);
    assert.deepEqual(received[0].body, {
      host: 'card.example.com',
      key: KEY,
      keyLocation: 'https://card.example.com/' + KEY + '.txt',
      urlList: ['https://card.example.com/c/' + slug]
    });
    await saveCard(client, Object.assign(sampleCard({ name: '또 다른 명함' })));
    await wait(3500);
    assert.equal(received.length, 1);                                               // 1분 안에는 다시 보내지 않음 (모아 둠)
  });
});
