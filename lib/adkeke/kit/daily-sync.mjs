// Merchant-side Node service. One instance per approved link in an existing
// long-lived worker. Importing this file does not start a timer or an upload.
import { sendReceipt } from './acquisition.mjs';
const date = (ms) => new Date(ms + 32400000).toISOString().slice(0, 10);
const day = 86400000;
const minute = 60000;

export function createDailySync({
  host,
  accountId,
  loadReceipt,
  token,
  authorized = false,
  platform = 'google',
  level = platform === 'google' ? 'campaign' : 'ad',
  confirmations = false,
  until,
  canSync,
  claimDay,
  onState,
  now = Date.now,
  hourKst = 10,
}) {
  if (
    typeof loadReceipt !== 'function' ||
    typeof now !== 'function' ||
    typeof host !== 'string' ||
    !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(host) ||
    !['google', 'meta'].includes(platform) ||
    !['campaign', 'ad'].includes(level) ||
    (platform === 'meta' && level === 'campaign') ||
    typeof accountId !== 'string' ||
    !/^[1-9]\d{0,24}$/.test(accountId) ||
    (platform === 'google' && accountId.length !== 10) ||
    typeof confirmations !== 'boolean' ||
    (canSync !== undefined && typeof canSync !== 'function') ||
    (claimDay !== undefined && typeof claimDay !== 'function') ||
    (authorized === true && confirmations && (!canSync || !claimDay || !until)) ||
    !Number.isInteger(hourKst) ||
    hourKst < 0 ||
    hourKst > 23 ||
    (authorized === true && (typeof token !== 'string' || !/^ak_acq_[\w-]{43}$/.test(token)))
  )
    throw Error('invalid-config');
  const ceiling = now() + 90 * day;
  const expires = until ?? ceiling;
  if (!Number.isSafeInteger(expires) || expires <= 0 || expires > ceiling) throw Error('invalid-expiry');
  const version = (level === 'campaign' ? 2 : 1) + (confirmations ? 2 : 0);
  let controller,
    timer,
    running = false,
    flight,
    last = null,
    attempt = 0,
    sequence = 0;
  let reserved,
    paused = false,
    closed = false;
  const emit = (asOf, state, retryAt = null) => {
    last = Object.freeze({ asOf, state, attempt, retryAt });
    // No provider reply, token, ledger, stack trace or customer data in reports.
    try {
      Promise.resolve(onState?.(last)).catch(() => {});
    } catch {}
    return last;
  };
  async function execute(reconcile) {
    const at = now(),
      asOf = date(at);
    if (closed) return last;
    if (paused) return emit(asOf, 'stopped');
    const halt = (state) => {
      closed = true;
      running = false;
      clearTimeout(timer);
      return emit(asOf, state);
    };
    if (at >= expires) return halt('expired');
    const start = Date.parse(asOf + 'T00:00:00+09:00') + hourKst * 60 * minute;
    if (at < start) return { asOf, state: 'waiting', retryAt: start };
    if (last?.asOf !== asOf) attempt = 0;
    else if (!reconcile && (!last.retryAt || at < last.retryAt)) return last;
    if (reconcile) attempt = 0;
    attempt++;
    const retry = () => {
      const next = now() + (attempt === 1 ? 5 : 15) * minute;
      return !paused && attempt < 3 && next < expires && date(next) === asOf ? next : null;
    };
    controller = new AbortController();
    let receipt;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(Math.min(60000, expires - at))]);
    const permitted = async () => {
      const granted = !canSync || (await canSync({ asOf, signal })) === true;
      return granted && !signal.aborted && !paused && now() < expires && asOf === date(now());
    };
    const interrupted = () =>
      now() >= expires
        ? halt('expired')
        : signal.aborted || paused
          ? emit(asOf, 'ledger-unavailable', retry())
          : halt('revoked');
    try {
      const bounded = (fn) =>
        Promise.race([
          Promise.resolve().then(() => {
            signal.throwIfAborted();
            return fn();
          }),
          new Promise((_, reject) => signal.addEventListener('abort', reject, { once: true })),
        ]);
      if (authorized === true) {
        if (canSync && !(await bounded(permitted))) return interrupted();
        // The merchant atomically claims each site, network, account and KST
        // day once. A retry reuses this process's successful claim only.
        if (claimDay && reserved !== asOf) {
          if ((await bounded(() => claimDay({ asOf, host, platform, accountId, signal }))) !== true)
            return emit(asOf, 'other-runner');
          reserved = asOf;
          if (!(await bounded(permitted))) return interrupted();
        }
      }
      receipt = await bounded(() => loadReceipt({ asOf, signal }));
      if (authorized === true && !(await bounded(permitted))) return interrupted();
    } catch {
      return now() >= expires ? halt('expired') : emit(asOf, 'ledger-unavailable', retry());
    }
    if (
      signal.aborted ||
      date(now()) !== asOf ||
      receipt?.version !== version ||
      receipt.platform !== platform ||
      receipt.accountId !== accountId ||
      receipt.host !== host ||
      receipt.start !== date(at - 14 * day) ||
      receipt.end !== date(at - 8 * day) ||
      receipt.through !== date(at - day)
    )
      return halt('scope-changed');
    if (authorized !== true) return emit(asOf, 'preview');
    if (now() >= expires) return halt('expired');
    try {
      await sendReceipt(receipt, token, signal);
      if (now() >= expires || signal.aborted) return emit(asOf, 'unconfirmed');
      return emit(asOf, receipt.unmatched || receipt.unassigned ? 'held-unmatched' : 'received');
    } catch (error) {
      if (error?.message === 'transmission-unconfirmed') return emit(asOf, 'unconfirmed', retry());
      return error?.message === 'check-receipt-conflict' ? emit(asOf, 'conflict') : halt('rejected');
    }
  }
  function tick({ reconcile = false } = {}) {
    if (!flight)
      flight = execute(reconcile === true).finally(() => {
        flight = null;
      });
    return flight;
  }
  async function loop(version) {
    const result = await tick();
    if (!running || version !== sequence) return;
    const due = result.retryAt ?? Date.parse(result.asOf + 'T00:00:00+09:00') + day + hourKst * 60 * minute;
    timer = setTimeout(
      () => loop(version),
      Math.min(60 * minute, Math.max(1000, Math.min(due, expires) - now())),
    );
    timer.unref?.();
  }
  function start() {
    if (authorized !== true || closed || now() >= expires) throw Error('authorization-required');
    if (running) return;
    paused = false;
    running = true;
    void loop(++sequence);
  }
  function stop() {
    running = false;
    paused = true;
    clearTimeout(timer);
    controller?.abort();
  }
  return Object.freeze({ start, stop, tick, status: () => last });
}
