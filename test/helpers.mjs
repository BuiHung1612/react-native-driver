import vm from 'node:vm';
import { install } from '../src/inapp.mjs';

// Minimal fake React fiber tree + DevTools hook, enough for install() to scan.
export const host = (type, props, children, rect, extra = {}) => mk({ tag: 5, type, props, children, stateNode: { canonical: { publicInstance: { getBoundingClientRect: () => rect, scrollTo: extra.scrollTo || (() => {}) } } } });
export const comp = (type, props, children) => mk({ tag: 0, type: Object.assign(() => null, { displayName: type }), props, children });
export const text = (s) => mk({ tag: 6, props: s, children: [] });
function mk({ tag, type, props, children = [], stateNode = null }) {
  const f = { tag, type, memoizedProps: props, stateNode, child: null, sibling: null, return: null, alternate: null };
  let prev = null;
  for (const c of children) { c.return = f; if (prev) prev.sibling = c; else f.child = c; prev = c; }
  return f;
}
export const R = (x, y, width, height) => ({ x, y, width, height });

// root: the fiber under the app root. Wraps it in a screen that has navigation + route so a route name exists.
export function boot(rootChildren) {
  const screen = comp('Screen', { navigation: { isFocused: () => true, getState: () => ({ key: 'k', type: 'stack', routeNames: ['Home'], routes: [{ name: 'Home' }], index: 0 }), navigate() {} }, route: { name: 'Home' } }, [host('RCTView', {}, rootChildren, R(0, 0, 400, 800))]);
  const rootFiber = mk({ tag: 3, props: null, children: [screen] });
  const hook = { renderers: new Map([[1, {}]]), getFiberRoots: () => new Set([{ current: rootFiber }]), onCommitFiberRoot() {} };
  function XHR() {}
  XHR.prototype = { open() {}, send() {}, addEventListener() {} };
  const ctx = vm.createContext({ __REACT_DEVTOOLS_GLOBAL_HOOK__: hook, XMLHttpRequest: XHR, console: { error() {} }, Date });
  vm.runInContext(`(${install.toString()})()`, ctx);
  const A = ctx.__rnDriver;
  return { A, scan: (all = true) => JSON.parse(A.scan(all)), act: (...a) => JSON.parse(A.act(...a)) };
}
export const press = (name, onPress, rect, extra = {}) => comp('Button', { onPress, accessibilityLabel: name, ...extra }, [host('RCTView', extra.hostProps || {}, [host('RCTText', {}, [text(name)], rect)], rect)]);
