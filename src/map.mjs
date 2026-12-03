// rn-driver map: generates an agent map (markdown): the screens you allow, the controls each exposes, and the recipes.
//   rn-driver map --routes=Home,Shop,Settings [--scheme=myapp] [--out=docs/agent-map.generated.md]
//   rn-driver map ... --verify --allow-mutations      also run every recipe (they change app data: use a test account)
// The crawl only opens screens (deep link or route name) and reads them; it never presses anything. It fails closed:
// if a screen cannot be read or the app raises a JS error, nothing is written and the exit code is 1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { validateRecipes, slug } from './steps.mjs';

// ---------- pure helpers (tested without a device) ----------
export function linksFromSource(src) {
  const start = src.indexOf('screens:');
  const block = start >= 0 ? src.slice(start) : src;
  const out = [];
  for (const m of block.matchAll(/(\w+):\s*\{\s*path:\s*'([\w-]+)',\s*screens:\s*\{([^}]*)\}/g))
    for (const s of m[3].matchAll(/(\w+):\s*'([\w-]+)'/g)) out.push({ screen: s[1], path: `${m[2]}/${s[2]}` });
  const flat = block.replace(/(\w+):\s*\{\s*path:[^}]*\{[^}]*\}\s*,?\s*\}/g, '');
  for (const m of flat.matchAll(/^\s+(\w+):\s*'([^':]+)',?$/gm)) if (m[1] !== 'initialRouteName') out.push({ screen: m[1], path: m[2] });
  return out;
}

export function parseScreen(text) {
  // Only the header line ("ok ... · route X" / "screen · rev N · route X"): screen text can contain the word "route" too.
  const route = ((text.split('\n')[0] || '').match(/· route (\S+)/) || [])[1] || null;
  const items = [];
  for (const l of text.split('\n')) {
    const m = l.match(/^@\d+ (\w+) "(.*?)"(?: "(.*?)")?(.*)$/);
    if (!m) continue;
    items.push({ kind: m[1], name: m[2], extra: m[3], notTouchable: /\(not touchable|\(no geometry/.test(m[4]), covered: /\(covered by/.test(m[4]), disabled: /\(disabled\)/.test(m[4]) });
  }
  return { route, items };
}

export const redactText = (t) => t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>').replace(/\b\d{7,}\b/g, '<digits>');

export function describeItems(items, cap = 30) {
  const long = items.filter((i) => i.name.length > 60);
  const seen = new Set(), out = [];
  for (const i of items) {
    if (i.name.length > 60 || seen.has(i.kind + i.name)) continue;
    seen.add(i.kind + i.name);
    out.push(`\`${i.kind === 'button' ? '' : i.kind + ' '}${i.name}\`${i.disabled ? ' (disabled)' : ''}${i.notTouchable ? ' (not touchable)' : ''}${i.covered ? ' (covered)' : ''}`);
  }
  return { list: out.slice(0, cap).join(', '), more: Math.max(0, out.length - cap), longLabels: long.length, longExamples: long.slice(0, 3).map((i) => i.name.slice(0, 40) + '…') };
}

export function effectsOf(out) {
  const lines = out.split('\n'), res = [];
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^\[(\d+)\/\d+\] (.*)$/);
    if (!h || !/^\??\s*(press|submit|type)\b/.test(h[2])) continue;
    const ok = lines[i + 1] || '';
    const route = (ok.match(/route (\w+ → \w+)/) || [])[1];
    let eff = '';
    for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) { if (/^\[\d+\//.test(lines[j]) && j > i) break; const e = lines[j].match(/^ {2}effect: (.*)$/); if (e) eff = e[1]; }
    res.push(`- \`${h[2]}\` → ${[route && `route ${route}`, eff].filter(Boolean).join('; ') || 'no visible change'}`);
  }
  return res.length ? res.join('\n') + '\n' : '';
}

// ---------- CLI ----------
export async function main() {
  const argv = process.argv.slice(2);
  const opt = (n) => { const a = argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : ''; };
  const has = (n) => argv.includes(`--${n}`);
  const all = (n) => argv.filter((x) => x.startsWith(`--${n}=`)).map((x) => x.slice(n.length + 3));
  const ROOT = process.cwd();
  const DRIVER = fileURLToPath(new URL('../bin/rn-driver.mjs', import.meta.url));
  const OUT = path.resolve(ROOT, opt('out') || 'docs/agent-map.generated.md');
  const SCHEME = opt('scheme');
  const LINKING = path.resolve(ROOT, opt('linking') || 'src/navigation/linking.ts');
  const ROUTES = opt('routes').split(',').filter(Boolean);
  const VERIFY = has('verify');
  const REDACT = !has('no-redact');
  const RECIPES = path.resolve(ROOT, opt('recipes') || (fs.existsSync(path.join(ROOT, 'docs/agent-recipes.json')) ? 'docs/agent-recipes.json' : 'agent-recipes.json'));
  const pass = ['port', 'app'].flatMap((n) => (opt(n) ? [`--${n}`, opt(n)] : [])).concat(has('no-anim') ? ['--no-anim'] : []);
  const die = (m, code = 1) => { console.error(m); process.exit(code); };

  if (has('help') || has('h')) die('usage: rn-driver map --routes=A,B [--scheme=myapp] [--linking=src/navigation/linking.ts] [--link=Screen=path ...] [--out=file] [--recipes=file] [--port=n] [--app=text] [--no-anim] [--no-redact] [--loose-routes] [--verify --allow-mutations]', 0);
  if (VERIFY && !has('allow-mutations')) die('--verify runs recipes that change app data (cart, orders, settings). Re-run with --verify --allow-mutations on a test account.', 2);

  let unreadable = 0;
  const rn = (...a) => {
    const r = spawnSync(process.execPath, [DRIVER, ...a, ...pass], { encoding: 'utf8', cwd: ROOT, timeout: 120000 });
    return { out: r.stdout || '', err: r.stderr || '', ok: r.status === 0 };
  };

  // 1. which screens (explicit allowlist only: opening a screen can run mount effects, or crash when it needs params)
  const useLinks = !!SCHEME && fs.existsSync(LINKING) && !has('runtime');
  let known = [];
  if (useLinks) known = linksFromSource(fs.readFileSync(LINKING, 'utf8'));
  else {
    const r = rn('routes');
    if (!r.ok) die(`cannot read the route list: ${r.err.trim() || r.out.trim()}`);
    known = [...new Set(r.out.split('\n').map((l) => l.match(/^\w+ \[focused: \w+\] (.*)$/)).filter(Boolean).flatMap((m) => m[1].split(', ')))].map((screen) => ({ screen }));
  }
  for (const x of all('link')) { const i = x.indexOf('='); if (i > 0 && i < x.length - 1) known.push({ screen: x.slice(0, i), path: x.slice(i + 1) }); }
  if (!ROUTES.length) die(`Pass the screens to crawl: --routes=A,B. Opening a screen can have side effects or crash when it needs params, so none is crawled by default.\nFound ${known.length} screen(s): ${[...new Set(known.map((k) => k.screen))].join(', ') || '(none)'}`, 2);
  const links = ROUTES.map((name) => known.find((k) => k.screen === name) || die(`unknown screen "${name}". Known: ${known.map((k) => k.screen).join(', ')}`, 2));

  // 2. crawl
  let sha = ''; try { sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a git checkout */ }
  const errCount = () => { const r = rn('errors'); try { const n = JSON.parse(r.out).length; if (Number.isFinite(n)) return n; } catch { /* fall through */ } die('cannot read the app error list; aborting without writing the map.'); };
  const md1 = (t) => String(t).replace(/[`\r\n]+/g, ' ');
  const san = (t) => md1(REDACT ? redactText(t) : t);
  let md = `# Agent map (generated)\n\nGenerated by \`rn-driver map\`${sha ? ` from commit \`${sha}\`` : ''}. Do not edit by hand; edit the recipes file and regenerate.\nControls were read on a dev build${REDACT ? ' (emails and long digit strings redacted)' : ''}. Names are what \`rn-driver press "<name>"\` accepts. Lists are capped; long labels (cards, rows) are only counted.\nCrawled screens: ${links.map((l) => l.screen).join(', ')}.\n\n## Screens\n\n`;
  const start = rn('snap');
  const home = parseScreen(start.out).route;
  for (const l of links) {
    const before = errCount();
    let viaLink = !!(l.path && SCHEME);
    let r = viaLink ? rn('link', `${SCHEME}://${l.path}`) : rn('goto', l.screen);
    let { route, items } = parseScreen(r.out);
    // The route that opened must be the screen we asked for (linking keys are route names); a wrong path would otherwise be mapped as the previous screen.
    if (viaLink && route !== l.screen && !has('loose-routes')) { r = rn('goto', l.screen); ({ route, items } = parseScreen(r.out)); viaLink = false; }
    if (!has('loose-routes') && r.ok && route && route !== l.screen) { unreadable++; console.error(`opened route "${route}" instead of "${l.screen}" (wrong link path, or the screen needs params); not mapped.`); continue; }
    if (!r.ok || !route) { unreadable++; console.error(`could not read screen "${l.screen}": ${(r.err || r.out).trim().split('\n')[0]}`); continue; }
    if (errCount() > before) die(`"${l.screen}" raised a JS error when opened (it probably needs params or state). The app may be on an error screen: restart it, remove "${l.screen}" from --routes and re-run. Nothing was written.`);
    const d = describeItems(items);
    md += `### ${l.screen}\n- ${viaLink ? `link: \`${SCHEME}://${l.path}\`` : `goto: \`goto ${l.screen}\``} (route \`${route}\`)\n- controls: ${san(d.list) || '(none found)'}${d.more ? ` (+${d.more} more)` : ''}\n${d.longLabels ? `- long-label controls (cards, rows): ${d.longLabels}, e.g. ${d.longExamples.map((x) => '`' + san(x) + '`').join(', ')}\n` : ''}\n`;
  }
  if (home) rn('goto', home);
  if (unreadable) die(`${unreadable} screen(s) could not be read; nothing was written.`);

  // 3. recipes
  let recipes = [];
  if (fs.existsSync(RECIPES)) {
    try { recipes = JSON.parse(fs.readFileSync(RECIPES, 'utf8')); } catch (e) { die(`cannot read ${RECIPES}: ${e.message}`); }
    const bad = validateRecipes(recipes);
    if (bad.length) die(`${RECIPES} is invalid:\n  ${bad.join('\n  ')}`);
  }
  md += `## Recipes\n\nRun one with \`rn-driver recipe <id> [param=value ...]\` (\`recipe list\` shows them). It runs setup, the steps, checks the expected text and runs teardown; on a failure it names the step.\n\n`;
  let failed = 0;
  for (const r of recipes) {
    const id = slug(r);
    const ps = Object.entries(r.params || {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ');
    let status = '', effects = '';
    if (VERIFY) {
      const res = rn('recipe', id, '--recipes', RECIPES);
      effects = effectsOf(res.out);
      const ok = res.out.split('\n').some((l) => l.startsWith(`recipe ${id}: ok`));
      status = ok ? ' (verified)' : ' (VERIFY FAILED)';
      if (!ok) { failed++; console.error(`recipe "${id}" failed:\n${res.out.split('\n').filter((l) => !/^@/.test(l)).slice(-14).join('\n')}`); }
    }
    const ex = typeof r.expect === 'string' ? `\`${r.expect}\`` : '`' + JSON.stringify(r.expect) + '`';
    md += `### ${id}: ${r.name || id}${status}\n${r.note ? r.note + '\n' : ''}\`recipe ${id}${ps ? ' ' + ps : ''}\`\n\n${r.setup ? `Setup: ${r.setup.map((x) => `\`${x}\``).join(' → ')}\n` : ''}Steps: ${r.steps.map((x) => `\`${x}\``).join(' → ')}\nExpect: ${ex}\n${r.teardown ? `Teardown: ${r.teardown.map((x) => `\`${x}\``).join(' → ')}\n` : ''}${effects ? `Observed effects (from the last verify run):\n${san(effects)}` : ''}\n`;
  }
  const tmp = `${OUT}.tmp`;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(tmp, md);
  fs.renameSync(tmp, OUT);
  console.log(`wrote ${OUT} (${md.length} chars, ${links.length} screens, ${recipes.length} recipes${VERIFY ? `, ${failed} failed` : ''})`);
  process.exit(failed ? 1 : 0);
}
