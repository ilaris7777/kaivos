// Module worker: generate({seed,w,h,boosts}) off the main thread, transferring the typed arrays back. kind 'abandoned' = the abandoned-mine level (genAbandoned.js), 'event' = an event level (genEvent.js), 'hoard' = a mineral cache (genHoard.js).
import { generate } from './gen.js';
import { generateAbandoned } from './genAbandoned.js';
import { generateEvent } from './genEvent.js';
import { generateHoard } from './genHoard.js';

self.onmessage = (e) => {
  if (e.data && e.data.warm) { self.postMessage({ warm: true }); return; }   // warm-up from the start menu: the modules are loaded, nothing to generate
  const t0 = Date.now();
  const k = e.data && e.data.kind, f = k === 'abandoned' ? generateAbandoned(e.data) : k === 'event' ? generateEvent(e.data) : k === 'hoard' ? generateHoard(e.data) : generate(e.data);
  f.ms = Date.now() - t0;
  self.postMessage(f, [f.mat.buffer, f.den.buffer, f.build.buffer, f.prot.buffer, f.surface.buffer].concat(f.deco ? [f.deco.buffer] : []));
};
