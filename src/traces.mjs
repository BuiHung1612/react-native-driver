// rn-driver traces <transcript.jsonl> [...] > recipes.draft.json
// Drafts recipes from agent session transcripts (Claude Code JSONL / stream-json). It reads the *results* of rn-driver
// commands, not the commands the agent typed: refs (@123) are already resolved to names there, and attempts that were
// refused (not found / ambiguous / covered / stale) leave no "ok ..." header, so they drop out (they are counted in
// _refused_attempts). Repeated steps are kept (collapse them by hand into `step *N`); detours are NOT pruned, because
// a back/cancel can follow a real change. These drafts are unverified: add an id, params, setup/teardown and a real
// `expect`, then run `rn-driver map --verify --allow-mutations`.
import fs from 'node:fs';

const q = (s) => (/\s/.test(s) ? `"${s}"` : s);
const redact = (t) => t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>');
const SECRET = /pass|pwd|otp|token|secret|\bpin\b|cvv|card|code/i;

export function fromHeader(l) {
  let m;
  if ((m = l.match(/^ok opened (\S+)/))) return `link ${m[1]}`;
  if ((m = l.match(/^ok goto (\w+)/))) return `goto ${m[1]}`;
  if ((m = l.match(/^ok press(?: \(real touch\))? @\d+ \w+ "(.*?)"(?: "(.*?)")?(?: ·| \()/))) return `press ${q(m[1])}`;
  if ((m = l.match(/^ok type @\d+ input "(.*?)".* → value="(.*)" ·/))) return `type ${q(m[1])} ${SECRET.test(m[1]) || m[2] === '***' ? '<redacted>' : redact(m[2])}`;
  if ((m = l.match(/^ok submit @\d+ input "(.*?)"/))) return `submit ${q(m[1])}`;
  return null;
}

export function draftsFrom(files, read = (f) => fs.readFileSync(f, 'utf8')) {
  const drafts = [];
  for (const file of files) {
    const steps = [];
    let route = null, refused = 0, changed = false;
    for (const line of read(file).split('\n')) {
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      const c = d.message && d.message.content;
      if (!Array.isArray(c)) continue;
      for (const x of c) {
        if (x.type !== 'tool_result') continue;
        const t = typeof x.content === 'string' ? x.content : (x.content || []).map((y) => y.text || '').join('\n');
        for (const l of t.split('\n')) {
          const h = l.replace(/^\[\d+\/\d+\] /, '');
          if (/^(not found|ambiguous|covered|off-screen|stale)\b/.test(h)) refused++;
          const s = fromHeader(h);
          const r = h.match(/route (\w+) → (\w+)/);
          if (r) { route = `${r[1]} → ${r[2]}`; changed = true; } else if (s) changed = false;
          if (s) steps.push(s);
        }
      }
    }
    if (steps.length) drafts.push({ id: file.replace(/^.*\//, '').replace(/\.jsonl$/, ''), name: 'TODO name', params: {}, steps, expect: changed && route ? route.split(' → ')[1] : 'TODO expect', _refused_attempts: refused, _source: file });
  }
  return drafts;
}

export async function main() {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('usage: rn-driver traces <transcript.jsonl> [...] > recipes.draft.json'); process.exit(2); }
  console.log(JSON.stringify(draftsFrom(files), null, 2));
}
