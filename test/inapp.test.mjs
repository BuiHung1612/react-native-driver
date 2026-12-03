import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, host, comp, text, press, R } from './helpers.mjs';

const byName = (sc, n) => sc.items.filter((i) => i.label === n);

test('finds a pressable and its geometry', () => {
  const { scan } = boot([press('Buy', () => {}, R(10, 100, 100, 40))]);
  const sc = scan();
  assert.equal(sc.route, 'Home');
  assert.equal(sc.items.length, 1);
  assert.deepEqual(sc.items[0].at, [10, 100, 100, 40]);
  assert.equal(sc.items[0].vis, true);
  assert.equal(sc.items[0].covered, undefined);
});

test('an item below the end of its ScrollView is not visible even when on screen', () => {
  const sv = comp('ScrollView', {}, [host('RCTScrollView', {}, [press('Far', () => {}, R(10, 350, 100, 40))], R(0, 0, 400, 200))]);
  const { scan } = boot([sv]);
  const it = byName(scan(), 'Far')[0];
  assert.equal(it.vis, false);
});

test('texts clipped by a ScrollView are dropped from the visible texts', () => {
  const sv = comp('ScrollView', {}, [host('RCTScrollView', {}, [host('RCTText', {}, [text('Hidden below')], R(10, 350, 100, 20)), host('RCTText', {}, [text('Shown')], R(10, 20, 100, 20))], R(0, 0, 400, 200))]);
  const { scan } = boot([sv]);
  const sc = scan(false);
  assert.ok(sc.texts.includes('Shown'));
  assert.ok(!sc.texts.includes('Hidden below'));
});

test('pointerEvents none on the handler\'s own first host marks it not touchable', () => {
  const b = comp('Button', { onPress() {}, accessibilityLabel: 'Ghost' }, [host('RCTView', { pointerEvents: 'none' }, [], R(0, 0, 50, 50))]);
  const { scan } = boot([b]);
  assert.match(byName(scan(), 'Ghost')[0].covered, /not touchable/);
});

test('nested handlers on the same box keep the inner one (it receives the touch)', () => {
  let called = '';
  const inner = comp('TouchableOpacity', { onPress: () => { called = 'inner'; }, accessibilityLabel: 'Go' }, [host('RCTView', {}, [], R(0, 0, 80, 40))]);
  const outer = comp('Button', { onPress: () => { called = 'outer'; }, accessibilityLabel: 'Go' }, [inner]);
  const { scan, act } = boot([outer]);
  const sc = scan();
  assert.equal(sc.items.length, 1);
  assert.equal(sc.items[0].nm, 'TouchableOpacity');
  assert.deepEqual(act(sc.items[0].fp, sc.items[0].ord, 'press', '', null, false).ok, true);
  assert.equal(called, 'inner');
});

test('two siblings with the same label stay two items (ambiguity is reported, not guessed)', () => {
  const { scan } = boot([press('Add', () => {}, R(0, 0, 80, 40)), press('Add', () => {}, R(0, 100, 80, 40))]);
  assert.equal(byName(scan(), 'Add').length, 2);
});

test('a later opaque sibling on top covers a button', () => {
  const overlay = host('RCTView', { onStartShouldSetResponder() {}, style: { backgroundColor: 'white' } }, [], R(0, 0, 400, 800));
  const { scan } = boot([press('Under', () => {}, R(10, 10, 100, 40)), comp('Modal', {}, [overlay])]);
  assert.ok(byName(scan(), 'Under')[0].covered);
});

test('a handler that throws after being called is reported as called', () => {
  const { scan, act } = boot([press('Boom', () => { throw new Error('x'); }, R(0, 0, 80, 40))]);
  const it = scan().items[0];
  const r = act(it.fp, it.ord, 'press', '', null, false);
  assert.match(r.err, /handler threw/);
  assert.equal(r.called, true);
});

test('an async handler keeps the app "pending" until it settles', async () => {
  let release;
  const { A, scan, act } = boot([press('Slow', () => new Promise((r) => { release = r; }), R(0, 0, 80, 40))]);
  const it = scan().items[0];
  assert.equal(act(it.fp, it.ord, 'press', '', null, false).ok, true);
  assert.equal(JSON.parse(A.idle()).pending, 1);
  release();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(JSON.parse(A.idle()).pending, 0);
});

test('a disabled item is refused', () => {
  const { scan, act } = boot([press('Off', () => {}, R(0, 0, 80, 40), { disabled: true })]);
  const it = scan().items[0];
  assert.equal(act(it.fp, it.ord, 'press', '', null, false).err, 'disabled');
});

test('a Button whose label is on the inner touchable and text on the outer still collapses to one item', () => {
  const inner = comp('TouchableOpacity', { onPress() {}, accessibilityLabel: 'Continue' }, [host('RCTView', {}, [host('RCTText', {}, [text('Continue')], R(0, 0, 80, 40))], R(0, 0, 80, 40))]);
  const outer = comp('Button', { onPress() {} }, [inner]);
  const { scan } = boot([outer]);
  assert.equal(scan().items.length, 1);
});

test('secure text inputs never expose their value', () => {
  const input = comp('TextInput', { onChangeText() {}, value: 'hunter2', secureTextEntry: true, placeholder: 'Password' }, [host('RCTView', {}, [], R(0, 0, 100, 40))]);
  const { scan } = boot([input]);
  assert.equal(scan().items[0].value, '***');
});
