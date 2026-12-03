import test from 'node:test';
import assert from 'node:assert/strict';
import { linksFromSource, parseScreen, describeItems, redactText, effectsOf } from '../src/map.mjs';
import { fromHeader, draftsFrom } from '../src/traces.mjs';

test('linksFromSource reads nested and flat screen paths', () => {
  const src = `screens: {
  Tabs: { path: 'tabs', screens: { Shop: 'shop', Home: 'home' } },
  Search: 'search',
  Cart: 'cart',
}`;
  const l = linksFromSource(src);
  assert.deepEqual(l.map((x) => x.path).sort(), ['cart', 'search', 'tabs/home', 'tabs/shop']);
});

test('parseScreen reads route and controls; unreadable output has no route', () => {
  const t = 'screen · rev 3 · route Cart\n@1 button "Pay" (covered by Modal)\n@2 input "Email" value=""\n@3 button "Ghost" (not touchable (pointerEvents/display))';
  const p = parseScreen(t);
  assert.equal(p.route, 'Cart');
  assert.equal(p.items[0].covered, true);
  assert.equal(p.items[2].notTouchable, true);
  assert.equal(parseScreen('error: Metro not reachable').route, null);
  assert.equal(parseScreen('ok opened x://orders · idle 1ms · · rev 3 · route Orders\n· Your route is shown here').route, 'Orders');
});

test('describeItems counts long labels and reports the cap', () => {
  const items = Array.from({ length: 35 }, (_, i) => ({ kind: 'button', name: 'B' + i }));
  items.push({ kind: 'button', name: 'x'.repeat(80) });
  const d = describeItems(items);
  assert.equal(d.more, 5);
  assert.equal(d.longLabels, 1);
});

test('redactText hides emails and long digit strings', () => {
  assert.equal(redactText('mail a.b@c.io tel 0123456789'), 'mail <email> tel <digits>');
});

test('effectsOf pulls route changes and effects from verify output', () => {
  const out = '[1/2] press Go\nok press @1 button "Go" · idle 10ms · route A → B · rev 2\n  effect: +2 controls (X)\n[2/2] snap';
  assert.match(effectsOf(out), /route A → B; \+2 controls/);
});

test('traces: quoted targets survive, repeats are kept, refusals are counted, emails redacted', () => {
  assert.equal(fromHeader('ok type @4 input "Email address" value="" → value="a@b.com" · idle 1ms'), 'type "Email address" <email>');
  const lines = [
    { message: { content: [{ type: 'tool_result', content: 'ok press @1 button "Plus" · idle 1ms · rev 1\nambiguous: 2 matches' }] } },
    { message: { content: [{ type: 'tool_result', content: 'ok press @1 button "Plus" · idle 1ms · rev 2' }] } },
  ].map((x) => JSON.stringify(x)).join('\n');
  const [d] = draftsFrom(['t.jsonl'], () => lines);
  assert.deepEqual(d.steps, ['press Plus', 'press Plus']);
  assert.equal(d._refused_attempts, 1);
});

test('traces: secret-looking inputs are not copied into drafts', () => {
  assert.equal(fromHeader('ok type @4 input "Password" value="" → value="hunter2" · idle 1ms'), 'type Password <redacted>');
});

test('parseScreen keeps route names with dashes and dots', () => {
  assert.equal(parseScreen('ok goto X · idle 1ms · route Order-Detail.List').route, 'Order-Detail.List');
});
