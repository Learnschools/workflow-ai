// Classic (non-module) script: small polyfills so the app runs on older Android WebViews (Chrome 62+).
(function () {
  var g = typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : window;
  if (typeof globalThis === 'undefined') g.globalThis = g;
  if (!Object.fromEntries) Object.fromEntries = function (it) { var o = {}; Array.from(it, function (kv) { o[kv[0]] = kv[1]; }); return o; };
  if (!Array.prototype.flat) Object.defineProperty(Array.prototype, 'flat', { configurable: true, writable: true, value: function (d) {
    d = d === undefined ? 1 : Number(d);
    return d < 1 ? this.slice() : this.reduce(function (a, v) { return a.concat(Array.isArray(v) ? v.flat(d - 1) : v); }, []);
  } });
  if (!Array.prototype.flatMap) Object.defineProperty(Array.prototype, 'flatMap', { configurable: true, writable: true, value: function (f, t) { return this.map(f, t).flat(1); } });
  if (!String.prototype.matchAll) Object.defineProperty(String.prototype, 'matchAll', { configurable: true, writable: true, value: function (re) {
    var r = new RegExp(re.source, re.flags.indexOf('g') < 0 ? re.flags + 'g' : re.flags), s = String(this), out = [], m;
    while ((m = r.exec(s))) { out.push(m); if (m[0] === '') r.lastIndex++; }
    return out[Symbol.iterator]();
  } });
  if (!String.prototype.replaceAll) Object.defineProperty(String.prototype, 'replaceAll', { configurable: true, writable: true, value: function (a, b) {
    return typeof a === 'string' ? this.split(a).join(b) : this.replace(a, b);
  } });
  if (!Promise.allSettled) Promise.allSettled = function (ps) { return Promise.all(Array.from(ps, function (p) {
    return Promise.resolve(p).then(function (v) { return { status: 'fulfilled', value: v }; }, function (e) { return { status: 'rejected', reason: e }; });
  })); };
})();
