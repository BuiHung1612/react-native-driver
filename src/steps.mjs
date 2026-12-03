// Pure helpers for batch steps and recipes (no device, no I/O) so they can be unit-tested.

export class StepError extends Error {}

export const words = (t) => [...t.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
export const unq = (t) => { const x = t.trim(), m = x.match(/^"([\s\S]*)"$/); return m ? m[1] : x; };

// One tokenizer for batch and recipe steps: `type "Email address" a b` keeps the quoted target whole.
export function splitStep(step) {
  const m = step.trim().match(/^(\S+)\s*([\s\S]*)$/);
  if (!m) throw new StepError('empty step');
  const c = m[1], tail = m[2];
  if (c === 'batch' || c === 'recipe') throw new StepError(`a step cannot be "${c}"`);
  if (c === 'type') { const t = tail.match(/^(?:"([^"]*)"|(\S+))\s*([\s\S]*)$/); return [c, t ? [t[1] ?? t[2], unq(t[3])] : []]; }
  if (c === 'scroll') return [c, words(tail)];
  return [c, tail ? [unq(tail)] : []];
}

export const slug = (r) => r.id || String(r.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const STEP_LIST = ['steps', 'setup', 'teardown'];

// Returns a list of problems (empty = valid).
export function validateRecipes(recipes) {
  const bad = [];
  if (!Array.isArray(recipes)) return ['recipes file must be a JSON array'];
  const ids = new Set();
  recipes.forEach((r, i) => {
    const at = `recipe #${i + 1}${r && r.id ? ` (${r.id})` : ''}`;
    if (!r || typeof r !== 'object') { bad.push(`${at}: not an object`); return; }
    const id = slug(r);
    if (!id) bad.push(`${at}: needs an id or a name`);
    else if (ids.has(id)) bad.push(`${at}: duplicate id "${id}"`);
    ids.add(id);
    for (const k of STEP_LIST) {
      if (r[k] === undefined && k !== 'steps') continue;
      if (!Array.isArray(r[k]) || (k === 'steps' && !r[k].length) || r[k].some((x) => typeof x !== 'string' || !x.trim())) bad.push(`${at}: "${k}" must be a${k === 'steps' ? ' non-empty' : ''} array of step strings`);
    }
    if (r.params !== undefined && (typeof r.params !== 'object' || Array.isArray(r.params) || r.params === null)) bad.push(`${at}: "params" must be an object of defaults`);
    else for (const [k, v] of Object.entries(r.params || {})) if (!/^\w+$/.test(k) || !(typeof v === 'string' || typeof v === 'number' || v === null)) bad.push(`${at}: param "${k}" must be a word with a string, number or null (required) default`);
    if (r.expect === undefined) bad.push(`${at}: needs "expect"`);
    else if (!expectParts(r.expect)) bad.push(`${at}: "expect" must be a string, an array of strings, or { has: [...], hasNot: [...] }`);
  });
  return bad;
}

// expect: "text" | ["a", "b"] | { has: [...], hasNot: [...] }  ->  { has: [...], hasNot: [...] } or null when malformed
export function expectParts(e) {
  const strs = (x) => Array.isArray(x) && x.every((y) => typeof y === 'string');
  if (typeof e === 'string') return { has: [e], hasNot: [] };
  if (strs(e)) return { has: e, hasNot: [] };
  if (e && typeof e === 'object' && !Array.isArray(e) && (e.has === undefined || strs(e.has)) && (e.hasNot === undefined || strs(e.hasNot)) && (e.has || e.hasNot)) return { has: e.has || [], hasNot: e.hasNot || [] };
  return null;
}

// Turns a recipe + given k=v params into concrete steps. Placeholders are substituted into the step text only after the
// repeat suffix is parsed from the template, so a parameter value can never add a repeat or change the command.
// Step prefixes: "?" = optional (a failure is ignored).
export function expandRecipe(r, given = {}) {
  const id = slug(r);
  const decl = r.params || {};
  for (const k of Object.keys(given)) if (!(k in decl)) throw new StepError(`recipe ${id} has no parameter "${k}" (it takes: ${Object.keys(decl).join(', ') || 'none'})`);
  const P = { ...decl, ...given };
  for (const [k, v] of Object.entries(P)) if (v === null || v === undefined) throw new StepError(`recipe ${id} needs ${k}=<value>`);
  const fill = (t) => t.replace(/\{\{(\w+)(?:-(\d+))?\}\}/g, (_, k, n) => {
    if (!(k in P)) throw new StepError(`recipe ${id} uses {{${k}}} but declares no such parameter`);
    const v = String(P[k]);
    if (/[\r\n]/.test(v)) throw new StepError(`recipe ${id}: parameter ${k} cannot contain a newline`);
    if (!n) return v;
    if (!/^-?\d+$/.test(v)) throw new StepError(`recipe ${id}: ${k} must be an integer, got "${v}"`);
    return String(Number(v) - Number(n));
  });
  const expand = (list) => (list || []).flatMap((raw) => {
    const optional = raw.trim().startsWith('?');
    const t = optional ? raw.trim().slice(1).trim() : raw;
    const m = t.match(/^(.*\S)\s+\*(\{\{\w+(?:-\d+)?\}\}|-?\d+)$/);
    let times = 1, body = t;
    if (m) {
      body = m[1];
      const n = fill(m[2]);
      if (!/^-?\d+$/.test(n) || Number(n) < 0 || Number(n) > 20) throw new StepError(`recipe ${id}: repeat count must be an integer 0-20, got "${n}"`);
      times = Number(n);
    }
    return Array(times).fill({ text: fill(body), optional });
  });
  const parts = expectParts(r.expect);
  if (!parts) throw new StepError(`recipe ${id}: malformed expect`);
  return { id, setup: expand(r.setup), steps: expand(r.steps), teardown: expand(r.teardown), expect: { has: parts.has.map(fill), hasNot: parts.hasNot.map(fill) } };
}

export function checkExpect(expect, output) {
  const missing = expect.has.filter((x) => !output.includes(x));
  const present = expect.hasNot.filter((x) => output.includes(x));
  return { ok: !missing.length && !present.length, missing, present };
}
