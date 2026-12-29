// Requests that only move the picture and can mean one thing: carried out at once, without asking the model (that takes four seconds or more).
// The whole sentence has to fit. Anything longer, unclear, or about the part itself goes to the model.
const PLEASE = '(?:줘|줘요|주세요|줄래|줄래요|주라|봐)?', SEE = `(?:에서|으로|로|을|를|도|모습|모습을|쪽|쪽에서|쪽을)*(?:본모습|보여${PLEASE}|봐${PLEASE}|보자)`, DO = `(?:해${PLEASE}|하자)?`;
const SOUND = '(?:가상)?(?:가공|기계|절삭|시뮬레이션|시뮬레이터|엠씨티|mct)(?:시뮬레이션|시뮬레이터|기계)?(?:의)?소리(?:를|도)?(?:조금|좀|더)*';
const RULES = [
  ['top', `(?:위|윗면|평면도?)${SEE}`, '위에서 본 모습입니다.'], ['bottom', `(?:아래|밑|밑면|아랫면)${SEE}`, '아래에서 본 모습입니다.'],
  ['front', `(?:앞|앞면|정면도?)${SEE}`, '앞에서 본 모습입니다.'], ['back', `(?:뒤|뒷면)${SEE}`, '뒤에서 본 모습입니다.'],
  ['left', `(?:왼|왼쪽|좌측)(?:옆|면)?${SEE}`, '왼쪽에서 본 모습입니다.'], ['right', `(?:오른|오른쪽|우측)(?:옆|면)?${SEE}`, '오른쪽에서 본 모습입니다.'],
  ['drawing', `(?:3|삼)면도${SEE}`, '3면도입니다.'], ['model', `(?:3d|3디|쓰리디|삼디|입체|부품)(?:화면)?${SEE}`, '3D 화면입니다.'],
  ['spin', `(?:3d|3디|쓰리디|부품|그림|화면)?(?:를|을)?(?:모두|다|계속|천천히|빙글빙글)*(?:360도)?(?:로)?(?:돌려|회전해|회전시켜)${PLEASE}`, '부품을 돌립니다.'],
  ['stop', `(?!일시)(?:[가-힣0-9]{0,3})?(?:을|를)?(?:이제)?(?:그만|멈춰|정지|스톱|스탑)(?:돌려|해)?${PLEASE}`, '화면을 멈췄습니다. 실제 기계는 비상정지 버튼으로 멈추세요.'], ['pause', `일시정지${DO}`, '멈췄습니다.'],
  ['resume', `(?:이어서|계속)(?:해|가공해|진행해)${PLEASE}|이어서`, '이어서 가공합니다.'], ['restart', `(?:가공|시뮬레이션)?(?:을|를)?처음부터(?:다시)?(?:${DO}|시작해?${PLEASE}|보여${PLEASE}|가공해${PLEASE})`, '처음부터 다시 가공합니다.'],
  ['faster', `(?:조금|좀|더)*(?:빠르게|빨리)(?:${DO}|가공해${PLEASE})`, '더 빠르게 보여 드립니다.'], ['slower', `(?:조금|좀|더)*(?:느리게|천천히)(?:${DO}|가공해${PLEASE})`, '더 천천히 보여 드립니다.'],
  ['finish', `(?:완성까지|끝까지)(?:${DO}|가${PLEASE}|보여${PLEASE}|넘겨${PLEASE})|완성(?:된|한)?(?:부품|모습)(?:을|를|으로)?보여${PLEASE}`, '완성된 모습입니다.'],
  ['zoom_in', `(?:화면|그림)?(?:을|를)?(?:조금|좀|더)*(?:확대${DO}|(?:크게|가까이|가까이서)보여${PLEASE})`, '확대했습니다.'], ['zoom_out', `(?:화면|그림)?(?:을|를)?(?:조금|좀|더)*(?:축소${DO}|(?:작게|멀리|멀리서)보여${PLEASE})`, '축소했습니다.'],
  ['iso', `화면(?:에)?맞춤|화면(?:에)?맞춰${PLEASE}|기본화면${SEE}`, '화면에 맞췄습니다.'],
  ['simulate', `(?:가상)?(?:가공|시뮬레이션|시뮬레이터|가공시뮬레이션|가공시뮬레이터|시뮬레이션가공)(?:화면)?${SEE}|(?:가상)?(?:가공)?시뮬레이(?:션|터)(?:을|를)?(?:시작${DO})?`, ''], ['gcode', `(?:g|지)코드(?:를|로|도)*(?:변환${DO}|바꿔${PLEASE}|보여${PLEASE})`, ''],
  ['learn', `자기개선(?:화면|페이지)?(?:${SEE}|열어${PLEASE})?`, '자기개선 화면입니다.'], ['notes', `노하우(?:기록|목록|화면)?(?:${SEE}|열어${PLEASE})`, '노하우 화면입니다.'],
  ['turn_over', `(?:(?:2|이)차|뒤집기)가공(?:화면)?(?:${SEE}|시작${DO})?|(?:부품)?(?:을|를)?뒤집어서?(?:다시|더|한번더|이어서|바닥도|바닥을)*(?:깎아|가공해)${PLEASE}`, ''],
  ['sound_up', `${SOUND}(?:키워|크게${DO}|올려|높여)${PLEASE}`, '기계 소리를 키웠습니다.'], ['sound_down', `${SOUND}(?:줄여|작게${DO}|낮춰|조용히${DO})${PLEASE}`, '기계 소리를 줄였습니다.'],
  ['sound_off', `${SOUND}(?:꺼|없애)${PLEASE}`, '기계 소리를 껐습니다.'], ['sound_on', `${SOUND}(?:켜|들려)${PLEASE}`, '기계 소리를 켰습니다.'],
].map(([view, rule, reply]) => ({ view, rule: new RegExp(`^(?:자|음|어|네|그럼|이제|다시|한번)*(?:${rule})$`, 'i'), reply }));

/** { view, reply } or null. reply is empty when the answer needs numbers from the program. */
export function quick(text) {
  const t = text.replace(/[\s.,!?~"']/g, ''), hit = RULES.find((r) => r.rule.test(t));
  return hit ? { view: hit.view, reply: hit.reply } : null;
}
