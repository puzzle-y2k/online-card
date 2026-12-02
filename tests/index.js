// ===== `node --test tests/` 로 실행할 때의 입구 =====
// Node 22부터는 `node --test 폴더/`가 폴더 안을 뒤지지 않고 그 경로를 파일처럼 실행한다.
// 그래서 폴더를 넘기면 이 index.js가 실행되고, 여기서 *.test.js 파일을 모두 불러온다.
// (`node --test` 처럼 경로 없이 실행하면 Node가 *.test.js를 직접 찾아 파일마다 따로 실행한다)
import { readdirSync } from 'node:fs';

const folder = new URL('.', import.meta.url);
const names = readdirSync(folder).filter(function (name) {
  return name.endsWith('.test.js');
}).sort();

for (const name of names) {
  await import(new URL(name, folder));   // 각 파일의 describe/test가 여기서 등록됨
}
