import test from 'node:test';
import assert from 'node:assert/strict';
import { splitStep, validateRecipes, expandRecipe, checkExpect, expectParts, StepError } from '../src/steps.mjs';

test('splitStep keeps a quoted type target whole', () => {
  assert.deepEqual(splitStep('type "Email address" a@b.com'), ['type', ['Email address', 'a@b.com']]);
  assert.deepEqual(splitStep('type Search hello world'), ['type', ['Search', 'hello world']]);
  assert.deepEqual(splitStep('press "Add to cart"'), ['press', ['Add to cart']]);
  assert.deepEqual(splitStep('scroll to "Order summary"'), ['scroll', ['to', 'Order summary']]);
  assert.throws(() => splitStep('batch x'), StepError);
});

const r = (o) => ({ id: 'x', name: 'x', steps: ['snap'], expect: 'ok', ...o });

test('repeat suffix comes from the template, never from a parameter value', () => {
  const p = expandRecipe(r({ params: { q: 'Pearl' }, steps: ['type Search {{q}}'] }), { q: 'Pearl *3' });
  assert.equal(p.steps.length, 1);
  assert.equal(p.steps[0].text, 'type Search Pearl *3');
});

test('{{n-1}} repeat and bounds', () => {
  assert.equal(expandRecipe(r({ params: { qty: '3' }, steps: ['press Plus *{{qty-1}}'] })).steps.length, 2);
  assert.equal(expandRecipe(r({ params: { qty: '1' }, steps: ['press Plus *{{qty-1}}'] })).steps.length, 0);
  assert.throws(() => expandRecipe(r({ params: { qty: '99' }, steps: ['press Plus *{{qty-1}}'] })), /0-20/);
  assert.throws(() => expandRecipe(r({ params: { qty: 'abc' }, steps: ['press Plus *{{qty-1}}'] })), /integer/);
});

test('unknown parameter, missing required, newline', () => {
  assert.throws(() => expandRecipe(r({ params: { a: '1' } }), { b: '2' }), /no parameter "b"/);
  assert.throws(() => expandRecipe(r({ params: { a: null }, steps: ['press {{a}}'] })), /needs a=/);
  assert.throws(() => expandRecipe(r({ params: { a: 'x' }, steps: ['press {{a}}'] }), { a: 'x\ny' }), /newline/);
});

test('optional steps and setup/teardown expand', () => {
  const p = expandRecipe(r({ setup: ['?press Delete all'], teardown: ['press Home'] }));
  assert.deepEqual(p.setup, [{ text: 'press Delete all', optional: true }]);
  assert.equal(p.teardown[0].optional, false);
});

test('validateRecipes catches duplicates and bad shapes', () => {
  assert.deepEqual(validateRecipes([r({ id: 'a' }), r({ id: 'b' })]), []);
  assert.match(validateRecipes([r({ id: 'a' }), r({ id: 'a' })]).join(), /duplicate/);
  assert.match(validateRecipes([{ id: 'a', steps: [] , expect: 'x'}]).join(), /steps/);
  assert.match(validateRecipes([{ id: 'a', steps: ['snap'] }]).join(), /expect/);
  assert.match(validateRecipes([r({ params: { a: {} } })]).join(), /param/);
});

test('structured expect', () => {
  assert.deepEqual(expectParts('a'), { has: ['a'], hasNot: [] });
  assert.equal(expectParts({}), null);
  const e = expectParts({ has: ['Cart'], hasNot: ['error'] });
  assert.equal(checkExpect(e, 'Cart ok').ok, true);
  assert.deepEqual(checkExpect(e, 'Cart error').present, ['error']);
  assert.deepEqual(checkExpect(e, 'nothing').missing, ['Cart']);
});
