import test from 'node:test';
import assert from 'node:assert/strict';
import { afterCall, loudness, patience, unfinished } from '../public/wake.js';

test('only speech addressed to Claude is an instruction', () => {
  assert.equal(afterCall('클로드 구멍을 8파이로 바꿔줘'), '구멍을 8파이로 바꿔줘');
  assert.equal(afterCall('클로드야, 돌려줘'), '돌려줘');
  assert.equal(afterCall('헤이 클라우드 위에서 보여줘'), '위에서 보여줘');
  assert.equal(afterCall('클로드'), '');
  assert.equal(afterCall('클로드이 도면 만들어 줘'), '이 도면 만들어 줘'); assert.equal(afterCall('클로드이거 돌려 줘'), '이거 돌려 줘'); assert.equal(afterCall('클로드 이 사진 설명해 줘'), '이 사진 설명해 줘');
  for (const s of ['구멍을 바꿔줘', '어제 클로드 써 봤어?', '클로드는 좋더라', '클로드가 이 도면을 봤어', '클로드이다', '클라우드에 올려', '']) assert.equal(afterCall(s), null, s);
});

test('the answer can be made quieter or louder by voice, without touching other requests', () => {
  assert.equal(loudness('음성 볼륨을 조금 낮게'), 'down'); assert.equal(loudness('소리 좀 줄여 줘'), 'down'); assert.equal(loudness('볼륨 올려'), 'up'); assert.equal(loudness('답변 소리 꺼 줘'), 'off');
  for (const s of ['구멍을 크게 해 줘', '기계 소리 줄여 줘', '깊이를 낮게', '볼륨']) assert.equal(loudness(s), null, s);
});
test('a sentence cut at a pause is recognised as unfinished', () => {
  for (const s of ['회전을', '클로드 360도', '음성 볼륨을 조금', '두께를 10으로']) assert.ok(unfinished(s), s);
  for (const s of ['돌려줘', '위에서 보여 줘', '클로드', '멈춰', '구멍을 바꿔 주세요']) assert.ok(!unfinished(s), s);
});
test('a pressed button waits longer after half a sentence than after a complete request', () => {
  assert.ok(patience('구멍을 바꿔 줘') < patience('부품 외곽') && patience('부품 외곽') < patience('부품 외곽을'));
});
