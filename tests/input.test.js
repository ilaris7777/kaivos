import test from 'node:test';
import assert from 'node:assert/strict';
import { createInputCore } from '../js/shared/input/actions.js';
import { DEFAULT_BINDINGS, resolveBindings, buildKeyMap, rebind } from '../js/shared/input/bindings.js';
import { stickVector, leftStick, rightStick, AIM_DISTANCE } from '../js/shared/input/touch.js';

test('bindings map keys to actions', () => {
  const km = buildKeyMap(resolveBindings(null));
  assert.equal(km.get('KeyA'), 'left'); assert.equal(km.get('KeyD'), 'right'); assert.equal(km.get('KeyW'), 'up'); assert.equal(km.get('ArrowUp'), 'up');
  assert.equal(km.get('Space'), 'jump'); assert.equal(km.get('KeyS'), 'crouch'); assert.equal(km.get('Digit4'), 'hotbar4'); assert.equal(km.get('Digit0'), 'hotbar10');
  assert.equal(km.get('Tab'), 'inventory'); assert.equal(km.get('KeyI'), 'inventory'); assert.equal(km.get('KeyC'), 'craft');
  assert.equal(km.get('KeyE'), 'interact'); assert.equal(km.get('Escape'), 'pause');
  const custom = rebind(null, 'interact', 'KeyF');
  const km2 = buildKeyMap(resolveBindings(custom));
  assert.equal(km2.get('KeyF'), 'interact'); assert.equal(km2.get('KeyE'), undefined);
  assert.deepEqual(resolveBindings({ left: ['KeyJ'] }).right, DEFAULT_BINDINGS.right);
});

test('held movement and keyboard frame values', () => {
  const c = createInputCore({ bindings: null });
  c.keyDown('KeyD'); assert.equal(c.frame().moveX, 1);
  c.keyDown('KeyA'); assert.equal(c.frame().moveX, 0);
  c.keyUp('KeyD'); assert.equal(c.frame().moveX, -1);
  c.keyDown('KeyS'); let f = c.frame(); assert.equal(f.crouch, true); assert.equal(f.moveY, 1);
  c.keyUp('KeyS'); assert.equal(c.frame().crouch, false);
});

test('edge actions fire exactly one frame', () => {
  const c = createInputCore({});
  for (const [code, name] of [['KeyW', 'jump'], ['Tab', 'inventory'], ['KeyC', 'craft'], ['KeyE', 'interact'], ['Escape', 'pause']]) {
    c.keyDown(code);
    assert.equal(c.frame()[name], true, name);
    assert.equal(c.frame()[name], false, name + ' second frame');   // still held, no re-fire
    c.keyDown(code, true);                                           // OS auto-repeat
    assert.equal(c.frame()[name], false);
    c.keyUp(code);
  }
  c.keyDown('Digit3'); assert.equal(c.frame().hotbar, 2); assert.equal(c.frame().hotbar, null);
  c.keyUp('Digit3');
  c.keyDown('KeyW'); c.keyUp('KeyW'); c.keyDown('KeyW'); // press twice before a frame: one edge
  assert.equal(c.frame().jump, true); assert.equal(c.frame().jump, false);
});

test('ui mode blocks movement but keeps menu edges', () => {
  const c = createInputCore({});
  c.keyDown('KeyD'); c.setMode('ui');
  c.keyDown('Escape'); c.keyDown('KeyE'); c.keyDown('KeyW');
  const f = c.frame();
  assert.equal(f.moveX, 0); assert.equal(f.pause, true); assert.equal(f.interact, false); assert.equal(f.jump, false);
});

test('mouse use/aim and touch sticks', () => {
  const c = createInputCore({});
  c.mouseAim({ x: 10, y: 20 }); c.mouseUse(true);
  let f = c.frame(); assert.deepEqual(f.aim, { x: 10, y: 20 }); assert.equal(f.use, true);
  c.mouseUse(false); assert.equal(c.frame().use, false);
  const v = stickVector(100, 100, 100, 100 - 56);          // full up
  assert.ok(Math.abs(v.y + 1) < 1e-9);
  let l = leftStick(v, false); assert.equal(l.jumpEdge, true); assert.equal(leftStick(v, true).jumpEdge, false);
  assert.equal(leftStick(stickVector(0, 0, 0, 40), false).crouch, true);
  const r = rightStick(stickVector(0, 0, 56, 0), { x: 200, y: 300 });
  assert.equal(r.use, true); assert.deepEqual(r.aim, { x: 200 + AIM_DISTANCE, y: 300 });
  assert.equal(rightStick(stickVector(0, 0, 3, 0), { x: 0, y: 0 }).use, false);
  c.touchUse(true, r.aim); c.touchMove(0.5, 0);
  f = c.frame(); assert.deepEqual(f.aim, r.aim); assert.equal(f.moveX, 0.5);
});

const noClash = (b) => { const seen = new Map(); for (const [a, codes] of Object.entries(b)) { assert.ok(codes.length, a + ' has a key'); for (const c of codes) { assert.ok(!seen.has(c), c + ' on both ' + seen.get(c) + ' and ' + a); seen.set(c, a); } } };

test('rebinding never leaves an action keyless or two actions on one key', () => {
  const r = rebind(null, 'up', 'Space'), b = resolveBindings(r);
  noClash(b); assert.deepEqual(b.up, ['Space']); assert.deepEqual(b.jump, ['KeyW']);
  noClash(resolveBindings(rebind(null, 'jump', 'KeyW')));
  noClash(resolveBindings(rebind(r, 'craft', 'KeyW')));
  assert.deepEqual(resolveBindings(rebind(null, 'left', 'KeyD')).right, ['ArrowRight']);
});

test('legacy saves split jump without clashes', () => {
  const base = { ...resolveBindings(null) }; delete base.up;
  const oldInteract = resolveBindings({ ...base, jump: ['KeyW', 'ArrowUp'], interact: ['Space'] });
  noClash(oldInteract); assert.deepEqual(oldInteract.interact, ['Space']); assert.ok(!oldInteract.jump.includes('Space'));
  assert.deepEqual(resolveBindings({ ...base, jump: ['KeyK'] }).jump, ['KeyK']);
  const def = resolveBindings({ ...base, jump: ['Space', 'KeyW', 'ArrowUp'] });
  assert.deepEqual(def.jump, ['Space']); assert.deepEqual(def.up, ['KeyW', 'ArrowUp']);
  noClash(resolveBindings({ ...base, jump: ['KeyW'], up: undefined, crouch: ['Space'] }));
  noClash(resolveBindings({ jump: ['KeyX'], up: ['KeyX'] }));   // corrupt save with a doubled key
});

test('Shift held = precise aim, unless Shift is bound', () => {
  const c = createInputCore({}); assert.equal(c.frame().precise, false);
  c.keyDown('ShiftLeft'); assert.equal(c.frame().precise, true); c.keyUp('ShiftLeft'); assert.equal(c.frame().precise, false);
  const d = createInputCore({ bindings: rebind(null, 'scan', 'ShiftRight') }); d.keyDown('ShiftRight'); assert.equal(d.frame().precise, false);
});
