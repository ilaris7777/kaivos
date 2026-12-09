// DOM keyboard source -> input core.
export function attachKeyboard(win, core) {
  const typing = (e) => { const t = e.target; return t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName); };
  const down = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (typing(e) && !core.isCapturing()) return;
    const used = core.keyDown(e.code, e.repeat);
    if (used || core.getMode() === 'play' && e.code === 'Tab') e.preventDefault();
  };
  const up = (e) => core.keyUp(e.code);
  const blur = () => core.releaseAll();
  win.addEventListener('keydown', down);
  win.addEventListener('keyup', up);
  win.addEventListener('blur', blur);
  return () => { win.removeEventListener('keydown', down); win.removeEventListener('keyup', up); win.removeEventListener('blur', blur); };
}
