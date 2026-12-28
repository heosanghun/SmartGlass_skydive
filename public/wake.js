// In "always listening" mode only speech that starts by calling Claude is an instruction.
const CALL = /^\s*(?:(?:헤이|하이|야|저기)[\s,]*)?(?:클로드|클러드|크로드|글로드|클로두|클로트|클라우드|claude|cloud)(?:야|님|씨)?(?=$|[\s,.!?])[\s,.!?]*/i;

/** Returns the instruction, '' when only the name was called, or null when the speech was not for Claude. */
export function afterCall(text) {
  const m = CALL.exec(text);
  return m ? text.slice(m[0].length).trim() : null;
}
