/** Evaluated in each guest before its code, with the intrinsics it uses taken first; returns the helpers the worker keeps. */
export const GUEST_PRELUDE = `(() => {
  'use strict';
  const stringify = JSON.stringify;
  const parse = JSON.parse;
  const isArray = Array.isArray;
  const keys = Object.keys;
  const ProxyOf = Proxy;
  const then = Promise.prototype.then;
  const carry = (value) => {
    const functions = [];
    const paths = [];
    const walk = (v, path) => {
      if (typeof v === 'function') { functions.push(v); paths.push(path); return null; }
      if (v === undefined || typeof v === 'symbol' || typeof v === 'bigint') return null;
      if (v === null || typeof v !== 'object') return v;
      if (isArray(v)) {
        const out = [];
        for (let i = 0; i < v.length; i += 1) out.push(walk(v[i], path.concat([i])));
        return out;
      }
      const out = {};
      for (const k of keys(v)) {
        const x = v[k];
        if (x !== undefined) out[k] = walk(x, path.concat([k]));
      }
      return out;
    };
    const data = walk(value, []);
    return [stringify(data), stringify(paths), functions];
  };
  const ports = (bridge, call) => new ProxyOf({}, {
    get: (_target, port) => typeof port !== 'string' || port === 'then' ? undefined : new ProxyOf({}, {
      get: (_inner, method) => typeof method !== 'string' || method === 'then' ? undefined :
        (input) => then.call(bridge(call, port, method, stringify(input === undefined ? null : input)), parse),
    }),
  });
  return { carry, bring: parse, ports };
})()`
