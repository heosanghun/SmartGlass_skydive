// In "always listening" mode only speech that starts by calling Claude is an instruction.
const CALL = /^\s*(?:(?:헤이|하이|야|저기)[\s,]*)?(?:클로드|클러드|크로드|글로드|클로두|클로트|클라우드|블러드|플로드|글러드|claude|cloud)(?:야|님|씨)?(?=$|[\s,.!?]|[이그저](?:\s|거|것))[\s,.!?]*/i; // "클로드, 이 도면" is often written "클로드이 도면"; as a particle 이 cannot follow 클로드

/** Returns the instruction, '' when only the name was called, or null when the speech was not for Claude. */
export function afterCall(text) {
  const m = CALL.exec(text);
  return m ? text.slice(m[0].length).trim() : null;
}

/** "음성 볼륨을 조금 낮게": how to change the loudness of the spoken answer, or null when the sentence is about something else. */
export function loudness(text) {
  if (!/볼륨|음량|목소리|(답변|대답|음성|말)\s?소리|^\s*소리/.test(text) || /기계|절삭|가공/.test(text)) return null;
  if (/꺼|끄|없애|음소거/.test(text)) return 'off'; if (/켜/.test(text)) return 'on';
  const down = /낮|줄|작|조용/.test(text), up = /높|올|크게|키워|키우|크[면은]/.test(text);
  return down === up ? null : down ? 'down' : 'up';
}

/** The recogniser ends at a short pause. "회전을" or "360도" is only the first half of a sentence: worth listening on for a moment. */
export const unfinished = (text) => /(?:[가-힣0-9]|\s)(?:을|를|은|는|이|가|에|에서|으로|로|도|과|와|하고|좀|조금|에다|까지|부터|밀리|파이)\s*$/.test(text) && !/(?:줘|주세요|해|요|다|까)\s*$/.test(text);

/** How long to wait for more after a pause, in milliseconds: short after a complete request, long after half a sentence. */
export const patience = (text) => (unfinished(text) ? 4000 : /(?:줘|줘요|주세요|해라|하자|할래|멈춰|[가-힣]까|니다)[\s.!?]*$/.test(text) ? 1200 : 2500);
