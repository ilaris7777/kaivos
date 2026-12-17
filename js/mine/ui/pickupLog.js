// Pickup indicator model (no DOM): aggregates gains per material over a short window and builds the Finnish label.
import { t } from '../../shared/i18n.js';

export const PICKUP_TTL_MS = 1600;

/** Amount text: one decimal, two for tiny amounts (so +0,04 never shows as "+0"). */
export function fmtPickupAmount(n) {
  if (n >= 10) return String(Math.round(n));
  if (n >= 0.095) return (Math.round(n * 10) / 10).toString().replace('.', ',');
  if (n >= 0.005) return (Math.round(n * 100) / 100).toString().replace('.', ',');
  return n > 0 ? '<0,01' : '0';
}

/** Label for an aggregated entry { n: gained, lost: did not fit }. */
export function pickupText(e, name) {
  if (e.n > 0 && e.store) return t('ui.pickupStore', { n: fmtPickupAmount(e.n), name });   // straight to storage (mineral cache)
  if (e.n > 0) return e.lost > 1e-9 ? t('ui.pickupPart', { n: fmtPickupAmount(e.n), name }) : t('ui.pickup', { n: fmtPickupAmount(e.n), name });
  return t('ui.pickupFull', { name });
}

/** One entry per material; each add (gain `n` and/or `lost` that did not fit) refreshes the entry's lifetime. */
export function createPickupLog(ttl = PICKUP_TTL_MS) {
  const map = new Map();
  return {
    add(id, n, lost, now) {
      let e = map.get(id);
      if (!e || e.until <= now) { e = { id, n: 0, lost: 0, until: 0 }; map.set(id, e); }
      e.n += n || 0; e.lost += lost || 0; e.until = now + ttl;
      return e;
    },
    prune(now) { for (const [k, e] of map) if (e.until <= now) map.delete(k); },
    delete(id) { return map.delete(id); },
    get(id) { return map.get(id); },
    get size() { return map.size; },
  };
}
