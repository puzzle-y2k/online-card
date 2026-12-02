// ===== 요청 횟수 제한 =====
// 짧은 시간에 너무 많이 요청하면(비밀번호 마구 넣어 보기, 가입 반복 등) 잠시 막는다.
// 정해진 시간(창) 동안 센 횟수가 한도를 넘으면 막고, 창이 끝나면 다시 0부터 센다. 기록은 메모리에만 둔다.
// 메모리를 지키는 규칙 (공격자가 아주 긴 값이나 아주 많은 값을 보내도 서버가 버티고, 다른 사람은 막히지 않게):
//   - 열쇠는 SHA-256 해시(64자)로 바꿔 저장해서, 보낸 값이 아무리 길어도 기록 하나의 크기는 같다
//   - 기록은 만든 순서(= 창이 끝나는 순서)대로 들고 있어서, 1분마다 앞에서부터 끝난 기록만 빠르게 지운다
//   - 기록이 MAX_KEYS개로 꽉 차면 가장 오래된 기록부터 비우고 새 기록을 받는다 (꽉 찼다고 새 사람을 막지 않음)
import crypto from 'node:crypto';
import { HttpError } from './http.js';

const MAX_KEYS = 50000;          // 한 제한기가 기억하는 열쇠의 최대 개수
const SWEEP_EVERY = 60 * 1000;   // 1분마다 정리

// 제한기 만들기: limit번까지 허용, windowMs 동안 셈
export function createLimiter(limit, windowMs) {
  const buckets = new Map(); // 열쇠의 해시 → { count: 센 횟수, resetAt: 다시 0이 되는 시각 } (Map은 넣은 순서를 기억함)

  // 끝난 기록 정리: 앞(오래된 것)부터 보다가 아직 안 끝난 기록이 나오면 멈춤 (창 길이가 모두 같아서 뒤는 더 늦게 끝남)
  function sweep() {
    const now = Date.now();
    for (const entry of buckets) {
      if (entry[1].resetAt > now) break;
      buckets.delete(entry[0]);
    }
  }
  setInterval(sweep, SWEEP_EVERY).unref();   // unref: 이 타이머 때문에 프로그램이 안 끝나는 일이 없게

  // 열쇠를 고정 길이로: 어떤 글자든 SHA-256 16진수 64자
  function hashKey(key) {
    return crypto.createHash('sha256').update(String(key)).digest('hex');
  }

  return {
    // 한 번 세고 결과를 알려 줌 → { ok: 허용되는지, retryAfter: 몇 초 뒤에 다시 되는지 }
    hit: function (key) {
      const now = Date.now();
      const hashed = hashKey(key);
      let bucket = buckets.get(hashed);
      if (!bucket || bucket.resetAt <= now) {
        if (bucket) buckets.delete(hashed);          // 끝난 기록은 지우고 맨 뒤에 새로 넣음 (순서 = 끝나는 순서 유지)
        if (buckets.size >= MAX_KEYS) sweep();       // 꽉 찼으면 먼저 끝난 기록을 치우고
        while (buckets.size >= MAX_KEYS) {           // 그래도 꽉 차면 가장 오래된 기록부터 비움
          buckets.delete(buckets.keys().next().value);
        }
        bucket = { count: 0, resetAt: now + windowMs };  // 새 창 시작
        buckets.set(hashed, bucket);
      }
      bucket.count++;
      return { ok: bucket.count <= limit, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
    },
    // 기록 지우기 (예: 로그인에 성공하면 그 이메일의 실패 횟수를 지움)
    reset: function (key) {
      buckets.delete(hashKey(key));
    },
    // 지금 기억하는 열쇠 수 (테스트·점검용)
    size: function () {
      return buckets.size;
    }
  };
}

// '요청이 너무 많아요' 오류 (Retry-After 헤더로 몇 초 뒤에 다시 하면 되는지 알려 줌)
//   sentence: 앞에 붙일 문장 (예: '로그인 시도가 너무 많아요.') — 조사(이/가)가 낱말마다 달라서 문장째로 받음
export function tooManyRequests(retryAfter, sentence) {
  const wait = retryAfter >= 60 ? Math.ceil(retryAfter / 60) + '분' : retryAfter + '초';
  const message = (sentence || '요청이 너무 많아요.') + ' ' + wait + ' 뒤에 다시 시도해 주세요.';
  return new HttpError(429, 'RATE_LIMITED', message, '', { 'Retry-After': String(retryAfter) });
}
