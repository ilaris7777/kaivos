// Team cash log (multiplayer M4): every purchase from the shared cash, as { by, what, amount, t }. Pure and DOM-free.
//
// The log is runtime only in this step: it lives on the state object under a non-enumerable symbol key, so JSON / structured-clone saves and
// `{ ...state }` copies never see it (single player has no log at all: spend() then only takes the money, exactly as before). A guest's state view
// (shared/party.js playerCtx) reads and writes the same log through the host's state, and actorOf() says who bought. The persistence step (M3)
// writes cashLog(state) into the host's world save.

export const CASH_LOG_MAX = 100;
const LOG = Symbol.for('kaivos.cashLog');
const r2 = (x) => Math.round(x * 100) / 100;
// = shared/party.js actorOf (not imported: party.js pulls in the state module, and the economy / map models that import this file are imported by it)
const actorOf = (state) => (state && state[Symbol.for('kaivos.actor')]) || 'p0';

/** Turn the log on for a state (the multiplayer host does this). `entries` = a saved log to continue. Returns the log array. */
export function enableCashLog(state, entries = []) {
  if (state[LOG]) return state[LOG];
  const log = sanitizeCashLog(entries);
  Object.defineProperty(state, LOG, { value: log, enumerable: false, configurable: true, writable: false });
  return log;
}
/** The log array (oldest first), or null when the state keeps none (single player). */
export const cashLog = (state) => (state && state[LOG]) || null;

/** Record one entry (kept to the last CASH_LOG_MAX). No-op without a log. */
export function logCash(state, what, amount, by = actorOf(state)) {
  const log = cashLog(state);
  if (!log || !(amount > 0)) return null;
  const e = { by: String(by), what: String(what).slice(0, 40), amount: r2(amount), t: Math.round((state.stats && state.stats.playMs) || 0) };
  log.push(e);
  if (log.length > CASH_LOG_MAX) log.splice(0, log.length - CASH_LOG_MAX);
  return e;
}

/** Take `amount` from the shared cash for `what` (an id such as 'upgrade:pickPower', 'tool:drill', 'beacon'), logging who bought it. */
export function spend(state, amount, what) {
  state.money = r2(state.money - amount);
  logCash(state, what, amount);
}

/** A received / saved log: entries with the right types only, at most CASH_LOG_MAX. */
export function sanitizeCashLog(raw) {
  const out = [];
  for (const e of Array.isArray(raw) ? raw.slice(-CASH_LOG_MAX) : []) {
    if (!e || typeof e !== 'object' || typeof e.by !== 'string' || typeof e.what !== 'string' || !Number.isFinite(e.amount) || !(e.amount > 0)) continue;
    const o = { by: e.by.slice(0, 24), what: e.what.slice(0, 40), amount: r2(e.amount), t: Number.isFinite(e.t) ? Math.max(0, Math.round(e.t)) : 0 };
    if (typeof e.n === 'string') { const n = e.n.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 16).trim(); if (n) o.n = n; }   // the buyer's name (the host fills it in: ids are per session, names outlive them in a saved world)
    out.push(o);
  }
  return out;
}
