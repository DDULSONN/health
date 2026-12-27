// Optional server-side counters. No timers, persistence, callbacks or new Google requests.
// A row returned by Google is not by itself proof of a visit or a first purchase.
export function measureClickLookup(readClicks) {
  if (typeof readClicks !== 'function') throw Error('missing-reader');
  const totals = {started:0, pending:0, empty:0, single:0, multiple:0, failed:0, aborted:0,
    under250ms:0, under750ms:0, under1200ms:0, longer:0};
  async function read(input) {
    const signal = input?.signal;
    const start = performance.now();
    let done = false;
    totals.started++;
    totals.pending++;
    const finish = (key) => {
      if (done) return;
      done = true;
      totals.pending--;
      totals[key]++;
      const ms = performance.now() - start;
      totals[ms < 250 ? 'under250ms' : ms < 750 ? 'under750ms' : ms < 1200 ? 'under1200ms' : 'longer']++;
    };
    const abort = () => finish('aborted');
    if (signal?.aborted) {
      abort();
      signal.throwIfAborted();
    }
    signal?.addEventListener('abort', abort, {once:true});
    try {
      const rows = await readClicks(input);
      signal?.throwIfAborted();
      finish(!Array.isArray(rows) ? 'failed' : rows.length === 0 ? 'empty' : rows.length === 1 ? 'single' : 'multiple');
      return rows;
    } catch (error) {
      finish(signal?.aborted ? 'aborted' : 'failed');
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }
  return Object.freeze({readClicks:read, snapshot:() => Object.freeze({...totals})});
}
