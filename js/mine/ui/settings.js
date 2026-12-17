// Pause / settings overlay. ctx: { state, input, onClose, onChange(key), onSave() }
import { h } from '../../shared/dom.js';
import { t } from '../../shared/i18n.js';
import { RESOLUTIONS, ZOOMS } from '../art/render.js';
import { audioSettings } from '../../shared/audio/settings.js';
import { bus } from '../../shared/bus.js';
import { REBINDABLE, resolveBindings, rebind, codeLabel, DEFAULT_BINDINGS } from '../../shared/input/bindings.js';

export const FPS_CAPS = [0, 30, 60, 120, 144];

export function openSettings(root, ctx) {
  const { state, input } = ctx;
  const s = state.settings;
  const body = h('div', { class: 'overlay-body' });
  const close = () => { input.cancelCapture(); panel.remove(); ctx.onClose && ctx.onClose(); };
  const panel = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': t(ctx.titleKey || 'ui.pause.title') },
    h('div', { class: 'panel overlay-panel' },
      h('div', { class: 'overlay-head' }, h('h2', { text: t(ctx.titleKey || 'ui.pause.title') }), h('button', { class: 'btn pink', type: 'button', text: t(ctx.deviceOnly ? 'menu.back' : 'ui.pause.resume'), onclick: close })),
      body));
  let capturing = null, mainMenuFailed = false;
  const fine = typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches;   // desktop: resolution choice
  const toggle = (label, key) => h('button', { class: 'btn toggle' + (s[key] ? ' on' : ''), type: 'button', role: 'switch', 'aria-checked': String(!!s[key]),
    text: label + ': ' + t(s[key] ? 'ui.on' : 'ui.off'), onclick: () => { s[key] = !s[key]; ctx.onChange && ctx.onChange(key); render(); } });
  const A = audioSettings;
  const aToggle = (label, key) => { const on = A.get()[key]; return h('button', { class: 'btn toggle' + (on ? ' on' : ''), type: 'button', role: 'switch', 'aria-checked': String(on), 'data-act': 'audio-' + key,
    text: label + ': ' + t(on ? 'ui.on' : 'ui.off'), onclick: () => { A.set(key, !on); render(); } }); };
  function audioBlock() {
    const a = A.get(), val = h('span', { text: Math.round(a.vol * 100) + ' %' });
    const slider = h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(a.vol * 100)), class: 'vol', 'data-act': 'audio-vol', 'aria-label': t('ui.set.volume'),
      oninput: (e) => { A.set('vol', Number(e.target.value) / 100); val.textContent = Math.round(Number(e.target.value)) + ' %'; },
      onchange: () => bus.emit('sfx', { id: 'blip', f: 660 }) });
    return [h('h3', { text: t('ui.set.sound') }),
      h('div', { class: 'stack' }, aToggle(t('ui.set.sound'), 'on'), aToggle(t('ui.set.drillSound'), 'drill')),
      h('label', { class: 'vol-row' }, h('span', { text: t('ui.set.volume') + ': ' }), val, slider),
      h('p', { class: 'note', text: t('ui.set.soundNote') })];
  }
  function render() {
    const b = resolveBindings(s.bindings);
    body.replaceChildren(
      ...(ctx.onLeave || ctx.onMainMenu ? [h('div', { class: 'stack' },
        ctx.onMainMenu ? h('button', { class: 'btn', type: 'button', 'data-act': 'mainmenu', text: t('ui.pause.mainMenu'), onclick: (e) => { const btn = e.currentTarget; btn.disabled = true; mainMenuFailed = false; Promise.resolve(ctx.onMainMenu()).then((ok) => { if (ok === false) { mainMenuFailed = true; render(); } }, () => { mainMenuFailed = true; render(); }); } }) : null,
        ctx.onMainMenu ? h('p', { class: 'note', text: t('ui.pause.mainMenuNote') }) : null,
        ctx.onMainMenu && mainMenuFailed ? h('p', { class: 'mn-warn', role: 'alert', 'data-act': 'mainmenu-fail', text: t('ui.pause.mainMenuFail') }) : null,
        ctx.onLeave ? h('button', { class: 'btn', type: 'button', text: t(ctx.leaveKey || 'ui.pause.leaveLevel'), onclick: () => ctx.onLeave() }) : null)] : []),
      h('h3', { text: t('ui.set.zoom') }),
      h('div', { class: 'seg wrap' }, ZOOMS.map((n) => h('button', { class: 'btn' + ((s.zoom || 100) === n ? ' on' : ''), type: 'button', 'aria-pressed': String((s.zoom || 100) === n),
        text: n + ' %', onclick: () => { s.zoom = n; ctx.onChange && ctx.onChange('zoom'); render(); } }))),
      ...(fine ? [
        h('h3', { text: t('ui.set.res') }),
        h('div', { class: 'seg wrap' }, Object.keys(RESOLUTIONS).map((r) => h('button', { class: 'btn' + ((s.resolution || 'auto') === r ? ' on' : ''), type: 'button',
          'aria-pressed': String((s.resolution || 'auto') === r), text: t('ui.set.res.' + r),
          onclick: () => { s.resolution = r; ctx.onChange && ctx.onChange('resolution'); render(); } }))),
        h('p', { class: 'note', text: t('ui.set.resNote') }),
      ] : []),
      h('h3', { text: t('ui.set.fps') }),
      h('div', { class: 'seg wrap' }, FPS_CAPS.map((n) => h('button', { class: 'btn' + ((s.fpsCap || 0) === n ? ' on' : ''), type: 'button',
        'aria-pressed': String((s.fpsCap || 0) === n), text: n ? t('ui.set.fps.n', { n }) : t('ui.set.fps.0'),
        onclick: () => { s.fpsCap = n; render(); } }))),
      h('p', { class: 'note', text: t('ui.set.fpsNote') }),
      h('div', { class: 'stack' }, toggle(t('ui.set.reduced'), 'reducedMotion'), ...(ctx.deviceOnly ? [] : [toggle(t('ui.set.smartAim'), 'smartAim'), toggle(t('ui.set.mineralAim'), 'mineralAim')])),
      ...(ctx.deviceOnly ? [] : [h('p', { class: 'note', text: t('ui.set.mineralAimHelp') })]),
      ...audioBlock(),
      h('h3', { text: t('ui.set.keys') }),
      h('ul', { class: 'keys' }, REBINDABLE.map((a) => h('li', {},
        h('span', { text: t('ui.key.' + a) }),
        h('button', { class: 'btn key' + (capturing === a ? ' on' : ''), type: 'button',
          text: capturing === a ? t('ui.set.pressKey') : b[a].map(codeLabel).join(' / '),
          onclick: () => {
            capturing = a; render();
            input.captureNextKey((code) => {
              capturing = null;
              if (code !== 'Escape') { s.bindings = rebind(s.bindings, a, code); input.setBindings(s.bindings); }
              render();
            });
          } })))),
      h('div', { class: 'stack' },
        h('button', { class: 'btn', type: 'button', text: t('ui.set.resetKeys'), onclick: () => { s.bindings = null; input.setBindings(null); render(); } }),
        h('button', { class: 'btn pink', type: 'button', text: t('ui.pause.save'), onclick: async (e) => { e.currentTarget.disabled = true; try { await (ctx.onSave && ctx.onSave()); } finally { render(); } } })));
  }
  render();
  root.append(panel);
  panel.querySelector('button').focus({ preventScroll: true });
  return { close, refresh: render, get capturing() { return capturing; } };
}
