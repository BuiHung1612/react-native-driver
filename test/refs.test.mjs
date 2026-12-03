import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh, assign } from '../src/refs.mjs';

const scan = (sid, ...fps) => ({ sid, route: 'Home', items: fps.map((fp) => ({ fp, ord: 0 })) });

test('refs are stable while the control stays on screen', () => {
  const S = fresh();
  assign(S, scan('a', 'btn1', 'btn2'));
  const r = S.byKey['btn2#0'];
  assign(S, scan('a', 'btn2'));
  assert.equal(S.byKey['btn2#0'], r);
});

test('after an app reload old numbers are never reused for different buttons', () => {
  const S = fresh();
  const s1 = scan('a', 'old');
  assign(S, s1);
  const oldRef = s1.items[0].ref;
  const s2 = scan('b', 'new');
  assign(S, s2);
  assert.notEqual(s2.items[0].ref, oldRef);
  assert.equal(S.refs[oldRef], undefined);
});

test('a control that leaves the screen and returns gets a new number', () => {
  const S = fresh();
  const s1 = scan('a', 'x'); assign(S, s1);
  assign(S, scan('a', 'y'));
  const s3 = scan('a', 'x'); assign(S, s3);
  assert.notEqual(s3.items[0].ref, s1.items[0].ref);
});
