const handlers = new Map();
export const bus = {
  on(type, fn) { if (!handlers.has(type)) handlers.set(type, new Set()); handlers.get(type).add(fn); return () => handlers.get(type).delete(fn); },
  emit(type, payload) { const s = handlers.get(type); if (s) for (const fn of [...s]) { try { fn(payload); } catch (e) { console.error(e); } } },
  clear() { handlers.clear(); },
};
