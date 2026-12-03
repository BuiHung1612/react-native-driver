// Code that runs INSIDE the app: it is stringified and evaluated over CDP, so it must stay self-contained (no imports, no closures over module scope).
export function install() {
  const g = globalThis;
  const hk = g.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (!hk || typeof hk.getFiberRoots !== 'function' || !hk.renderers) return 'ERR: React DevTools hook not found (release build, or not a dev bundle). rn-driver only works on dev builds.';
  const A = (g.__rnDriver = g.__rnDriver || { pending: 0, commit: Date.now(), net: 0, errors: [], patched: false });
  A.sid = A.sid || Math.random().toString(36).slice(2);
  const SKIP = /^(Animated|Touchable|Pressab|RCT|RNS|Unimplemented)|^(View|Text|Image|Svg|G|Path|Circle|Rect|Line|Defs|ClipPath|Mask|Stop|Pressable|Anonymous|Memo|ForwardRef|Fragment|Context|Provider|Consumer|Suspense|Root|Host|Wrapper|Slot|Portal)$/;
  if (!A.patched) {
    A.patched = true;
    const hook = g.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    const oc = hook.onCommitFiberRoot;
    hook.onCommitFiberRoot = function () { A.commit = Date.now(); return oc && oc.apply(this, arguments); };
    const X = g.XMLHttpRequest.prototype;
    const os = X.send;
    const oo = X.open;
    X.open = function (m, u) { this.__rn = m + ' ' + String(u).replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''); return oo.apply(this, arguments); };
    A.inflight = new Map();
    X.send = function () {
      const t = Date.now(), self = this;
      let done = false;
      const fin = () => { if (done) return; done = true; A.pending = Math.max(0, A.pending - 1); A.net = Date.now(); A.inflight.delete(self); A.log = (A.log || []).concat([[self.__rn, t, Date.now()]]).slice(-40); };
      A.pending++; A.net = t;
      A.inflight.set(self, [self.__rn, t]);
      self.addEventListener('loadend', fin, { once: true });
      try { return os.apply(this, arguments); } catch (e) { fin(); throw e; }
    };
    const ce = console.error;
    console.error = function () { if (A.errors.length > 200) A.errors.shift(); A.errors.push({ t: Date.now(), msg: Array.prototype.map.call(arguments, (a) => String((a && a.message) || a)).join(' ').slice(0, 300) }); return ce.apply(console, arguments); };
    if (g.ErrorUtils) {
      const prev = g.ErrorUtils.getGlobalHandler();
      g.ErrorUtils.setGlobalHandler((e, fatal) => { if (A.errors.length > 200) A.errors.shift(); A.errors.push({ t: Date.now(), msg: (fatal ? 'FATAL ' : '') + String((e && e.message) || e).slice(0, 300) }); prev(e, fatal); });
    }
  }
  const nameOf = (f) => {
    const t = f.type;
    if (typeof t === 'string') return t;
    return (t && (t.displayName || t.name || (t.render && (t.render.displayName || t.render.name)) || (t.type && (t.type.displayName || t.type.name)))) || null;
  };
  const describe = (f) => {
    let text = '', icon = null, n = 0;
    const s = [f.child];
    while (s.length && n++ < 300) {
      const x = s.pop();
      if (!x) continue;
      if (x.sibling) s.push(x.sibling);
      if (x.tag === 6) { if (typeof x.memoizedProps === 'string') text += x.memoizedProps + ' '; }
      else {
        if (!icon && x.tag !== 5) { const nm = nameOf(x); if (nm && !SKIP.test(nm)) icon = nm; }
        if (x.child) s.push(x.child);
      }
    }
    return { text: text.trim().replace(/\s+/g, ' ').slice(0, 130), icon };
  };
  let ALL = false;
  const rects = new Map();
  const rectOf = (hf) => {
    if (!hf) return null;
    if (rects.has(hf)) return rects.get(hf);
    let r = null;
    try { const pi = hf.stateNode && hf.stateNode.canonical && hf.stateNode.canonical.publicInstance; if (pi && pi.getBoundingClientRect) r = pi.getBoundingClientRect(); } catch (e) { /* node detached */ }
    rects.set(hf, r);
    return r;
  };
  // iOS names the content view (RCTScrollContentView); Android does not, so fall back to the first host view inside the scroll view.
  const contentHost = (h) => { const q = [h.child]; let first = null, n = 0; while (q.length && n++ < 60) { const x = q.shift(); if (!x) continue; if (x.sibling) q.push(x.sibling); if (x.tag === 5) { if (/ScrollContentView/.test(String(x.type))) return x; first = first || x; } if (x.child) q.push(x.child); } return first; };
  const firstHost = (f) => { let x = f.child; while (x && x.tag !== 5) x = x.child; return x; };
  const flat = (st) => (Array.isArray(st) ? st.reduce((a, x) => Object.assign(a, flat(x)), {}) : st && typeof st === 'object' ? st : {});
  const clear = (c) => c == null || c === 'transparent' || c === 0 || (typeof c === 'string' && (/^rgba\(.*,\s*0(\.0+)?\)$/.test(c) || /^#[0-9a-fA-F]{6}00$/.test(c)));
  const viaOf = (f) => { let x = f, n = 0; while (x && n++ < 14) { const nm = x.tag !== 5 && nameOf(x); if (nm && !SKIP.test(nm)) return nm; x = x.return; } return 'overlay'; };
  const isDesc = (b, f) => { for (let x = b, n = 0; x && n < 80; x = x.return, n++) if (x === f || x === f.alternate) return true; return false; };
  // The app root is the one that holds a navigator; other roots (LogBox, dev overlays) come first on some builds.
  const rootFiber = () => {
    const h = g.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    const roots = [];
    for (const rid of h.renderers.keys()) for (const r of h.getFiberRoots(rid)) roots.push(r.current);
    for (const r of roots) {
      const q = [r];
      for (let n = 0; q.length && n < 6000; n++) {
        const f = q.pop();
        if (f.sibling) q.push(f.sibling);
        const p = f.memoizedProps;
        if (p && typeof p === 'object' && p.navigation && p.route) return r;
        if (f.child) q.push(f.child);
      }
    }
    return roots[0];
  };
  const collect = () => {
    rects.clear();
    const rootF = rootFiber();
    const items = [], texts = [], blockers = [], scrolls = [], seen = new Map(), ords = {}, byF = new Map(), hids = new Map();
    let route = null, routeDepth = -1, vw = 0, vh = 0, order = 0;
    const inRect = (cx, cy, q) => cx >= q.x && cx <= q.x + q.width && cy >= q.y && cy <= q.y + q.height;
    const inView = (r, clips) => !!r && (!vw || (r.width > 0 && r.height > 0 && r.x + r.width / 2 >= 0 && r.x + r.width / 2 <= vw && r.y + r.height / 2 >= 0 && r.y + r.height / 2 <= vh)) && (!clips || clips.every((q) => inRect(r.x + r.width / 2, r.y + r.height / 2, q)));
    const npMap = new Map();
    const pathOf = new Map();
    const st = [[rootF, true, false, 0, null, false, [], false, []]];
    while (st.length) {
      const [f, foc, inP, d, hf, np, path, dis, clips] = st.pop();
      order++;
      if (f.sibling) st.push([f.sibling, foc, inP, d, hf, np, path, dis, clips]);
      const p = f.memoizedProps;
      if (f.tag === 6) { if (foc && typeof p === 'string' && p.trim() && (!rectOf(hf) || inView(rectOf(hf), clips))) texts.push(p.trim().replace(/\s+/g, ' ')); continue; }
      if (f.tag === 5 && !vw) { const r0 = rectOf(f); if (r0 && r0.width > 0) { vw = r0.width; vh = r0.height; } }
      let cf = foc, ip = inP, cnp = np, cpath = path, cdis = dis, ccl = clips;
      if (p && typeof p === 'object') {
        const nav = p.navigation;
        if (nav && p.route && typeof nav.isFocused === 'function') {
          try { cf = foc && nav.isFocused(); } catch (e) { /* navigator mid-teardown */ }
          if (cf && d > routeDepth && p.route.name) { route = p.route.name; routeDepth = d; }
        }
        if (p.disabled === true || (p.accessibilityState && p.accessibilityState.disabled === true)) cdis = true;
        if (!A.qc && p.client && typeof p.client.isFetching === 'function') A.qc = p.client;
        if (f.tag === 5) {
          const sty = flat(p.style);
          cpath = path.concat([[typeof sty.zIndex === 'number' ? sty.zIndex : 0, order]]);
          pathOf.set(f, cpath);
          const pe = p.pointerEvents || sty.pointerEvents;
          if (pe === 'none' || pe === 'box-only' || sty.display === 'none') cnp = true;
          npMap.set(f, cnp);
          if (pe !== 'none' && sty.display !== 'none' && cf && !np && pe !== 'box-none' && !/^RNS/.test(String(f.type))) {
            const handlers = typeof p.onStartShouldSetResponder === 'function' || typeof p.onResponderGrant === 'function' || typeof p.onClick === 'function';
            if (handlers || !clear(sty.backgroundColor)) { const r = rectOf(f); if (r && r.width > 0 && r.height > 0) blockers.push({ f, r, path: cpath }); }
          }
        }
        if (cf && f.tag !== 5) {
          const nm0 = nameOf(f);
          if (nm0 === 'ScrollView') {
            const host = firstHost(f);
            if (host && !scrolls.some((x) => x.host === host)) {
              const ch = contentHost(host), r = rectOf(host), c = ch && rectOf(ch);
              if (r && c) scrolls.push({ host, horiz: !!p.horizontal, r, c });
            }
            const hr = host && rectOf(host);
            if (hr && hr.width > 0 && hr.height > 0) ccl = clips.concat([hr]);
          }
          let kind = null, fn = null;
          if (typeof p.onChangeText === 'function') { kind = 'input'; fn = p.onChangeText; }
          else if (typeof p.onValueChange === 'function' && typeof p.value === 'boolean') { kind = 'switch'; fn = p.onValueChange; }
          else if (typeof p.onPress === 'function') { kind = 'button'; fn = p.onPress; }
          const wrapper = kind && (seen.get(fn) || []).find((a) => isDesc(f, a));
          if (wrapper && (p.disabled || (p.accessibilityState && p.accessibilityState.disabled))) { const w = byF.get(wrapper); if (w) w.disabled = true; }
          if (kind && !wrapper) {
            seen.set(fn, (seen.get(fn) || []).concat([f]));
            if (!hids.has(fn)) hids.set(fn, hids.size + 1);
            const nm = nm0 || '?';
            const dsc = describe(f);
            const label = (kind === 'input' ? p.placeholder : null) || p.accessibilityLabel || p['aria-label'] || '';
            const id = p.testID || p.nativeID || '';
            const disabled = !!(p.disabled || (p.accessibilityState && p.accessibilityState.disabled) || p.editable === false || cdis);
            const value = kind === 'input' ? (p.secureTextEntry ? '***' : String(p.value == null ? (p.defaultValue || '') : p.value).slice(0, 40)) : kind === 'switch' ? p.value : undefined;
            const fp = [kind, nm, id, label, dsc.text, dsc.icon].join('|');
            const r = rectOf(firstHost(f));
            const item = { kind, nm, id, label, text: dsc.text, icon: dsc.icon, disabled, value, fp, f, order, np, h: hids.get(fn), vis: inView(r, clips), own: p.pointerEvents, at: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null };
            items.push(item);
            byF.set(f, item);
            ip = true;
          }
        }
      }
      if (f.child) st.push([f.child, cf, ip, d + 1, f.tag === 5 ? f : hf, cnp, cpath, cdis, ccl]);
    }
    const above = (a, b) => {
      for (let i = 0; i < a.length && i < b.length; i++) {
        if (a[i][1] === b[i][1]) continue;
        return a[i][0] !== b[i][0] ? a[i][0] > b[i][0] : a[i][1] > b[i][1];
      }
      return false;
    };
    // A composite that wraps another handler on the same box (Button around TouchableOpacity): the inner one receives the touch, keep it.
    const shown = (i) => i.label || i.text || i.icon || i.id || '';
    const sameBox = (a, b) => a.kind === b.kind && shown(a) === shown(b) && a.at && b.at && a.at.join() === b.at.join();
    for (let i = items.length - 1; i >= 0; i--) {
      const a = items[i];
      if (items.some((b) => b !== a && sameBox(a, b) && b.order > a.order && isDesc(b.f, a.f))) items.splice(i, 1);
    }
    for (const it of items) {
      const hostF = firstHost(it.f);
      it.path = hostF ? pathOf.get(hostF) : null;
      it.fp = route + '|' + it.fp;
      it.ord = (ords[it.fp] = (ords[it.fp] || 0) + 1) - 1;
      if (it.np || (hostF && npMap.get(hostF)) || it.own === 'none' || it.own === 'box-only') it.np = true;
      if (it.np) { it.covered = 'not touchable (pointerEvents/display)'; continue; }
      if (!it.at) { it.covered = 'no geometry'; continue; }
      const cx = it.at[0] + it.at[2] / 2, cy = it.at[1] + it.at[3] / 2;
      for (let i = blockers.length - 1; i >= 0; i--) {
        const b = blockers[i];
        if (it.path && above(b.path, it.path) && cx >= b.r.x && cx <= b.r.x + b.r.width && cy >= b.r.y && cy <= b.r.y + b.r.height && !isDesc(b.f, it.f) && scrolls.every((x) => !isDesc(b.f, x.host) || (cx >= x.r.x && cx <= x.r.x + x.r.width && cy >= x.r.y && cy <= x.r.y + x.r.height))) { it.covered = viaOf(b.f); break; }
      }
    }
    items.forEach((i) => { delete i.path; delete i.own; });
    return { route, items: ALL ? items : items.filter((i) => i.vis), hidden: items.filter((i) => !i.vis).length, texts, scrolls, vw, vh };
  };
  const idle = () => ({ now: Date.now(), commit: A.commit, net: A.net, pending: A.pending, f: A.qc ? A.qc.isFetching() : 0, m: A.qc ? A.qc.isMutating() : 0 });
  // iOS shows permission alerts over the app and the app goes "inactive" while one is up (outside the React tree, so we cannot see it).
  const appState = () => {
    if (A.as === undefined) {
      A.as = null;
      const mods = g.__r && g.__r.getModules && g.__r.getModules();
      if (mods) for (const m of mods instanceof Map ? mods.values() : Object.values(mods)) {
        const e = m && m.isInitialized && m.publicModule && m.publicModule.exports;
        let as = null;
        try { as = e && typeof e === 'object' && e.AppState; } catch (err) { /* lazy getter threw */ }
        if (as && typeof as.currentState === 'string') { A.as = as; break; }
      }
    }
    return A.as ? A.as.currentState : null;
  };
  A.scan = (all) => {
    ALL = !!all;
    const c = collect();
    return JSON.stringify({ route: c.route, sid: A.sid, app: appState(), hidden: c.hidden, texts: c.texts.slice(0, 300), items: c.items.map(({ f, ...r }) => r), idle: idle() });
  };
  // Android's host public instance may lack scrollTo; the ScrollView component instance above it has it.
  const scrollHost = (host, o) => {
    const pub = host.stateNode && host.stateNode.canonical && host.stateNode.canonical.publicInstance;
    if (pub && typeof pub.scrollTo === 'function') return pub.scrollTo(o);
    for (let f = host.return; f; f = f.return) {
      const n = f.stateNode;
      if (n && typeof n.scrollTo === 'function') return n.scrollTo(o);
    }
    throw new Error('no scrollTo on this scroll view');
  };
  A.scroll = (dir, idx) => {
    ALL = true;
    const c = collect();
    const horiz = dir === 'left' || dir === 'right';
    const area = (s) => Math.max(0, Math.min(s.r.x + s.r.width, c.vw) - Math.max(s.r.x, 0)) * Math.max(0, Math.min(s.r.y + s.r.height, c.vh) - Math.max(s.r.y, 0));
    const cand = c.scrolls.filter((x) => x.horiz === horiz && area(x) > 0).sort((a, b) => area(b) - area(a));
    const x = cand[idx || 0];
    if (!x) return JSON.stringify({ err: 'no ' + (horiz ? 'horizontal' : 'vertical') + ' scroll view on screen' });
    const vlen = horiz ? x.r.width : x.r.height, clen = horiz ? x.c.width : x.c.height;
    const off = horiz ? x.r.x - x.c.x : x.r.y - x.c.y, max = Math.max(0, clen - vlen);
    const sign = dir === 'down' || dir === 'right' ? 1 : -1;
    const target = dir === 'top' ? 0 : dir === 'bottom' ? max : Math.min(max, Math.max(0, off + sign * 0.8 * vlen));
    const t0 = Date.now();
    try { scrollHost(x.host, horiz ? { x: target, animated: false } : { y: target, animated: false }); }
    catch (e) { return JSON.stringify({ err: 'scrollTo failed: ' + ((e && e.message) || e) }); }
    return JSON.stringify({ ok: true, t0, from: Math.round(off), to: Math.round(target), max: Math.round(max), n: cand.length });
  };
  A.anim = (off) => {
    const mods = g.__r && g.__r.getModules && g.__r.getModules();
    if (!mods) return JSON.stringify({ err: 'metro module registry not available (needs a dev bundle)' });
    const res = { animated: 0, layout: 0, reanimated: 0 };
    for (const m of mods instanceof Map ? mods.values() : Object.values(mods)) {
      const e = m && m.isInitialized && m.publicModule && m.publicModule.exports;
      if (!e || (typeof e !== 'object' && typeof e !== 'function')) continue;
      for (const o of [e, e.default]) {
        if (!o || (typeof o !== 'object' && typeof o !== 'function')) continue;
        if (typeof o.timing === 'function' && typeof o.spring === 'function' && typeof o.decay === 'function' && typeof o.parallel === 'function') {
          o.__t0 = o.__t0 || o.timing; o.__s0 = o.__s0 || o.spring;
          if (off) {
            const ot = o.__t0;
            o.timing = (v, c) => ot(v, Object.assign({}, c, { duration: 0, delay: 0 }));
            o.spring = (v, c) => ot(v, Object.assign({}, c, { duration: 0, delay: 0 }));
          } else { o.timing = o.__t0; o.spring = o.__s0; }
          res.animated++;
        }
        if (typeof o.configureNext === 'function' && o.Presets) {
          o.__c0 = o.__c0 || o.configureNext;
          o.configureNext = off ? () => {} : o.__c0;
          res.layout++;
        }
      }
      const rm = e.ReducedMotionManager;
      if (rm && typeof rm.setEnabled === 'function') { try { rm.setEnabled(!!off); res.reanimated++; } catch (err) { /* worklet runtime not ready */ } }
    }
    A.animOff = !!off;
    return JSON.stringify(res);
  };
  const navs = () => {
    const res = new Map();
    const st = [rootFiber()];
    while (st.length) {
      const f = st.pop();
      if (f.sibling) st.push(f.sibling);
      const p = f.memoizedProps;
      if (p && typeof p === 'object' && p.navigation && p.route && typeof p.navigation.getState === 'function') {
        try { const s = p.navigation.getState(); if (s && s.routeNames && !res.has(s.key)) res.set(s.key, { s, nav: p.navigation }); } catch (e) { /* navigator mid-teardown */ }
      }
      if (f.child) st.push(f.child);
    }
    return [...res.values()];
  };
  A.routes = () => JSON.stringify(navs().map(({ s }) => ({ key: s.key, type: s.type, names: s.routeNames, focused: s.routes[s.index] && s.routes[s.index].name })));
  A.goto = (name) => {
    const n = navs().find(({ s }) => s.routeNames.includes(name));
    if (!n) return JSON.stringify({ err: `no mounted navigator has a route "${name}". Run: routes` });
    const t0 = Date.now();
    try { n.nav.navigate(name); } catch (e) { return JSON.stringify({ err: 'navigate failed: ' + ((e && e.message) || e) }); }
    return JSON.stringify({ ok: true, t0 });
  };
  // Deliver a URL the way the OS would, without the OS: no "Open in <app>?" system prompt, works on iOS and Android.
  A.openUrl = (url) => {
    const mods = g.__r && g.__r.getModules && g.__r.getModules();
    if (!mods) return JSON.stringify({ err: 'metro module registry not available (needs a dev bundle)' });
    for (const m of mods instanceof Map ? mods.values() : Object.values(mods)) {
      const e = m && m.isInitialized && m.publicModule && m.publicModule.exports;
      let em = null;
      try { em = e && typeof e === 'object' && e.DeviceEventEmitter; } catch (err) { /* lazy getter threw */ }
      if (em && typeof em.emit === 'function') { const t0 = Date.now(); em.emit('url', { url }); return JSON.stringify({ ok: true, t0 }); }
    }
    return JSON.stringify({ err: 'DeviceEventEmitter not found' });
  };
  A.idle = () => JSON.stringify(idle());
  A.errs = (since) => JSON.stringify(A.errors.filter((e) => e.t >= since));
  A.reveal = (fp, ord) => {
    ALL = true;
    const c = collect();
    const it = c.items.filter((i) => i.fp === fp)[ord];
    if (!it) return JSON.stringify({ err: 'stale' });
    if (it.vis) return JSON.stringify({ ok: true, moved: false });
    if (!it.at) return JSON.stringify({ err: 'no geometry for this item' });
    const hostF = firstHost(it.f);
    const sv = c.scrolls.filter((x) => hostF && isDesc(hostF, x.host)).pop();
    if (!sv) return JSON.stringify({ err: 'off-screen and not inside a scroll view' });
    const horiz = sv.horiz, vlen = horiz ? sv.r.width : sv.r.height, clen = horiz ? sv.c.width : sv.c.height;
    const off = horiz ? sv.r.x - sv.c.x : sv.r.y - sv.c.y, max = Math.max(0, clen - vlen);
    const ic = horiz ? it.at[0] + it.at[2] / 2 : it.at[1] + it.at[3] / 2, vc = horiz ? sv.r.x + sv.r.width / 2 : sv.r.y + sv.r.height / 2;
    const target = Math.min(max, Math.max(0, off + ic - vc));
    const t0 = Date.now();
    try { scrollHost(sv.host, horiz ? { x: target, animated: false } : { y: target, animated: false }); }
    catch (e) { return JSON.stringify({ err: 'scrollTo failed: ' + ((e && e.message) || e) }); }
    return JSON.stringify({ ok: true, moved: true, t0 });
  };
  A.act = (fp, ord, op, arg, at, force) => {
    ALL = true;
    const m = collect().items.filter((i) => i.fp === fp);
    const it = m[ord];
    if (!it) return JSON.stringify({ err: 'stale' });
    if (it.disabled) return JSON.stringify({ err: 'disabled' });
    if (!force && it.covered) return JSON.stringify({ err: `not touchable now (${it.covered}); the screen changed since the scan` });
    if (!force && !it.vis) return JSON.stringify({ err: 'off-screen now; the screen changed since the scan' });
    if (at && it.at && Math.abs(it.at[0] - at[0]) + Math.abs(it.at[1] - at[1]) > 4) return JSON.stringify({ err: 'moved since the scan (a list reordered or scrolled); nothing was pressed' });
    const p = it.f.memoizedProps;
    const t0 = Date.now();
    let called = false;
    const track = (ret) => {
      if (ret && typeof ret.then === 'function') {
        A.pending++; A.net = Date.now();
        const done = () => { A.pending = Math.max(0, A.pending - 1); A.net = Date.now(); };
        ret.then(done, (e) => { A.errors.push({ t: Date.now(), msg: 'async handler rejected: ' + String((e && e.message) || e).slice(0, 300) }); done(); });
      }
    };
    const evt = { nativeEvent: { pageX: 0, pageY: 0, locationX: 0, locationY: 0, timestamp: t0, text: arg }, persist() {}, preventDefault() {}, stopPropagation() {}, type: 'press' };
    try {
      if (op === 'press') { if (it.kind === 'switch') { called = true; track(p.onValueChange(!p.value)); } else if (it.kind === 'button') { called = true; track(p.onPress(evt)); } else return JSON.stringify({ err: 'not pressable' }); }
      else if (op === 'type') { if (it.kind !== 'input') return JSON.stringify({ err: 'not an input' }); called = true; track(p.onChangeText(arg)); }
      else if (op === 'submit') { if (typeof p.onSubmitEditing !== 'function') return JSON.stringify({ err: 'no onSubmitEditing' }); called = true; track(p.onSubmitEditing(evt)); }
    } catch (e) { return JSON.stringify({ err: 'handler threw: ' + ((e && e.message) || e), called, t0 }); }
    return JSON.stringify({ ok: true, t0 });
  };
}

