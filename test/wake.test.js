import test from 'node:test';
import assert from 'node:assert/strict';
import { afterCall } from '../public/wake.js';

test('only speech addressed to Claude is an instruction', () => {
  assert.equal(afterCall('클로드 구멍을 8파이로 바꿔줘'), '구멍을 8파이로 바꿔줘');
  assert.equal(afterCall('클로드야, 돌려줘'), '돌려줘');
  assert.equal(afterCall('헤이 클라우드 위에서 보여줘'), '위에서 보여줘');
  assert.equal(afterCall('클로드'), '');
  for (const s of ['구멍을 바꿔줘', '어제 클로드 써 봤어?', '클로드는 좋더라', '클라우드에 올려', '']) assert.equal(afterCall(s), null, s);
});
