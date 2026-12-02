// ===== IndexNow: 바뀐 명함 주소를 검색엔진에 바로 알리기 =====
// INDEXNOW_KEY와 https 공개 주소(PUBLIC_URL)가 모두 있을 때만 켜진다. 기본은 꺼짐 (테스트에서도 보내지 않음).
// 검색에 노출되는 명함이 생기거나·바뀌거나·지워지면 주소를 모아 두었다가, 1분에 한 번까지만 묶어서 보낸다.
import { config } from './config.js';

const FIRST_DELAY = 3000;   // 처음 바뀐 뒤 3초 동안 더 모아서 한 번에 보냄
const MIN_GAP = 60 * 1000;  // 보낸 뒤 1분 동안은 다시 보내지 않음

const queue = new Set();    // 보낼 주소들 (같은 주소는 한 번만)
let timer = null;
let lastSent = 0;

// 키 파일 주소: '/<키>.txt' (검색엔진이 이 파일로 '이 사이트의 키가 맞다'고 확인함). 꺼져 있으면 ''
export function indexNowKeyPath() {
  return config.indexNow ? '/' + config.indexNowKey + '.txt' : '';
}

// 명함 주소(slug)들을 알릴 목록에 넣음
export function notifyIndexNow(slugs) {
  if (!config.indexNow || !Array.isArray(slugs) || slugs.length === 0) return;
  slugs.forEach(function (slug) {
    queue.add(config.publicUrl + '/c/' + slug);
  });
  if (timer) return;                                          // 이미 보낼 예정
  const wait = Math.max(FIRST_DELAY, lastSent + MIN_GAP - Date.now());
  timer = setTimeout(sendBatch, wait);
  timer.unref();                                              // 이 타이머 때문에 서버가 안 꺼지는 일이 없게
}

// 모아 둔 주소를 한 번에 보냄
async function sendBatch() {
  timer = null;
  const urlList = Array.from(queue).slice(0, 10000);          // IndexNow는 한 번에 1만 개까지
  urlList.forEach(function (url) {
    queue.delete(url);
  });
  lastSent = Date.now();
  try {
    const response = await fetch(config.indexNowEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: new URL(config.publicUrl).host,
        key: config.indexNowKey,
        keyLocation: config.publicUrl + indexNowKeyPath(),
        urlList: urlList
      }),
      signal: AbortSignal.timeout(10000)                      // 10초 안에 답이 없으면 포기
    });
    if (!response.ok) console.warn('[IndexNow] 검색엔진이 알림을 받지 않았어요. (응답 ' + response.status + ')');
  } catch (error) {
    console.warn('[IndexNow] 알림을 보내지 못했어요: ' + error.message);
  }
  if (queue.size > 0 && !timer) {                             // 보내는 사이 새로 쌓였으면 1분 뒤 또 보냄
    timer = setTimeout(sendBatch, MIN_GAP);
    timer.unref();
  }
}
