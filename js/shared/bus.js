const handlers = new Map();
export const bus = {
  on(type, fn) { if (!handlers.has(type)) handlers.set(type, new Set()); handlers.get(type).add(fn); return () => handlers.get(type).delete(fn); },
  emit(type, payload) { const s = handlers.get(type); if (s) for (const fn of [...s]) { try { fn(payload); } catch (e) { console.error(e); } } },
  clear() { handlers.clear(); },
  // multiplayer (model/players.js): the id of the player whose action is being simulated (null outside a multi-player step) and of the local player
  actor: null, local: null,
};
/** Was the event being handled caused by another player than the local one? (UI feedback such as toasts and pickup popups is for the local player only.) */
export const remoteActor = () => bus.actor != null && bus.actor !== bus.local;
