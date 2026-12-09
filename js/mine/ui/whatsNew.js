// The "what's new" card shown the first time the player makes a new mine in generator v6 (phase 4.5 chunk 4). ctx: { onClose }
import { h } from '../../shared/dom.js';
import { t } from '../../shared/i18n.js';

export function openWhatsNew(root, ctx = {}) {
  const close = () => { panel.remove(); ctx.onClose && ctx.onClose(); };
  const ok = h('button', { class: 'btn pink', type: 'button', text: t('ui.whatsnew.ok'), onclick: close });
  const panel = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('ui.whatsnew.title') },
    h('div', { class: 'panel overlay-panel' },
      h('div', { class: 'overlay-head' }, h('h2', { text: t('ui.whatsnew.title') })),
      h('div', { class: 'overlay-body' }, h('ul', {}, [1, 2, 3, 4, 5, 6, 7].map((i) => h('li', { text: t('ui.whatsnew.' + i), style: 'margin:6px 0;line-height:1.4' }))), ok)));
  root.replaceChildren(panel);
  ok.focus();
  return { close: () => panel.remove() };
}
