/**
 * Small arithmetic parser shared by the browser and the server.
 * It never runs the input as code.
 */
(function (root) {
  const FUNCS = {
    sqrt: Math.sqrt, cbrt: Math.cbrt, sin: Math.sin, cos: Math.cos, tan: Math.tan,
    abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
    ln: Math.log, log: Math.log10,
  };
  const CONSTS = { pi: Math.PI, e: Math.E };

  function evaluate(input) {
    const text = String(input).toLowerCase()
      .replace(/×/g, '*').replace(/÷/g, '/').replace(/math\./g, '').replace(/,/g, '')
      .replace(/(\d)\s*(?:%|percent)\s*of\b/g, '$1/100*');
    if (text.length > 200) throw new Error('Expression too long');
    const tokens = text.match(/\d*\.?\d+|[a-z]+|\*\*|\S/g) || [];
    let i = 0;
    const next = () => tokens[i++];
    const expect = (t) => { if (next() !== t) throw new Error('Expected ' + t); };

    function sum() {
      let v = product();
      while (tokens[i] === '+' || tokens[i] === '-') v = next() === '+' ? v + product() : v - product();
      return v;
    }
    function product() {
      let v = unary();
      while (['*', '/', '%'].includes(tokens[i])) {
        const op = next();
        const r = unary();
        v = op === '*' ? v * r : op === '/' ? v / r : v % r;
      }
      return v;
    }
    function unary() {
      if (tokens[i] === '-') { next(); return -unary(); }
      if (tokens[i] === '+') { next(); return unary(); }
      return power();
    }
    function power() {
      const base = atom();
      if (tokens[i] === '^' || tokens[i] === '**') { next(); return base ** unary(); }
      return base;
    }
    function atom() {
      const t = next();
      if (t === '(') { const v = sum(); expect(')'); return v; }
      if (/^\d*\.?\d+$/.test(t || '')) return Number(t);
      if (Object.hasOwn(CONSTS, t)) return CONSTS[t];
      if (Object.hasOwn(FUNCS, t)) return FUNCS[t](tokens[i] === '(' ? atom() : unary());
      throw new Error('Unrecognized syntax in math expression');
    }

    const value = sum();
    if (i !== tokens.length || !Number.isFinite(value)) throw new Error('Invalid expression');
    return Number(value.toFixed(8));
  }

  root.LeoCalc = { evaluate };
})(globalThis);
