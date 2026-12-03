// Ref (@N) bookkeeping, pure so it can be tested. A ref names one control (fingerprint + ordinal) in one app session.
// Numbers only ever grow: after an app reload an old @3 must be "stale", never a different button.

export const fresh = () => ({ rev: 0, next: 0, byKey: {}, refs: {}, keys: '', sid: null });

export function assign(S, scan) {
  if (scan.sid && S.sid !== scan.sid) { S.byKey = {}; S.refs = {}; S.keys = ''; S.rev++; S.sid = scan.sid; }
  const refs = {};
  for (const it of scan.items) {
    const key = it.fp + '#' + it.ord;
    if (!S.byKey[key]) S.byKey[key] = ++S.next;
    it.ref = S.byKey[key];
    refs[it.ref] = { fp: it.fp, ord: it.ord };
  }
  const keys = scan.route + '|' + scan.items.map((i) => i.ref).join(',');
  if (keys !== S.keys) { S.rev++; S.keys = keys; }
  S.refs = refs;
  const live = new Set(scan.items.map((i) => i.fp + '#' + i.ord));
  for (const k of Object.keys(S.byKey)) if (!live.has(k)) delete S.byKey[k];
  return S;
}
