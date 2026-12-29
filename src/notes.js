// What an operator wants kept: "노하우 기록해 줘, S45C는 이송을 낮춰", "... 라고 기록해 줘".
const PLEASE = '(?:줘|줘요|주세요|둬|놔)?';
const HEAD = new RegExp(`^(?:(?:이거|이것)\\s*)?(?:(?:노하우|메모|작업\\s?기록)(?:를|을|로|에)?\\s*(?:하나|좀)?\\s*(?:기록|저장|추가|메모|남겨|적어)(?:해|할게|하자)?|메모(?:해|할게))\\s*${PLEASE}(?=$|[\\s,.:])[\\s,.:]*`);
const TAIL = new RegExp(`^(?:(.+?다)고|(.+?)\\s*(?:이?라고))\\s*(?:노하우로|노하우에|메모로)?\\s*(?:기록|메모|저장|적어)(?:해)?\\s*${PLEASE}$|^(.+?)\\s*(?:노하우(?:로|에)\\s*(?:기록|저장|추가)해|메모해)\\s*${PLEASE}$`);
/** The remark to keep, '' when only "노하우 기록" was said and the remark comes next, or null when nothing is to be kept. */
export function noteOf(text) {
  const t = text.trim().replace(/[.!]+$/, ''), head = HEAD.exec(t);
  if (head) { const rest = t.slice(head[0].length).trim(); return /^(?:보여|지워|삭제|찾아|읽어|알려|뭐|몇|있|없)/.test(rest) ? null : rest; }
  const m = TAIL.exec(t); return m ? (m[1] ?? m[2] ?? m[3]).trim() : null;
}
/** Shop words the recogniser writes wrongly, and which are no words of their own. */
const MEND = [[/절삭균(은|이|을|과)?/g, (_m, p) => '절삭유' + ({ 은: '는', 이: '가', 을: '를', 과: '와' }[p] ?? '')], [/절삭류/g, '절삭유'], [/앤드밀/g, '엔드밀'], [/샌터\s?드릴/g, '센터드릴'], [/모때기|모떼기/g, '모따기']];
export const mend = (text) => MEND.reduce((t, [a, b]) => t.replace(a, b), text);
/** Is this a question that recorded remarks may answer? */
export const wantsNotes = (text) => /노하우|메모|기록|주의|조심|요령|어떻게|알려|뭐|무엇|왜|\?/.test(text);
export const notesText = (notes) => `노하우 기록 ${notes.length}개\n\n${notes.map((n) => `[${new Date(n.at).toLocaleString('ko-KR')}] ${n.part ? `${n.part} (${n.rev}번 도면) ` : ''}${n.kind === 'video' ? '영상 속 말 ' : ''}\n${n.text}\n`).join('\n')}`.replace(/\n/g, '\r\n');
