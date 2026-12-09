// Module worker: generate({seed,w,h,boosts}) off the main thread, transferring the typed arrays back. kind 'abandoned' = the abandoned-mine level (genAbandoned.js).
import { generate } from './gen.js';
import { generateAbandoned } from './genAbandoned.js';

self.onmessage = (e) => {
  if (e.data && e.data.warm) { self.postMessage({ warm: true }); return; }   // warm-up from the start menu: the modules are loaded, nothing to generate
  const t0 = Date.now();
  const f = e.data && e.data.kind === 'abandoned' ? generateAbandoned(e.data) : generate(e.data);
  f.ms = Date.now() - t0;
  self.postMessage(f, [f.mat.buffer, f.den.buffer, f.build.buffer, f.prot.buffer, f.surface.buffer].concat(f.deco ? [f.deco.buffer] : []));
};
