// rn-driver: gray-box driver for React Native dev builds (Hermes + Metro inspector). Zero deps, zero app changes.
// Reads the React fiber tree over CDP, so apps without accessibility labels still work. See README.md / `rn-driver --help`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { install } from './inapp.mjs';
import { splitStep, slug, validateRecipes, expandRecipe, checkExpect, StepError } from './steps.mjs';
import { fresh, assign as assignRefs } from './refs.mjs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf('--' + n); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const bool = (n) => { const i = args.indexOf('--' + n); if (i < 0) return false; args.splice(i, 1); return true; };
const PORT_FLAG = flag('port', process.env.METRO_PORT || '');
const APP = flag('app', process.env.RN_DRIVER_APP || '');
const RECIPES = flag('recipes', process.env.RN_DRIVER_RECIPES || '');
const QUIET = Number(flag('quiet', 120));
const TIMEOUT = Number(flag('timeout', 5000));
const FULL = bool('full');
const ALLF = bool('all');
const FORCE = bool('force');
const NOANIM = bool('no-anim');
const FAST = bool('fast') || !!process.env.RN_DRIVER_FAST || NOANIM;
const REAL = bool('real');
const OSLINK = bool('os');
const INDEX = Number(flag('index', 0));
const [cmd, ...rest] = args;
const T0 = performance.now(), TM = [];
const mark = (k) => TM.push([k, Math.round(performance.now() - T0)]);
let STATE = null, PORT = PORT_FLAG || '8081', S;

class Stop extends Error {}
const stop = () => { throw new Stop(); };
function fail(msg) { console.error('error: ' + msg); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- recipes file ----------
function recipesPath() {
  if (RECIPES) return path.resolve(RECIPES);
  for (let d = process.cwd(); ; d = path.dirname(d)) {
    for (const rel of ['docs/agent-recipes.json', 'agent-recipes.json']) if (fs.existsSync(path.join(d, rel))) return path.join(d, rel);
    if (path.dirname(d) === d) return null;
  }
}
function loadRecipes() {
  const p = recipesPath();
  if (!p) fail('no recipes file found (looked for docs/agent-recipes.json and agent-recipes.json upward from here; pass --recipes <file>)');
  let recipes;
  try { recipes = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { fail(`cannot read ${p}: ${e.message}`); }
  const bad = validateRecipes(recipes);
  if (bad.length) fail(`${p} is not a valid recipes file:\n  ${bad.join('\n  ')}`);
  return recipes;
}

// ---------- help ----------
const HELP = `rn-driver: drive a React Native dev build (Metro + Hermes) from the fiber tree. Every command prints the result; no separate snapshot needed.
  snap [--all] [--full]        route, tappable items "@ref kind "name"", visible texts (--all: off-screen items too; --full: all texts)
  press <text|@ref>           press a button/switch. Text matches exact > starts-with > contains, also mounted off-screen items (it scrolls them into view)
  type <input text|@ref> <text>   set an input's text;  submit <input>  fire onSubmitEditing
  scroll <up|down|left|right|top|bottom>   |   scroll to <text>
  wait <text>                  until text is on screen (--timeout ms)
  link <url>                   open a deep link and print the new screen (delivered to the app's Linking listeners, so no OS "Open in app?" prompt; --os goes through simctl/adb)
  routes | goto <RouteName>    list mounted navigators and their route names; navigate by route name (no params) when the app has no deep links
  batch "<step>" "<step>" ...  many steps in one call, e.g. batch "press Add to cart" "wait Order summary" "snap"; stops at the first failing step
  recipe list | recipe <id> [k=v ...]   run a procedure from the recipes file (docs/agent-recipes.json, or --recipes <file>): setup, steps, expected text, teardown
  system [allow|deny|list]   tap a system dialog (permission, "Open in app?") with adb (Android) or mobilecli (iOS simulator); snap warns when one is probably open
  permissions <bundle id> [service ...]   iOS simulator: pre-grant permissions via simctl (before the first launch; avoids their system dialogs)
  errors | anim off|on | eval <js>   (eval runs arbitrary JS inside the app; recipes run the steps in the recipes file: only use files you trust)
Actions wait for the app to go idle (network, React Query, commits) and print what changed (+ new, - removed, ~ value/state) or the new screen on navigation.
Refused with exit 2 and nothing pressed: not found / ambiguous / covered (a dialog or sheet is on top) / stale ref. Fix the target and retry; --force overrides covered, --real uses a real touch (iOS simulator).
If the repo has an agent map (docs/agent-map.generated.md), read it first. Other tools: rn-driver map ... (generate the map), rn-driver traces ... (draft recipes from transcripts).
Flags: --os (link through the OS instead of the app's own Linking), --no-anim (instant animations, faster), --port <n> (Metro; auto-detected from 8081/8082/8083/19000 otherwise), --app <title substring>, --recipes <file>.
Env: DEVICE=<simulator udid> when several are booted; METRO_PORT; MOBILECLI (path, for --real).`;

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { console.log(HELP); process.exit(0); }
if (cmd === 'recipe' && (!rest[0] || rest[0] === 'list')) {
  for (const r of loadRecipes()) console.log(`${slug(r)}${r.params ? ' ' + Object.entries(r.params).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ') : ''} · ${r.name || ''}`);
  process.exit(0);
}
if (cmd === 'permissions') {
  // iOS simulator only: pre-grant what simctl can (photos, location, camera is not supported by simctl; notifications cannot be pre-granted).
  const [bundle, ...svc] = rest;
  if (!bundle) fail('usage: permissions <bundle id> [service ...]   (default: all; services as in `xcrun simctl privacy`)');
  const D = pickDevice();
  if (!D) fail('no booted iOS simulator (set DEVICE)');
  for (const x of svc.length ? svc : ['all']) { try { execFileSync('xcrun', ['simctl', 'privacy', D, 'grant', x, bundle], { stdio: 'pipe' }); console.log(`granted ${x} to ${bundle}`); } catch (e) { console.log(`could not grant ${x}: ${String(e.stderr || e.message).trim().split('\n')[0]}`); process.exitCode = 2; } }
  process.exit(process.exitCode || 0);
}
if (cmd === 'system') {
  // Tap a system alert (permissions, "Open in app?") with adb (Android) or mobilecli (iOS simulator). The driver itself is not blocked by them.
  const want = rest[0] || 'allow';
  if (!['allow', 'deny', 'list'].includes(want)) fail('usage: system [allow|deny|list]');
  const ALLOW = /^(allow|allow while using app|while using the app|allow full access|open|ok|continue|allow once|only this time)$/i, DENY = /^(don.?t allow|deny|cancel|not now|no thanks|don.?t allow)$/i;
  const pick = (labels) => labels.find((l) => (want === 'allow' ? ALLOW : DENY).test(l.name.trim()));
  const D = process.env.DEVICE || bootedSims()[0];
  let els = [], tap;
  if (D) {
    const M = process.env.MOBILECLI || (() => { try { return execFileSync('sh', ['-c', 'command -v mobilecli || ls ~/.npm/_npx/*/node_modules/@mobilenext/mobilecli-darwin-arm64/mobilecli-darwin-arm64 | head -1'], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
    if (!M) fail('iOS: tapping a system dialog needs mobilecli, which was not found. Install it (npm i -g @mobilenext/mobilecli, or set MOBILECLI=<path>), or tap the dialog by hand in the Simulator window. rn-driver commands themselves keep working while a dialog is open; avoid dialogs with `link` (default, no "Open in app?") and `permissions <bundle id>`.');
    const dump = () => execFileSync(M, ['dump', 'ui', '--device', D, '--format', 'text'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    let out;
    try { out = dump(); } catch (e) {
      if (/agent is not installed/.test(String(e.stderr))) { console.log('installing the mobilecli agent on the simulator (one time)...'); execFileSync(M, ['agent', 'install', '--device', D], { stdio: 'ignore' }); out = dump(); } else fail(String(e.stderr || e.message).trim().split('\n')[0]);
    }
    els = out.split('\n').map((l) => l.trim()).filter((l) => /^@e\d+/.test(l)).map((l) => ({ ref: l.match(/^(@e\d+)/)[1], name: (l.match(/"([^"]*)"/) || [])[1] || '' })).filter((e) => e.name);
    tap = (e) => execFileSync(M, ['io', 'tap', e.ref, '--device', D], { stdio: 'ignore' });
  } else {
    let xml;
    try { execFileSync('adb', ['shell', 'uiautomator', 'dump', '/sdcard/rn-driver-ui.xml'], { stdio: 'ignore' }); xml = execFileSync('adb', ['shell', 'cat', '/sdcard/rn-driver-ui.xml'], { encoding: 'utf8' }); } catch { fail('no booted iOS simulator and no adb device found'); }
    els = [...xml.matchAll(/<node [^>]*?(?:text|content-desc)="([^"]+)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].map((m) => ({ name: m[1], x: (Number(m[2]) + Number(m[4])) >> 1, y: (Number(m[3]) + Number(m[5])) >> 1 }));
    tap = (e) => execFileSync('adb', ['shell', 'input', 'tap', String(e.x), String(e.y)], { stdio: 'ignore' });
  }
  if (want === 'list') { console.log(els.map((e) => e.name).slice(0, 40).join(' | ')); process.exit(0); }
  const hit = pick(els);
  if (!hit) { console.log(`no system dialog button found (${want}). Screen elements: ${els.slice(0, 12).map((e) => e.name).join(' | ')}`); process.exit(2); }
  tap(hit);
  console.log(`tapped "${hit.name}"`);
  process.exit(0);
}
process.on('unhandledRejection', (e) => { console.error('error: ' + ((e && e.message) || e)); process.exit(1); });

// ---------- CDP ----------
let ws, nid = 0;
const pend = new Map();
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms / 1000}s`)), ms))]);
async function targetsOn(port) {
  try { return await withTimeout(fetch(`http://localhost:${port}/json/list`).then((r) => r.json()), 3000, 'Metro'); } catch { return null; }
}
async function findPage() {
  const ok = (l) => (l || []).filter((p) => p.webSocketDebuggerUrl && !/reanimated|worklet/i.test(p.title + (p.description || '')));
  if (PORT_FLAG) {
    const l = await targetsOn(PORT_FLAG);
    if (!l) fail(`Metro not reachable on :${PORT_FLAG} (start it, or pass the right --port).`);
    const pages = ok(l).filter((p) => !APP || (p.title + p.description).includes(APP));
    if (!pages.length) fail(`No debuggable app on :${PORT_FLAG}${APP ? ` matching "${APP}"` : ''}. Open the dev build. Targets: ${l.map((p) => p.title).join(', ') || 'none'}`);
    if (pages.length > 1) fail(`Several apps are debuggable on :${PORT_FLAG}: ${pages.map((p) => `"${p.title}"`).join(', ')}. Pass --app <title substring> to pick one.`);
    const page = pages[0];
    return { port: PORT_FLAG, page };
  }
  const found = [];
  for (const port of ['8081', '8082', '8083', '19000']) { const l = await targetsOn(port); if (l) for (const p of ok(l)) if (!APP || (p.title + p.description).includes(APP)) found.push({ port, page: p }); }
  if (!found.length) fail('No debuggable React Native app found on Metro ports 8081/8082/8083/19000. Start Metro and open the dev build, or pass --port <n> (and --app <title> to pick one).');
  if (found.length > 1) fail(`Several apps are debuggable: ${found.map((x) => `:${x.port} "${x.page.title}"`).join(', ')}. Pass --app <title substring> (and --port <n>) to pick one.`);
  return found[0];
}
async function connect() {
  const { port, page } = await findPage();
  PORT = port;
  const dir = `${os.tmpdir()}/rn-driver-${typeof process.getuid === 'function' ? process.getuid() : 'u'}`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory() || (typeof process.getuid === 'function' && st.uid !== process.getuid())) fail(`${dir} is not a directory owned by you; remove it and retry.`);
  if (st.mode & 0o077) fs.chmodSync(dir, 0o700);
  STATE = `${dir}/${PORT}-${crypto.createHash('sha1').update(String(page.id) + page.title).digest('hex').slice(0, 12)}.json`;
  await lock(`${STATE}.lock`);
  ws = new WebSocket(page.webSocketDebuggerUrl, { headers: { Origin: `http://localhost:${PORT}` } });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); const r = pend.get(m.id); if (r) { pend.delete(m.id); r(m); } };
  ws.onclose = () => { for (const r of pend.values()) r({ result: { exceptionDetails: { text: 'debugger connection closed (app reloaded or another debugger attached)' } } }); pend.clear(); };
  await withTimeout(new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws failed (another debugger attached?)')); }), 8000, 'debugger connection').catch((e) => fail(e.message));
  const ins = await ev(`(${install.toString()})()`);
  if (typeof ins === 'string' && ins.startsWith('ERR:')) fail(ins.slice(5));
}
// One command at a time per app: refs and the state file are read-modify-write, and two agents would hand out the same @1.
async function lock(file) {
  const start = Date.now();
  for (;;) {
    try { const fd = fs.openSync(file, 'wx', 0o600); fs.writeSync(fd, String(process.pid)); fs.closeSync(fd); process.on('exit', () => { try { fs.unlinkSync(file); } catch { /* already gone */ } }); return; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let owner = 0; try { owner = Number(fs.readFileSync(file, 'utf8')); } catch { /* released meanwhile */ }
      let alive = false; if (owner) { try { process.kill(owner, 0); alive = true; } catch (k) { alive = k.code === 'EPERM'; } }
      if (!alive) { try { fs.unlinkSync(file); } catch { /* raced */ } continue; }
      if (Date.now() - start > 60000) fail(`another rn-driver command (pid ${owner}) has been driving this app for over 60s; wait for it or kill it.`);
      await sleep(100);
    }
  }
}
function ev(expression) {
  return new Promise((res, rej) => {
    const id = ++nid;
    const to = setTimeout(() => { pend.delete(id); rej(new Error('CDP request timed out after 15s (app busy or debugger detached)')); }, 15000);
    pend.set(id, (m) => {
      clearTimeout(to);
      if (m.error) return rej(new Error('CDP error: ' + (m.error.message || JSON.stringify(m.error))));
      if (m.result && m.result.exceptionDetails) return rej(new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text));
      res(m.result?.result?.value);
    });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
  });
}
const call = async (expr) => JSON.parse(await ev(expr));

// ---------- refs / formatting ----------
const load = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return fresh(); } };
const save = () => { const t = `${STATE}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(S), { mode: 0o600 }); fs.renameSync(t, STATE); };
function assign(scan) { assignRefs(S, scan); save(); return scan; }
const nameOfItem = (i) => i.label || i.text || (i.icon ? `[${i.icon}]` : '') || i.id || (i.at ? `(unnamed ${i.at[2]}x${i.at[3]} at ${i.at[0]},${i.at[1]})` : '?');
const line = (i) => `@${i.ref} ${i.kind} "${nameOfItem(i)}"${i.label && i.text && i.label !== i.text ? ` "${i.text}"` : ''}${i.id ? ' #' + i.id : ''}${i.kind === 'input' ? ` value="${i.value}"` : ''}${i.kind === 'switch' ? (i.value ? ' on' : ' off') : ''}${i.disabled ? ' (disabled)' : ''}${i.revealed ? ' (scrolled into view first)' : ''}${i.covered ? (/^(not touchable|no geometry)/.test(i.covered) ? ` (${i.covered})` : ` (covered by ${i.covered})`) : ''}`;
function printScreen(scan, head) {
  console.log(`${head || 'screen'} · rev ${S.rev} · route ${scan.route}`);
  for (const i of scan.items) console.log(line(i));
  if (scan.hidden) console.log(`(${scan.hidden} more tappable off-screen; scroll or use --all)`);
  if (scan.app && scan.app !== 'active') console.log(`(the app is "${scan.app}": a system dialog (permission, "Open in app?") may be on top and block real touches. Run: system allow | system deny)`);
  if (scan.unstable) console.log('(the screen was still changing when read; refs may move, read again before relying on it)');
  const names = new Set(scan.items.flatMap((i) => [i.label, i.text]));
  const t = scan.texts.filter((x, n, a) => !names.has(x) && x !== a[n - 1]);
  const lim = FULL ? 300 : 90;
  const pack = (xs) => { let cur = ''; for (const x of xs) { const v = x.slice(0, 100); if (cur && cur.length + v.length > 110) { console.log('· ' + cur); cur = ''; } cur += (cur ? ' | ' : '') + v; } if (cur) console.log('· ' + cur); };
  const tail = t.length > lim ? 25 : 0;
  pack(t.slice(0, lim - tail));
  if (t.length > lim) { console.log(`· … ${t.length - lim} texts in the middle (use --full)`); pack(t.slice(-tail)); }
}
// UI-thread animations (sheets, dialogs, transitions) do not commit in React, so wait until positions stop changing.
async function stableScan() {
  if (FAST) return assign(await call(`__rnDriver.scan(${ALLF})`));
  const sig = (sc) => JSON.stringify([sc.route, sc.items.map((i) => [i.fp, i.at, i.covered, i.value, i.disabled]), sc.texts.length]);
  let prev = await call(`__rnDriver.scan(${ALLF})`), same = 0;
  for (let n = 0; n < 16; n++) {
    await sleep(50);
    const cur = await call(`__rnDriver.scan(${ALLF})`);
    same = sig(cur) === sig(prev) ? same + 1 : 0;
    if (same >= 2 && cur.idle.now - cur.idle.commit >= 100) return assign(cur);
    prev = cur;
  }
  prev.unstable = true;
  return assign(prev);
}
async function resolve(sel, op) {
  if (!sel) fail('missing target');
  const scan = await stableScan();
  if (/^@\d+$/.test(sel)) {
    const r = S.refs[sel.slice(1)];
    const it = r && scan.items.find((i) => i.fp === r.fp && i.ord === r.ord);
    if (!it) { console.log(`stale: ${sel} is no longer on screen (nothing was pressed). Current screen:`); printScreen(scan); stop(); }
    if (it.covered && !FORCE) { console.log(`covered: ${line(it)} would not receive a touch (nothing was pressed). Use --force to call it anyway.`); stop(); }
    return { it, scan };
  }
  const q = sel.toLowerCase();
  const nm = (i) => [i.label, i.text, i.id, i.icon, i.icon && `[${i.icon}]`].map((x) => (x || '').toLowerCase());
  const okKind = (i) => (op === 'type' || op === 'submit' ? i.kind === 'input' : op === 'press' ? i.kind !== 'input' : true);
  const find = (sc) => { const it = sc.items.filter(okKind); for (const t of [(x) => x === q, (x) => x.startsWith(q), (x) => x.includes(q)]) { const e = it.filter((i) => nm(i).some(t)); if (e.length) return e; } return []; };
  let m = find(scan);
  if (!m.length && !ALLF) {
    const all = await call('__rnDriver.scan(true)');
    const off = find(all);
    if (off.length) { assign(all); scan.items = all.items; m = off; }
  }
  const free = m.filter((i) => !i.covered);
  if (free.length) m = free;
  else if (m.length && !FORCE) { console.log(`covered: every match for "${sel}" is covered, none would receive a touch (nothing was pressed):`); m.slice(0, 6).forEach((i) => console.log(line(i))); stop(); }
  if (m.some((i) => i.vis)) m = m.filter((i) => i.vis);
  if (m.length !== 1) {
    console.log(m.length ? `ambiguous: ${m.length} matches for "${sel}" (nothing was pressed); use the @ref of the one you mean:` : `not found: "${sel}" (nothing was pressed). Current screen:`);
    if (m.length) m.slice(0, 8).forEach((i) => console.log(line(i) + (i.at ? ` at ${i.at[0]},${i.at[1]}` : ''))); else { if (op === 'type' || op === 'submit') console.log(`inputs on this screen: ${scan.items.filter((i) => i.kind === 'input').map(nameOfItem).join(', ') || 'none'}`); printScreen(scan); }
    stop();
  }
  if (!m[0].vis) {
    const it = m[0];
    const r = await call(`__rnDriver.reveal(${JSON.stringify(it.fp)},${it.ord})`);
    if (r.err) { console.log(`off-screen: ${line(it)} cannot be scrolled into view (${r.err}); nothing was pressed.`); stop(); }
    await settle(r.t0); await sleep(60);
    const sc2 = await stableScan();
    const it2 = sc2.items.find((i) => i.fp === it.fp && i.ord === it.ord);
    if (!it2 || !it2.vis) { console.log(`off-screen: ${line(it)} is still not visible after scrolling; nothing was pressed.`); stop(); }
    if (it2.covered && !FORCE) { console.log(`covered: ${line(it2)} would not receive a touch after scrolling to it (nothing was pressed). Use --force to call it anyway.`); stop(); }
    it2.revealed = true;
    return { it: it2, scan: sc2 };
  }
  return { it: m[0], scan };
}

// ---------- idle + diff ----------
async function settle(t0) {
  const start = Date.now();
  for (;;) {
    const s = await call('__rnDriver.idle()');
    const active = s.commit > t0 || s.net > t0 || s.pending > 0;
    const quiet = s.now - Math.max(s.commit, s.net) >= QUIET && s.pending === 0 && s.f === 0 && s.m === 0;
    if (quiet && (active || s.now - t0 >= 400)) { if (process.env.RN_DRIVER_TIMING) console.error(`settle: app active until +${Math.max(s.commit, s.net) - t0}ms, we returned at +${s.now - t0}ms`); return { ms: s.now - t0, timedOut: false }; }
    if (Date.now() - start > TIMEOUT) return { ms: Date.now() - t0, timedOut: true };
    await sleep(40);
  }
}
function bootedSims() {
  try { return Object.values(JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'booted', '-j'], { encoding: 'utf8' })).devices).flat().map((d) => d.udid); } catch { return []; }
}
// The CDP target and the simulator that gets deep links / real touches must be the same device.
function pickDevice() {
  if (process.env.DEVICE) return process.env.DEVICE;
  const b = bootedSims();
  if (b.length > 1) fail(`several simulators are booted (${b.join(', ')}); set DEVICE=<udid> to the one running this app.`);
  return b[0] || null;
}
function realTap(it) {
  const M = process.env.MOBILECLI || execFileSync('sh', ['-c', 'command -v mobilecli || ls ~/.npm/_npx/*/node_modules/@mobilenext/mobilecli-darwin-arm64/mobilecli-darwin-arm64 | head -1'], { encoding: 'utf8' }).trim();
  if (!M) fail('mobilecli not found (set MOBILECLI) for --real');
  const D = pickDevice();
  if (!D) fail('--real: no booted iOS simulator (set DEVICE). Android real touch is not supported yet.');
  const x = Math.round(it.at[0] + it.at[2] / 2), y = Math.round(it.at[1] + it.at[3] / 2);
  execFileSync(M, ['io', 'tap', `${x},${y}`, '--device', D], { stdio: 'ignore' });
}
async function act(op, sel, arg) {
  let it, pre, r, head;
  mark('start');
  if (op === 'scroll') {
    pre = assign(await call(`__rnDriver.scan(${ALLF})`));
    r = await call(`__rnDriver.scroll(${JSON.stringify(sel)},${INDEX})`);
    if (r.err) { console.log(`failed: ${r.err}`); stop(); }
    if (r.to === r.from) { console.log(`end: already at the ${sel} edge (offset ${r.from} of ${r.max})`); return; }
    head = `scroll ${sel} ${r.from} → ${r.to} of ${r.max}`;
  } else {
    if (REAL && op !== 'press') fail(`--real only supports press (a real tap cannot ${op}); drop --real`);
    ({ it, scan: pre } = await resolve(sel, op));
    head = `${op}${REAL ? ' (real touch)' : ''} ${line(it)}${op === 'type' ? ` → value="${arg}"` : ''}`;
    mark('resolved(scan+stable)');
    if (REAL) { const t0 = Date.now(); realTap(it); r = { t0 }; }
    else {
      r = await call(`__rnDriver.act(${JSON.stringify(it.fp)},${it.ord},${JSON.stringify(op)},${JSON.stringify(arg ?? '')},${JSON.stringify(it.at)},${FORCE})`);
      if (r.err && r.called) { console.log(`failed: the handler ran and then threw (${r.err}); the app state may have changed, run snap before retrying. ${line(it)}`); await settle(r.t0); process.exitCode = 2; return; }
      if (r.err) { console.log(`failed: ${r.err} for ${line(it)} (nothing changed)`); stop(); }
    }
  }
  mark('acted');
  const st = await settle(r.t0);
  mark('idle');
  const post = await stableScan();
  mark('post-scan(stable)');
  const errs = await call(`__rnDriver.errs(${r.t0})`);
  const key = (i) => i.fp + '#' + i.ord;
  const before = new Map(pre.items.map((i) => [key(i), i])), after = new Map(post.items.map((i) => [key(i), i]));
  console.log(`ok ${head} · ${st.timedOut ? 'NOT idle after ' : 'idle '}${st.ms}ms${pre.route !== post.route ? ` · route ${pre.route} → ${post.route}` : ''} · rev ${S.rev}`);
  if (pre.route !== post.route) { printScreen(post, 'new screen'); errs.forEach((e) => console.log('! js error: ' + e.msg)); return; }
  const add = post.items.filter((i) => !before.has(key(i))), del = pre.items.filter((i) => !after.has(key(i)));
  const chg = post.items.filter((i) => before.has(key(i)) && (before.get(key(i)).value !== i.value));
  const touch = post.items.filter((i) => before.has(key(i)) && (!!before.get(key(i)).covered !== !!i.covered || !!before.get(key(i)).disabled !== !!i.disabled));
  del.slice(0, 15).forEach((i) => console.log('- ' + line(i).replace(/^@\d+ /, '')));
  add.slice(0, 25).forEach((i) => console.log('+ ' + line(i)));
  chg.forEach((i) => console.log(`~ @${i.ref} ${nameOfItem(i)}: ${before.get(key(i)).value} → ${i.value}`));
  touch.slice(0, 10).forEach((i) => console.log(`~ @${i.ref} ${nameOfItem(i)}: ${i.disabled ? 'now disabled' : 'now enabled'}${i.covered ? `, covered by ${i.covered}` : ''}`));
  const bt = new Set(pre.texts), at = new Set(post.texts);
  [...bt].filter((x) => !at.has(x)).slice(0, 8).forEach((x) => console.log('- · ' + x.slice(0, 100)));
  [...at].filter((x) => !bt.has(x)).slice(0, 12).forEach((x) => console.log('+ · ' + x.slice(0, 100)));
  if (add.length > 25 || del.length > 15) console.log(`… large change (+${add.length} -${del.length}); run snap`);
  errs.forEach((e) => console.log('! js error: ' + e.msg));
}

// ---------- steps / recipes ----------
async function runStep(step) {
  let c, r;
  try { [c, r] = splitStep(step); } catch (e) { if (e instanceof StepError) { console.log('failed: ' + e.message); return false; } throw e; }
  // Judge this step alone: a failure left in exitCode by an earlier (optional) step must not hide this one.
  const prev = process.exitCode;
  process.exitCode = 0;
  try { await run(c, r); } catch (e) { if (!(e instanceof Stop)) throw e; process.exitCode = 2; }
  const failed = !!process.exitCode;
  process.exitCode = failed ? 2 : prev;
  return !failed;
}
async function quiet(fn) {
  const log = console.log, buf = [];
  console.log = (...a) => { buf.push(a.join(' ')); };
  try { return { ok: await fn(), buf }; } finally { console.log = log; }
}
async function runRecipe(id, kv) {
  const recipes = loadRecipes();
  const r = recipes.find((x) => slug(x) === id);
  if (!r) fail(`no recipe "${id}". Run: recipe list`);
  const given = Object.fromEntries(kv.map((x) => { const i = x.indexOf('='); if (i < 1) fail(`recipe parameters look like name=value, got "${x}"`); return [x.slice(0, i), x.slice(i + 1)]; }));
  let plan;
  try { plan = expandRecipe(r, given); } catch (e) { if (e instanceof StepError) fail(e.message); throw e; }
  const all = plan.steps, total = all.length;
  const runList = async (list, label, soft) => {
    for (const st of list) {
      console.log(`[${label}] ${st.optional ? '? ' : ''}${st.text}`);
      const { ok } = await quiet(() => runStep(st.text));
      if (!ok && !st.optional && !soft) return false;
    }
    return true;
  };
  let okRun = true, last = [], at = 0;
  const codeBefore = process.exitCode;
  if (!(await runList(plan.setup, 'setup'))) { console.log(`recipe ${id} failed during setup (nothing in the recipe's own steps ran)`); okRun = false; }
  if (okRun) {
    for (at = 0; at < total; at++) {
      const st = all[at];
      console.log(`[${at + 1}/${total}] ${st.optional ? '? ' : ''}${st.text}`);
      const { ok, buf } = await quiet(() => runStep(st.text));
      last = buf;
      if (!ok && !st.optional) { buf.forEach((t) => console.log(t)); console.log(`recipe ${id} failed at step ${at + 1}/${total}: ${st.text} (the steps before it ran)`); okRun = false; break; }
      if (at < total - 1) {
        console.log(buf[0] || '');
        const add = buf.filter((t) => /^\+ @\d+ /.test(t)).map((t) => t.replace(/^\+ @\d+ \w+ /, '')).filter((t) => !/^"\[I\]"$/.test(t)), del = buf.filter((t) => /^- (button|input|switch) /.test(t)).length;
        if (add.length || del) console.log(`  effect: ${add.length ? `+${add.length} controls (${add.slice(0, 4).join(', ')}${add.length > 4 ? ', …' : ''})` : ''}${add.length && del ? ' ' : ''}${del ? `-${del} controls` : ''}`);
      } else buf.forEach((t) => console.log(t));
    }
  }
  let passed = false;
  if (okRun) {
    // Only the last step's own output counts, without echoes of text the recipe typed.
    const res = checkExpect(plan.expect, last.filter((t) => !/^ok type /.test(t)).join('\n'));
    passed = res.ok;
    console.log(res.ok ? `recipe ${id}: ok (found ${plan.expect.has.map((x) => `"${x}"`).join(', ')}${plan.expect.hasNot.length ? `; absent ${plan.expect.hasNot.map((x) => `"${x}"`).join(', ')}` : ''})` : `recipe ${id}: MISMATCH${res.missing.length ? `, not in the last step's output: ${res.missing.map((x) => `"${x}"`).join(', ')}` : ''}${res.present.length ? `, unexpectedly present: ${res.present.map((x) => `"${x}"`).join(', ')}` : ''}. Check the screen above.`);
  }
  await runList(plan.teardown, 'teardown', true);
  process.exitCode = passed ? codeBefore : 2;
}

async function run(cmd, rest) {
  if (cmd === 'batch') {
    if (!rest.length) fail('usage: batch "press Add to cart" "wait Order summary" "snap" (one quoted step per argument; stops at the first failing step)');
    for (let n = 0; n < rest.length; n++) {
      console.log(`[${n + 1}/${rest.length}] ${rest[n]}`);
      if (!(await runStep(rest[n]))) { console.log(`batch stopped at step ${n + 1}/${rest.length}: ${rest[n]} (the steps before it ran)`); return; }
    }
  } else if (cmd === 'recipe') await runRecipe(rest[0], rest.slice(1));
  else if (cmd === 'snap') printScreen(await stableScan());
  else if (cmd === 'press') await act('press', rest[0]);
  else if (cmd === 'type') await act('type', rest[0], rest.slice(1).join(' '));
  else if (cmd === 'submit') await act('submit', rest[0]);
  else if (cmd === 'scroll' && rest[0] === 'to') {
    const q = (rest[1] || '').toLowerCase();
    const seenText = (sc) => sc.items.some((i) => [i.label, i.text].some((x) => (x || '').toLowerCase().includes(q))) || sc.texts.some((x) => x.toLowerCase().includes(q));
    for (let n = 0; n < 15; n++) {
      const sc = assign(await call(`__rnDriver.scan(${ALLF})`));
      if (seenText(sc)) { console.log(`ok "${rest[1]}" is on screen after ${n} scroll(s)`); printScreen(sc); return; }
      const r = await call(`__rnDriver.scroll(${JSON.stringify(rest[2] || 'down')},${INDEX})`);
      if (r.err || r.to === r.from) { console.log(`not found: "${rest[1]}" (${r.err || 'reached the end'} after ${n} scroll(s))`); process.exitCode = 2; return; }
      await settle(r.t0);
    }
    console.log(`not found: "${rest[1]}" after 15 scrolls`); process.exitCode = 2;
  } else if (cmd === 'scroll') await act('scroll', rest[0] || 'down');
  else if (cmd === 'wait') {
    const q = (rest[0] || '').toLowerCase(), t0 = Date.now();
    for (;;) {
      const sc = assign(await call(`__rnDriver.scan(${ALLF})`));
      const hit = sc.items.some((i) => [i.label, i.text].some((x) => (x || '').toLowerCase().includes(q))) || sc.texts.some((x) => x.toLowerCase().includes(q));
      if (hit) { console.log(`ok found "${rest[0]}" after ${Date.now() - t0}ms · route ${sc.route}`); break; }
      if (Date.now() - t0 > TIMEOUT) { console.log(`timeout: "${rest[0]}" not on screen after ${TIMEOUT}ms. Current screen:`); printScreen(sc); process.exitCode = 2; break; }
      await sleep(100);
    }
  } else if (cmd === 'link') {
    const t0 = Date.now(), u = rest[0];
    if (!u) fail('usage: link <url>');
    const before = (await call('__rnDriver.scan(false)')).route;
    // Default: hand the URL to the app's own Linking listeners (no OS "Open in <app>?" prompt, no device tooling needed).
    // --os sends it through the OS instead (simctl openurl / adb), which also exercises cold-start handling.
    let t1 = t0;
    const viaApp = OSLINK ? { err: 'skipped' } : await call(`__rnDriver.openUrl(${JSON.stringify(u)})`);
    if (viaApp.ok) t1 = viaApp.t0;
    else {
      try { const D = pickDevice(); if (!D) throw new Error('no booted simulator'); execFileSync('xcrun', ['simctl', 'openurl', D, u], { stdio: 'ignore' }); }
      catch { if (/[\r\n]/.test(u)) fail('the URL cannot contain a newline'); execFileSync('adb', ['shell', `am start -a android.intent.action.VIEW -d '${u.replace(/'/g, `'\\''`)}'`], { stdio: 'ignore' }); }
    }
    const st = await settle(t1);
    let sc = assign(await call(`__rnDriver.scan(${ALLF})`));
    for (let n = 0; n < 15 && sc.route === before; n++) { await sleep(100); sc = assign(await call(`__rnDriver.scan(${ALLF})`)); }
    printScreen(sc, `ok opened ${u} · ${st.timedOut ? 'NOT idle after ' : 'idle '}${st.ms}ms ·`);
  } else if (cmd === 'routes') {
    const nv = await call('__rnDriver.routes()');
    for (const n of nv) console.log(`${n.type} [focused: ${n.focused}] ${n.names.join(', ')}`);
  } else if (cmd === 'goto') {
    const pre = (await call('__rnDriver.scan(false)')).route;
    const r = await call(`__rnDriver.goto(${JSON.stringify(rest[0] || '')})`);
    if (r.err) { console.log(`failed: ${r.err}`); stop(); }
    const st = await settle(r.t0);
    let sc = assign(await call(`__rnDriver.scan(${ALLF})`));
    for (let n = 0; n < 15 && sc.route === pre && rest[0] !== pre; n++) { await sleep(100); sc = assign(await call(`__rnDriver.scan(${ALLF})`)); }
    if (sc.route !== rest[0]) console.log(`warning: asked for "${rest[0]}" but the focused route is "${sc.route}" (the screen may need params, or a parent navigator owns it)`);
    printScreen(sc, `ok goto ${rest[0]} · ${st.timedOut ? 'NOT idle after ' : 'idle '}${st.ms}ms ·`);
  } else if (cmd === 'anim') {
    const off = rest[0] !== 'on';
    const r = await call(`__rnDriver.anim(${off})`);
    if (r.err) fail(r.err);
    console.log(`animations ${off ? 'OFF' : 'ON'} until the app reloads: Animated ${r.animated}, LayoutAnimation ${r.layout}, Reanimated reduce-motion ${r.reanimated}. Native-stack screen transitions are not affected (use an app build flag for those).`);
  } else if (cmd === 'eval') console.log(await ev(rest.join(' ')));
  else if (cmd === 'errors') console.log(JSON.stringify(await call('__rnDriver.errs(0)'), null, 1));
  else fail('commands: snap | press | type | submit | scroll | wait | link | routes | goto | anim | eval | errors | batch "step" ... | recipe <id>   (see --help)');
}

await connect().catch((e) => fail(e.message));
mark('connect+inject');
if (NOANIM && !(await call('!!__rnDriver.animOff'))) {
  const r = await call('__rnDriver.anim(true)');
  if (r.err) fail(r.err);
}
S = load();
try { await run(cmd, rest); } catch (e) { if (e instanceof Stop) process.exitCode = 2; else throw e; }
if (process.env.RN_DRIVER_TIMING) console.error('timing ms:', TM.map(([k, v]) => k + '=' + v).join(' '), 'total=' + Math.round(performance.now() - T0));
ws.close();
