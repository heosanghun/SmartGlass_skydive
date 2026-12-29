import test from 'node:test';
import assert from 'node:assert/strict';
import { quick } from '../src/quick.js';
import { VIEWS } from '../src/spec.js';

test('a plain request about the picture is understood at once', () => {
  for (const [text, view] of Object.entries({ '위에서 보여 줘': 'top', '앞에서 봐': 'front', '왼쪽에서 보여주세요': 'left', '오른쪽 보여 줘': 'right', '아래에서 보여 줘': 'bottom', '삼면도 보여 줘': 'drawing', '3면도로 보여줘': 'drawing', '부품 보여 줘': 'model', '3D를 돌려줘': 'spin', '돌려 줘.': 'spin', '360도 돌려줘': 'spin',
    '멈춰': 'stop', '그만': 'stop', '회전 멈춰 줘': 'stop', '분위기 멈춰': 'stop', '기계 멈춰': 'stop', '자기 개선': 'learn', '노하우 보여 줘': 'notes', '일시 정지': 'pause', '이어서': 'resume', '계속해 줘': 'resume', '처음부터': 'restart', '처음부터 다시 보여 줘': 'restart', '더 빠르게': 'faster', '좀 더 천천히 해 줘': 'slower', '완성까지': 'finish', '완성된 모습을 보여 줘': 'finish', '확대해 줘': 'zoom_in', '좀 더 크게 보여 줘': 'zoom_in', '축소해 줘': 'zoom_out', '화면 맞춤': 'iso',
    '시뮬레이션 보여줘': 'simulate', '가공 시뮬레이션 보여 줘': 'simulate', '가공 시뮬레이터': 'simulate', '시뮬레이션 시작해 줘': 'simulate', 'G코드로 변환해줘': 'gcode', '지코드 보여 줘': 'gcode', '가공 시뮬레이션 소리 키워 줘': 'sound_up', '기계 소리 좀 줄여 줘': 'sound_down', '기계 소리 꺼 줘': 'sound_off', '1차 가공 보여 줘': 'simulate', '2차 가공 보여 줘': 'turn_over', '3차 가공 보여 줘': 'setup_3', '옆면 가공 보여 줘': 'setup_3', '옆 구멍 깎아 줘': 'setup_3', '6차 가공': 'setup_6', '뒤집어서 깎아 줘': 'turn_over', '뒤집기 가공': 'turn_over', '가공 소리를 켜 줘': 'sound_on' })) {
    assert.equal(quick(text)?.view, view, text); assert.ok(VIEWS.includes(view), view);
  }
});
test('anything about the part, the real machine, or not clear goes to the model', () => {
  for (const s of ['구멍을 크게 해 줘', '더 크게 해 줘', '부품을 크게', '가공해 줘', '가공 시작해 줘', '실제 기계로 가공 보여 줘', '위에 구멍 뚫어 줘', '위에서 5mm 깎아 줘', '왼쪽 구멍을 없애 줘', '회전을', '360도', '계속', '이 도면 보여 줘', '사진 보여 줘', '소리 키워 줘', '승인해 줘', '모서리 둥글게 돌려 깎아 줘', 'mct로', '위에서 보여 주고 구멍을 8파이로 바꿔 줘', '']) assert.equal(quick(s), null, s);
});
