// The live connection to the laptop. A browser gives up for good when a relay answers with an error page, and does not notice a
// connection that died while the tablet slept or changed networks. This one always comes back: the server sends a beat every 20 seconds.
export const RETRY_MS = 3000, SILENT_MS = 50_000;
export function live(onState, onLost = () => {}, { Source = globalThis.EventSource, page = globalThis.document } = {}) {
  let source, watch, retry;
  const again = () => { source.close(); clearTimeout(watch); onLost(); clearTimeout(retry); retry = setTimeout(open, RETRY_MS); };
  const alive = () => { clearTimeout(watch); watch = setTimeout(again, SILENT_MS); };
  function open() {
    source = new Source('/events'); alive();
    source.onmessage = (e) => { alive(); onState(JSON.parse(e.data)); };
    source.addEventListener('beat', alive); source.onerror = again;
  }
  page?.addEventListener('visibilitychange', () => { if (page.visibilityState === 'visible') { source.close(); clearTimeout(retry); open(); } }); // back on the screen: do not wait for the silence to be noticed
  open();
}
