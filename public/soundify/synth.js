/* Procedural ambient sounds for the Sound Mixer. No audio files and no licences: every sound is synthesized here.
   Each sound is rendered once as a seamless 72-second stereo loop. All processing is cyclic (filters and echoes are
   warmed up on the end of the loop, events wrap around), so the end flows into the start with no seam.
   Random events (thunder, birds, crackles...) are baked into the loop, so nothing depends on timers while playing.
   Runs as a Web Worker, on the main thread (window.RGSynth) or in node (module.exports). */
(function () {
  "use strict";
  var SR = 32000, LOOP = 72, N = SR * LOOP, CR = 32, M = N / CR, TAU = Math.PI * 2;
  var LP = 0, HP = 1, BP = 2;

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function white(r) { var a = new Float32Array(N); for (var i = 0; i < N; i++) a[i] = r() * 2 - 1; return a; }
  function pink(r) {
    var w = white(r), y = new Float32Array(N), b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (var k = -SR; k < N; k++) {
      var i = k < 0 ? k + N : k, x = w[i];
      b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.969 * b2 + x * 0.153852;
      b3 = 0.8665 * b3 + x * 0.3104856; b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898;
      var v = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362; b6 = x * 0.115926;
      if (k >= 0) y[i] = v * 0.11;
    }
    return y;
  }
  function brown(r) {
    var w = white(r), y = new Float32Array(N), s = 0;
    for (var k = -SR; k < N; k++) { var i = k < 0 ? k + N : k; s = (s + 0.02 * w[i]) / 1.02; if (k >= 0) y[i] = s * 3.5; }
    return y;
  }
  function coefs(type, f, q, c) {
    var w = TAU * Math.min(Math.max(f, 10), SR * 0.45) / SR, cs = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
    if (type === LP) { c[0] = (1 - cs) / 2 / a0; c[1] = (1 - cs) / a0; c[2] = c[0]; }
    else if (type === HP) { c[0] = (1 + cs) / 2 / a0; c[1] = -(1 + cs) / a0; c[2] = c[0]; }
    else { c[0] = al / a0; c[1] = 0; c[2] = -al / a0; }
    c[3] = -2 * cs / a0; c[4] = (1 - al) / a0;
  }
  // Cyclic biquad. f is a number or a control-rate array (one value per CR samples).
  function bq(x, type, f, q) {
    var y = new Float32Array(N), c = [0, 0, 0, 0, 0], arr = typeof f !== "number", x1 = 0, x2 = 0, y1 = 0, y2 = 0, last = -1;
    q = q || 0.707;
    if (!arr) coefs(type, f, q, c);
    for (var k = -SR; k < N; k++) {
      var i = k < 0 ? k + N : k;
      if (arr && (i & 31) === 0) { var ff = f[i >> 5]; if (ff !== last) { coefs(type, ff, q, c); last = ff; } }
      var xi = x[i], yi = c[0] * xi + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
      x2 = x1; x1 = xi; y2 = y1; y1 = yi;
      if (k >= 0) y[i] = yi;
    }
    return y;
  }
  // Linear (non-cyclic) biquad for short event buffers. f is a number or a function of u in [0,1].
  function bqLin(x, type, f, q) {
    var n = x.length, y = new Float32Array(n), c = [0, 0, 0, 0, 0], fn = typeof f === "function", x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    q = q || 0.707;
    if (!fn) coefs(type, f, q, c);
    for (var i = 0; i < n; i++) {
      if (fn && (i & 31) === 0) coefs(type, f(i / n), q, c);
      var xi = x[i], yi = c[0] * xi + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
      x2 = x1; x1 = xi; y2 = y1; y1 = yi; y[i] = yi;
    }
    return y;
  }
  // Smooth cyclic random walk at control rate.
  function walk(r, pps, lo, hi) {
    var K = Math.max(2, Math.round(LOOP * pps)), v = [], g = new Float32Array(M);
    for (var i = 0; i < K; i++) v.push(lo + (hi - lo) * r());
    for (var j = 0; j < M; j++) {
      var p = j / M * K, i0 = Math.floor(p), fr = p - i0, s = (1 - Math.cos(Math.PI * fr)) / 2;
      g[j] = v[i0 % K] * (1 - s) + v[(i0 + 1) % K] * s;
    }
    return g;
  }
  function mulCtl(x, g) {
    for (var i = 0; i < N; i++) { var j = i >> 5, a = g[j], b = g[(j + 1) % M]; x[i] *= a + (b - a) * (i & 31) / 32; }
    return x;
  }
  function add(d, s, k) { for (var i = 0; i < N; i++) d[i] += s[i] * k; return d; }
  function scale(d, k) { for (var i = 0; i < N; i++) d[i] *= k; return d; }
  function S(t) { return ((Math.floor(t * SR) % N) + N) % N; }
  function panG(p) { var a = (p + 1) * Math.PI / 4; return [Math.cos(a) * Math.SQRT2, Math.sin(a) * Math.SQRT2]; }
  function put(L, R, s0, sig, pan, g) {
    var pg = panG(pan), gl = pg[0] * g, gr = pg[1] * g;
    for (var j = 0, n = sig.length; j < n; j++) { var i = (s0 + j) % N, v = sig[j]; L[i] += v * gl; R[i] += v * gr; }
  }
  function putCh(D, s0, sig, g) { for (var j = 0, n = sig.length; j < n; j++) D[(s0 + j) % N] += sig[j] * g; }
  function tone(dur, f, a, h2, h3) {
    var n = Math.max(1, Math.floor(dur * SR)), out = new Float32Array(n), ph = 0;
    h2 = h2 || 0; h3 = h3 || 0;
    for (var j = 0; j < n; j++) {
      var u = j / n; ph += TAU * f(u) / SR;
      out[j] = (Math.sin(ph) + h2 * Math.sin(2 * ph) + h3 * Math.sin(3 * ph)) * a(u);
    }
    return out;
  }
  function noiseBurst(r, dur) { var n = Math.max(1, Math.floor(dur * SR)), o = new Float32Array(n); for (var j = 0; j < n; j++) o[j] = r() * 2 - 1; return o; }
  function env(sig, fn) { for (var j = 0, n = sig.length; j < n; j++) sig[j] *= fn(j / n, j / SR); return sig; }
  // Cyclic stereo ping-pong echo with a lowpass in the loop, in place.
  function echo(L, R, dl, dr, fb, mix, lpHz) {
    var nl = Math.floor(dl * SR), nr = Math.floor(dr * SR), bl = new Float32Array(nl), br = new Float32Array(nr);
    var il = 0, ir = 0, zl = 0, zr = 0, k = 1 - Math.exp(-TAU * lpHz / SR), W = SR * 8;
    for (var kk = -W; kk < N; kk++) {
      var i = kk < 0 ? kk + N : kk, xl = L[i], xr = R[i];
      zl += k * (bl[il] - zl); zr += k * (br[ir] - zr);
      bl[il] = (xl + xr) * 0.5 + fb * zr; br[ir] = fb * zl;
      il = (il + 1) % nl; ir = (ir + 1) % nr;
      if (kk >= 0) { L[i] = xl + mix * zl; R[i] = xr + mix * zr; }
    }
  }
  function pick(r, a) { return a[Math.floor(r() * a.length)]; }
  function expo(r, mean) { return -Math.log(1 - r()) * mean; }

  /* ------------------------------------------------------------ sounds */
  function ocean() {
    var r = rng(11), eL = new Float32Array(M), eR = new Float32Array(M), k = 7, ps = [], sum = 0, i, j;
    for (i = 0; i < k; i++) { ps.push(8 + r() * 6); sum += ps[i]; }
    function wave(e, t0, p, a) {
      var len = Math.floor(1.8 * p * SR / CR), rise = 0.45 * p, s0 = Math.floor(t0 * SR / CR);
      for (var j = 0; j < len; j++) {
        var tt = j * CR / SR, v = tt < rise ? (1 - Math.cos(Math.PI * tt / rise)) / 2 : Math.exp(-(tt - rise) / (0.3 * p));
        e[(s0 + j) % M] += a * v;
      }
    }
    var t = r() * LOOP;
    for (i = 0; i < k; i++) {
      var p = ps[i] * LOOP / sum, a = 0.55 + 0.45 * r();
      wave(eL, t, p, a); wave(eR, t + 0.3 + 0.7 * r(), p, a * (0.8 + 0.25 * r())); t += p;
    }
    function ch(e, seed) {
      var rr = rng(seed), cut = new Float32Array(M), g = new Float32Array(M), hs = new Float32Array(M);
      for (j = 0; j < M; j++) { var v = Math.min(e[j], 1.4); cut[j] = 250 + 2500 * v * v; g[j] = 0.15 + v; hs[j] = Math.pow(Math.max(0, v - 0.55), 2); }
      var x = mulCtl(bq(pink(rr), LP, cut, 0.6), g);
      add(x, mulCtl(bq(white(rr), HP, 2500, 0.7), hs), 0.5);
      add(x, mulCtl(brown(rr), g), 0.08);
      return x;
    }
    return { L: ch(eL, 101), R: ch(eR, 102) };
  }

  function river() {
    var r = rng(21), out = [];
    for (var c = 0; c < 2; c++) {
      var rr = rng(210 + c), x = scale(bq(brown(rr), LP, 450, 0.7), 0.3);
      add(x, mulCtl(bq(pink(rr), BP, walk(rr, 0.4, 500, 1600), 0.9), walk(rr, 0.6, 0.5, 1)), 1.6);
      add(x, mulCtl(bq(pink(rr), HP, 2800, 0.7), walk(rr, 1.2, 0.2, 1)), 0.6);
      out.push(x);
    }
    var L = out[0], R = out[1];
    for (var n = 0; n < LOOP * 45; n++) {
      var f0 = 300 + Math.pow(r(), 2) * 1300, kk = 1.3 + r() * 0.9, d = 0.012 + r() * 0.035, a = 0.018 + 0.075 * r() * r();
      var sig = tone(d, (function (f0, kk) { return function (u) { return f0 * Math.pow(kk, u); }; })(f0, kk),
        function (u) { return u < 0.08 ? u / 0.08 : Math.exp(-(u - 0.08) * 5); });
      put(L, R, S(r() * LOOP), sig, (r() * 2 - 1) * 0.8, a);
    }
    return { L: L, R: R };
  }

  function waterfall() {
    var out = [];
    for (var c = 0; c < 2; c++) {
      var rr = rng(310 + c), x = bq(pink(rr), LP, 2500, 0.5);
      add(x, bq(white(rr), LP, 6000, 0.6), 0.2);
      add(x, brown(rr), 0.35);
      mulCtl(x, walk(rr, 0.25, 0.85, 1.05));
      out.push(x);
    }
    return { L: out[0], R: out[1] };
  }

  function rain() {
    var r = rng(41), out = [];
    for (var c = 0; c < 2; c++) {
      var rr = rng(410 + c), x = bq(bq(pink(rr), HP, 400, 0.7), LP, 5000, 0.7);
      add(x, bq(white(rr), HP, 4500, 0.7), 0.05);
      mulCtl(x, walk(rr, 0.1, 0.75, 1.05));
      out.push(x);
    }
    var L = out[0], R = out[1], n, sig;
    function damped(f, tau) { return tone(tau * 6, function () { return f; }, function (u) { return Math.exp(-u * 6); }); }
    for (n = 0; n < LOOP * 50; n++) {
      sig = damped(1800 + r() * 4500, 0.0012 + r() * 0.003);
      put(L, R, S(r() * LOOP), sig, r() * 2 - 1, 0.03 + 0.22 * Math.pow(r(), 3));
    }
    for (n = 0; n < LOOP * 3; n++) {
      sig = damped(500 + r() * 700, 0.004 + r() * 0.004);
      put(L, R, S(r() * LOOP), sig, r() * 2 - 1, 0.05 + 0.12 * r());
    }
    return { L: L, R: R };
  }

  function thunder() {
    var r = rng(51), out = [], c, j;
    for (c = 0; c < 2; c++) {
      var rr = rng(510 + c), x = scale(bq(bq(pink(rr), HP, 500, 0.7), LP, 3200, 0.7), 0.45);
      add(x, mulCtl(brown(rr), walk(rr, 0.2, 0.1, 0.3)), 1);
      out.push(x);
    }
    var L = out[0], R = out[1], flashes = [], k = 4, gaps = [], sum = 0, i;
    for (i = 0; i < k; i++) { gaps.push(12 + r() * 12); sum += gaps[i]; }
    var t = 2 + r() * 3;
    for (i = 0; i < k; i++) {
      var d = r(), ft = t, ts = t + 0.4 + d * 2.5, dur = 5 + 4 * r() + (1 - d) * 1.5, pan = (r() * 2 - 1) * 0.7, nb = 3 + Math.floor(r() * 3), bumps = [];
      for (j = 0; j < nb; j++) bumps.push({ c: j === 0 ? 0.15 + d * 0.4 : 0.3 + r() * 0.6 * dur, w: 0.25 + r() * 0.7, h: j === 0 ? 1 : 0.35 + r() * 0.6 });
      var atk = 0.03 + d * 0.5, hi = 1400 - 800 * d, amp = 0.6 - 0.25 * d, pg = panG(pan);
      for (c = 0; c < 2; c++) {
        var rn = rng(5100 + i * 7 + c), n = Math.floor(dur * SR), b = new Float32Array(n), s = 0;
        for (j = 0; j < n; j++) { s = (s + 0.02 * (rn() * 2 - 1)) / 1.02; b[j] = s * 3.5; }
        b = bqLin(b, LP, function (u) { return hi * Math.pow(110 / hi, Math.min(1, u * 1.3)); }, 0.7);
        env(b, function (u, tt) {
          var e = 0; for (var q = 0; q < bumps.length; q++) { var z = (tt - bumps[q].c) / bumps[q].w; e += bumps[q].h * Math.exp(-z * z); }
          return Math.min(1, tt / atk) * e * Math.exp(-tt / (dur * 0.45)) * Math.min(1, (1 - u) * 6);
        });
        putCh(c ? R : L, S(ts), b, amp * pg[c]);
      }
      if (d < 0.35) {
        var cr = bqLin(noiseBurst(r, 0.3), HP, 1200, 0.7);
        env(cr, function (u) { return Math.exp(-u * 8); });
        put(L, R, S(ts - 0.05), cr, pan, 0.1);
      }
      flashes.push({ t: ft % LOOP, s: 1 - d * 0.6 });
      t += gaps[i] * LOOP / sum;
    }
    return { L: L, R: R, flashes: flashes };
  }

  function crickets() {
    var r = rng(61), L = scale(bq(pink(rng(610)), LP, 1500, 0.7), 0.25), R = scale(bq(pink(rng(611)), LP, 1500, 0.7), 0.25), c, i;
    for (c = 0; c < 6; c++) {
      var fc = 3700 + r() * 1300, np = 3 + (r() < 0.5 ? 0 : 1), P = 0.85 + r() * 0.9, A = 0.05 + 0.12 * r() * r(), pan = r() * 2 - 1;
      var pd = 0.016 + r() * 0.006, gap = pd * 0.9;
      var pulse = tone(pd, (function (fc) { return function (u) { return fc * (1 - 0.04 * u); }; })(fc), function (u) { var s = Math.sin(Math.PI * u); return s * s; }, 0.12);
      var t = r() * LOOP, end = t + LOOP, singing = true, segEnd = t + 6 + r() * 20;
      while (t < end) {
        if (t > segEnd) { singing = !singing; segEnd = t + (singing ? 6 + r() * 18 : 3 + r() * 9); }
        if (singing) { var a = A * (0.85 + 0.3 * r()); for (var p = 0; p < np; p++) put(L, R, S(t + p * (pd + gap)), pulse, pan, a * (p === 0 ? 0.75 : 1)); }
        t += P * (0.9 + 0.25 * r()) + (r() < 0.15 ? P * r() : 0);
      }
    }
    for (c = 0; c < 2; c++) {
      var f = Math.round((2700 + r() * 500) * LOOP) / LOOP, am = Math.round((45 + r() * 15) * LOOP) / LOOP, w = walk(r, 0.08, 0, 1), pg = panG(c ? 0.6 : -0.5);
      for (i = 0; i < N; i++) {
        var tt = i / SR, g = Math.max(0, w[i >> 5] * 1.5 - 0.5);
        if (g <= 0) continue;
        var m = 0.5 - 0.5 * Math.cos(TAU * am * tt), v = Math.sin(TAU * f * tt) * m * m * g * 0.03;
        L[i] += v * pg[0]; R[i] += v * pg[1];
      }
    }
    echo(L, R, 0.09, 0.13, 0.2, 0.18, 3000);
    return { L: L, R: R };
  }

  function fireplace() {
    var r = rng(71), out = [], c;
    for (c = 0; c < 2; c++) {
      var rr = rng(710 + c), x = scale(mulCtl(bq(brown(rr), LP, 300, 0.6), walk(rr, 1.5, 0.55, 1.1)), 0.45);
      add(x, mulCtl(bq(pink(rr), BP, 500, 0.6), walk(rr, 2, 0.2, 1)), 0.6);
      add(x, mulCtl(bq(white(rr), HP, 3000, 0.7), walk(rr, 3, 0.1, 1)), 0.03);
      out.push(x);
    }
    var L = out[0], R = out[1], t = 0, j;
    while (t < LOOP) {
      t += expo(r, 1 / 2.6);
      var nc = 1 + Math.floor(r() * r() * 7), tc = t, pan = (r() * 2 - 1) * 0.45;
      for (var q = 0; q < nc; q++) {
        var tau = 0.0003 + r() * r() * 0.0025, n = Math.ceil(tau * 6 * SR) + 2, sig = new Float32Array(n), prev = 0;
        for (j = 0; j < n; j++) { var v = (r() * 2 - 1) * Math.exp(-j / (tau * SR)); sig[j] = v - prev; prev = v; }
        put(L, R, S(tc), sig, pan + (r() - 0.5) * 0.1, 0.05 + 0.4 * Math.pow(r(), 3));
        tc += 0.004 + r() * 0.05;
      }
    }
    for (t = r() * 4; t < LOOP; t += expo(r, 4)) {
      var f = 180 + r() * 270, pop = tone(0.06, function () { return f; }, function (u) { return Math.exp(-u * 6); });
      var nz = env(noiseBurst(r, 0.02), function (u) { return Math.exp(-u * 7); });
      for (j = 0; j < nz.length; j++) pop[j] += nz[j] * 0.6;
      put(L, R, S(t), pop, (r() * 2 - 1) * 0.4, 0.15 + 0.15 * r());
    }
    for (t = r() * 10; t < LOOP; t += expo(r, 12)) {
      var sz = bqLin(noiseBurst(r, 0.5 + r()), HP, 4000, 0.7);
      env(sz, function (u) { return Math.sin(Math.PI * u) * (0.6 + 0.4 * Math.sin(u * 40)); });
      put(L, R, S(t), sz, (r() * 2 - 1) * 0.3, 0.025);
    }
    return { L: L, R: R };
  }

  function birds() {
    var r = rng(81), out = [], c;
    for (c = 0; c < 2; c++) {
      var rr = rng(810 + c), x = scale(mulCtl(bq(pink(rr), LP, 600, 0.7), walk(rr, 0.3, 0.3, 1)), 0.8);
      add(x, bq(pink(rr), HP, 3500, 0.7), 0.04);
      out.push(x);
    }
    var L = out[0], R = out[1];
    function note(nt) {
      return tone(nt.d, function (u) { return (nt.f0 + (nt.f1 - nt.f0) * u) * (1 + nt.vd * Math.sin(TAU * nt.vr * u * nt.d)); },
        function (u) { return Math.pow(Math.sin(Math.PI * u), 0.8); }, nt.h2 || 0, nt.h3 || 0);
    }
    var SP = {
      chirps: function (b) { var n = 3 + Math.floor(r() * 4), o = [], t = 0, g = 0.06 + r() * 0.04;
        for (var i = 0; i < n; i++) { o.push({ t: t, d: 0.06, f0: b * 1.25, f1: b * 0.8, vr: 0, vd: 0, a: 1 - i * 0.08 }); t += 0.06 + g; } return o; },
      whistle: function (b) { var n = 3 + Math.floor(r() * 3), o = [], t = 0;
        for (var i = 0; i < n; i++) { var f = b * pick(r, [1, 1.125, 1.25, 1.5, 1.333, 0.9]), d = 0.12 + r() * 0.18;
          o.push({ t: t, d: d, f0: f, f1: f * (0.92 + r() * 0.2), vr: 22, vd: 0.012, a: 0.8 + r() * 0.2, h2: 0.1 }); t += d + 0.05 + r() * 0.07; } return o; },
      trill: function (b) { var n = 10 + Math.floor(r() * 12), o = [], t = 0;
        for (var i = 0; i < n; i++) { o.push({ t: t, d: 0.028, f0: b * 1.05, f1: b * 0.92, vr: 0, vd: 0, a: 0.5 + 0.5 * Math.sin(Math.PI * (i + 1) / (n + 1)) }); t += 0.046; } return o; },
      warble: function (b) { var n = 8 + Math.floor(r() * 7), o = [], t = 0;
        for (var i = 0; i < n; i++) { var f = b * (0.8 + r() * 0.7), d = 0.05 + r() * 0.06;
          o.push({ t: t, d: d, f0: f, f1: f * (0.85 + r() * 0.35), vr: 50, vd: 0.04, a: 0.6 + r() * 0.4 }); t += d + r() * 0.02; } return o; },
      dove: function (b) { var ds = [0.25, 0.25, 0.45, 0.25, 0.3], o = [], t = 0;
        for (var i = 0; i < 5; i++) { o.push({ t: t, d: ds[i], f0: b * (i === 2 ? 1.1 : 1.02), f1: b * 0.92, vr: 0, vd: 0, a: i === 2 ? 1 : 0.75, h2: 0.25, h3: 0.08 }); t += ds[i] + 0.12; } return o; }
    };
    var flock = [["chirps", 3200, 4200, 6], ["whistle", 1800, 2600, 9], ["trill", 4500, 6000, 11], ["warble", 2600, 3800, 7],
      ["dove", 480, 560, 14], ["chirps", 3600, 4600, 8], ["whistle", 2100, 2900, 12]];
    flock.forEach(function (sp) {
      var base = sp[1] + r() * (sp[2] - sp[1]), song = SP[sp[0]](base), pan = r() * 2 - 1, dist = 0.3 + 0.7 * r();
      var amp = (sp[0] === "dove" ? 0.35 : 0.22) * dist, songDur = song[song.length - 1].t + song[song.length - 1].d;
      var t = r() * LOOP, end = t + LOOP;
      while (t < end) {
        var pv = 0.98 + r() * 0.04, keep = song.length - (r() < 0.3 && song.length > 3 ? 1 : 0);
        for (var i = 0; i < keep; i++) {
          var nt = song[i], s = note({ d: nt.d, f0: nt.f0 * pv, f1: nt.f1 * pv, vr: nt.vr, vd: nt.vd, h2: nt.h2, h3: nt.h3 });
          put(L, R, S(t + nt.t), s, pan, amp * nt.a);
        }
        t += songDur + sp[3] * (0.5 + r());
      }
    });
    echo(L, R, 0.11, 0.17, 0.25, 0.22, 4000);
    return { L: L, R: R };
  }

  function dinosaurs() {
    var r = rng(91), out = [], c;
    for (c = 0; c < 2; c++) {
      var rr = rng(910 + c), x = scale(mulCtl(bq(brown(rr), LP, 250, 0.7), walk(rr, 0.2, 0.4, 1)), 0.5);
      add(x, mulCtl(bq(pink(rr), LP, 900, 0.7), walk(rr, 0.3, 0.2, 1)), 0.3);
      out.push(x);
    }
    var L = out[0], R = out[1];
    function slowNoise(n, hz) { var o = new Float32Array(n), z = 0, k = 1 - Math.exp(-TAU * hz / SR), m = 0, j;
      for (j = 0; j < n; j++) { z += k * ((r() * 2 - 1) - z); o[j] = z; if (Math.abs(z) > m) m = Math.abs(z); }
      for (j = 0; j < n; j++) o[j] /= m || 1; return o; }
    function roar(dur, fb) {
      var n = Math.floor(dur * SR), o = new Float32Array(n), g = slowNoise(n, 30), ph = 0;
      for (var j = 0; j < n; j++) {
        var u = j / n, f = fb * (0.8 + 0.6 * Math.sin(Math.PI * Math.min(1, u * 1.4)) * (1 - 0.3 * u)) * (1 + 0.03 * g[j]);
        ph += TAU * f / SR; var v = 0;
        for (var h = 1; h <= 10; h++) v += Math.sin(h * ph) / h;
        o[j] = v * Math.pow(Math.sin(Math.PI * u), 0.5) * Math.min(1, u * 12) * (1 + 0.45 * g[j]);
      }
      var bp = bqLin(o, BP, 450, 1.2), lp = bqLin(o, LP, 900, 0.7);
      for (j = 0; j < n; j++) o[j] = 0.9 * bp[j] + 0.35 * lp[j];
      return o;
    }
    function honk(dur, fb) {
      var hs = [1, 0.6, 0.45, 0.25, 0.15, 0.08];
      var o = tone(dur, function (u) { return fb * (1 + 0.15 * Math.sin(Math.PI * u)) * (1 + 0.01 * Math.sin(TAU * 5 * u * dur)); },
        function (u) { return Math.min(1, u / 0.15) * Math.min(1, (1 - u) / 0.3); });
      // add upper harmonics by phase-multiplying: cheap approach, render each harmonic as its own tone
      for (var h = 2; h <= hs.length; h++) {
        var t2 = tone(dur, (function (h) { return function (u) { return h * fb * (1 + 0.15 * Math.sin(Math.PI * u)) * (1 + 0.01 * Math.sin(TAU * 5 * u * dur)); }; })(h),
          function (u) { return Math.min(1, u / 0.15) * Math.min(1, (1 - u) / 0.3); });
        for (var j = 0; j < o.length; j++) o[j] += t2[j] * hs[h - 1];
      }
      var bp = bqLin(o, BP, 600, 0.8);
      for (j = 0; j < o.length; j++) o[j] = 0.5 * o[j] + 0.7 * bp[j];
      return o;
    }
    var t = 2 + r() * 3, end = LOOP + 2;
    while (t < end) {
      var kind = r(), pan = (r() * 2 - 1) * 0.8;
      if (kind < 0.35) put(L, R, S(t), roar(1.2 + r(), 90 + r() * 50), pan, 0.18);
      else if (kind < 0.65) {
        var fb = 150 + r() * 60, hd = 1.2 + r() * 0.8;
        put(L, R, S(t), honk(hd, fb), pan, 0.12);
        if (r() < 0.6) put(L, R, S(t + hd + 0.6 + r()), honk(hd * 0.9, fb * 1.12), -pan, 0.08);
      } else if (kind < 0.8) {
        var steps = 4 + Math.floor(r() * 3);
        for (var q = 0; q < steps; q++) {
          var st = tone(0.4, function (u) { return 48 - 16 * u; }, function (u) { return Math.exp(-u * 6); });
          put(L, R, S(t + q * 0.75), st, pan, 0.3 * (0.6 + 0.4 * q / steps));
        }
      } else {
        var nb = 3 + Math.floor(r() * 3), bf = 700 + r() * 300;
        for (q = 0; q < nb; q++) {
          var ch = tone(0.12, (function (f0) { return function (u) { return f0 * (1 + 0.4 * Math.sin(Math.PI * u)); }; })(bf * (0.9 + r() * 0.25)),
            function (u) { return Math.sin(Math.PI * u); }, 0.4, 0.2);
          put(L, R, S(t + q * 0.2), ch, pan, 0.08);
        }
      }
      t += 6 + r() * 7;
    }
    echo(L, R, 0.33, 0.47, 0.3, 0.3, 1500);
    return { L: L, R: R };
  }

  function aliens() {
    var r = rng(101), L = new Float32Array(N), R = new Float32Array(N), TS = 4096, SIN = new Float32Array(TS + 1), i, j;
    for (i = 0; i <= TS; i++) SIN[i] = Math.sin(TAU * i / TS);
    function q(f) { return Math.round(f * LOOP) / LOOP; }
    var notes = [110, 164.81, 246.94, 329.63];
    notes.forEach(function (nf, ni) {
      var w = walk(r, 0.12, 0.15, 1);
      for (var c = 0; c < 2; c++) {
        var f = q(nf) + (c ? 0.25 : -0.25) * (ni + 1) / 2, vr = q(0.15 + r() * 0.2), vd = 0.004 + r() * 0.004, ph = r(), D = c ? R : L;
        f = q(f);
        for (var i = 0; i < N; i++) {
          var tt = i / SR, inst = f * (1 + vd * Math.cos(TAU * vr * tt));
          ph += inst / SR; ph -= Math.floor(ph);
          var x = ph * TS, k = x | 0, s = SIN[k] + (SIN[k + 1] - SIN[k]) * (x - k);
          var p2 = ph * 2; p2 -= Math.floor(p2); var x2 = p2 * TS, k2 = x2 | 0, s2 = SIN[k2] + (SIN[k2 + 1] - SIN[k2]) * (x2 - k2);
          D[i] += (s + 0.3 * s2) * w[i >> 5] * 0.12;
        }
      }
    });
    L = bq(L, LP, walk(r, 0.15, 300, 1300), 2.2); R = bq(R, LP, walk(r, 0.15, 300, 1300), 2.2);
    var scaleR = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2], t = r() * 2;
    while (t < LOOP) {
      var kind = r(), pan = (r() * 2 - 1) * 0.8;
      if (kind < 0.4) {
        var n = 3 + Math.floor(r() * 6), tt2 = t, base = pick(r, [392, 440, 523.25, 587.33]);
        for (i = 0; i < n; i++) {
          var f = base * pick(r, scaleR), d = 0.07 + r() * 0.05;
          var s = tone(d, (function (f) { return function (u) { return f * (1 + 0.03 * u); }; })(f), function (u) { return Math.min(1, u * 20) * Math.pow(1 - u, 1.5); }, 0, 0.25);
          put(L, R, S(tt2), s, pan + (r() - 0.5) * 0.4, 0.22); tt2 += d + 0.04;
        }
      } else if (kind < 0.7) {
        var f0 = 600 + r() * 500, f1 = f0 * (0.6 + r()), dd = 1.5 + r() * 1.5, vr2 = 6 + r() * 2, vd2 = 0.04 + r() * 0.02;
        var th = tone(dd, function (u) { return (f0 + (f1 - f0) * (1 - Math.cos(Math.PI * u)) / 2) * (1 + vd2 * Math.sin(TAU * vr2 * u * dd)); },
          function (u) { return Math.pow(Math.sin(Math.PI * u), 0.7); }, 0.15);
        put(L, R, S(t), th, pan, 0.2);
      } else if (kind < 0.9) {
        var cf = 200 + r() * 300, mr = 1.5 + r() * 1.5, dur = 0.35, nn = Math.floor(dur * SR), o = new Float32Array(nn), pc = 0, pm = 0;
        for (j = 0; j < nn; j++) { var u = j / nn; pm += TAU * cf * mr / SR; pc += TAU * cf * (1 + 0.5 * u) / SR; o[j] = Math.sin(pc + 4 * (1 - u) * Math.sin(pm)) * Math.sin(Math.PI * u); }
        put(L, R, S(t), o, pan, 0.22);
      } else {
        var z = tone(0.3, function (u) { return 2400 * Math.pow(280 / 2400, u); }, function (u) { return Math.exp(-u * 3) * Math.min(1, u * 30); }, 0.2);
        put(L, R, S(t), z, pan, 0.1);
      }
      t += 2.5 + r() * 3.5;
    }
    echo(L, R, 0.28, 0.41, 0.45, 0.35, 3500);
    return { L: L, R: R };
  }

  // Jaw harp (mouth harp) in D: a twangy metallic reed drone, rhythmic plucks, and "wah" overtones from the mouth
  // shape (two resonant formants that jump and glide between harmonics). 110 BPM so exactly 132 beats fill the loop.
  function jawharp() {
    var r = rng(121), f0 = Math.round(146.83 * LOOP) / LOOP, BPM = 110, STEP = 60 / BPM / 4, BARS = Math.round(LOOP / (STEP * 16));
    var PAT = ["x..x..x.x..x..x.", "x.x.x.x.x.x.x.x.", "x...x...x.xxx...", "x..x..x...x.x.x.", "xx.x.xx.x.xx.x..",
      "x.......x..x....", "x.xxx.x.x.xxx.x.", "x..xx..xx..x.x..", "x...............", "x.x..x.x..x.x.x."];
    var MOT = [[4, 6, 8, 6], [5, 8, 10, 8, 6], [3, 4, 6, 8, 10, 12], [8, 6, 4, 3], [6, 9, 6, 12], [4, 4, 8, 5, 10, 6]];
    var Aamp = new Float32Array(M), tgt = [], ev = [], bar = 0, pat = PAT[0], mot = MOT[0], mi = 0, left = 0, i, j;
    while (bar < BARS) {
      if (left <= 0) {
        left = 2 + Math.floor(r() * 3);
        if (bar >= BARS - left) left = BARS - bar;
        pat = PAT[Math.floor(r() * PAT.length)]; mot = pick(r, MOT); mi = 0;
      }
      var trip = r() < 0.12;   // now and then a triplet bar
      for (var k = 0, steps = trip ? 12 : 16; k < steps; k++) {
        var on = trip ? (k % 3 === 0 || r() < 0.35) : pat[k] === "x";
        if (!on) continue;
        var t = bar * 16 * STEP + (trip ? k * STEP * 16 / 12 : k * STEP) + (r() - 0.5) * 0.008;
        var acc = (trip ? k % 3 === 0 : k % 4 === 0) ? 1 : 0.55 + 0.3 * r();
        ev.push({ t: t, a: acc, h: mot[mi++ % mot.length] * (r() < 0.15 ? 1.5 : 1), glide: r() < 0.3 });
      }
      bar++; left--;
    }
    // amplitude: each pluck is a sharp attack with a ringing decay; the reed never quite stops between plucks (drone)
    for (i = 0; i < M; i++) Aamp[i] = 0.06;
    ev.forEach(function (e) {
      var s0 = Math.floor(e.t * SR / CR), tau = 0.18 + 0.35 * r(), len = Math.floor(tau * 5 * SR / CR);
      for (j = 0; j < len; j++) { var tt = j * CR / SR; Aamp[(s0 + j) % M] += e.a * Math.min(1, tt / 0.003) * Math.exp(-tt / tau); }
    });
    // mouth formant: jumps to the pluck's harmonic, some notes glide ("wah") towards the next one; cyclic smoothing
    var F = new Float32Array(M), cur = ev.length ? ev[ev.length - 1].h * f0 : 6 * f0;
    var target = new Float32Array(M);
    for (var n = 0; n < ev.length; n++) {
      var e = ev[n], nx = ev[(n + 1) % ev.length], a0 = Math.floor(e.t * SR / CR), a1 = Math.floor(nx.t * SR / CR);
      if (a1 <= a0) a1 += M;
      for (j = a0; j < a1; j++) { var u = (j - a0) / (a1 - a0); target[j % M] = f0 * (e.glide ? e.h + (nx.h - e.h) * u * u : e.h); }
    }
    var kf = 1 - Math.exp(-1 / (0.012 * SR / CR));
    for (var pass = 0; pass < 2; pass++) for (j = 0; j < M; j++) { cur += kf * (target[j] - cur); if (pass) F[j] = cur; }
    var F2 = new Float32Array(M);
    for (j = 0; j < M; j++) F2[j] = Math.min(5200, F[j] * 1.9 + 380);
    // reed source: buzzy harmonic-rich wave with whole cycles per loop (seamless)
    var TS = 4096, SINT = new Float32Array(TS + 1), H = 36, amps = [];
    for (i = 0; i <= TS; i++) SINT[i] = Math.sin(TAU * i / TS);
    for (var h = 1; h <= H; h++) amps.push(Math.pow(h, -0.75) * (h % 2 ? 1 : 0.8));
    var src = new Float32Array(N), inc = f0 / SR, out = [];
    for (i = 0; i < N; i++) {
      var ph = i * inc, v = 0;
      for (h = 1; h <= H; h++) { var x = ph * h; x = (x - Math.floor(x)) * TS; var q = x | 0; v += amps[h - 1] * (SINT[q] + (SINT[q + 1] - SINT[q]) * (x - q)); }
      src[i] = v * 0.25;
    }
    for (var c = 0; c < 2; c++) {
      var b1 = bq(src, BP, F, 9 + c), b2 = bq(src, BP, F2, 6), dry = bq(src, LP, 900, 0.7), y = new Float32Array(N);
      for (i = 0; i < N; i++) y[i] = b1[i] * 1.2 + b2[i] * 0.55 + dry[i] * 0.18;
      out.push(mulCtl(y, Aamp));
    }
    var L = out[0], R = out[1];
    // finger pluck: a tiny metallic click on every attack
    ev.forEach(function (e) {
      var ck = env(bqLin(noiseBurst(r, 0.012), HP, 2500, 0.7), function (u) { return Math.exp(-u * 9); });
      put(L, R, S(e.t), ck, (r() - 0.5) * 0.2, 0.05 * e.a);
    });
    echo(L, R, 0.07, 0.105, 0.18, 0.15, 3500);
    return { L: L, R: R };
  }

  /* ---------- wind instruments, all in D so they blend with each other and with the jaw harp ---------- */
  var D3 = 146.83;
  function sinTab() { var t = new Float32Array(4097); for (var i = 0; i <= 4096; i++) t[i] = Math.sin(TAU * i / 4096); return t; }
  var SINT = sinTab();
  function sn(ph) { ph -= Math.floor(ph); var x = ph * 4096, k = x | 0; return SINT[k] + (SINT[k + 1] - SINT[k]) * (x - k); }
  // Light cyclic room: early reflections plus a softer longer tail (wraps around the loop, so no seam).
  function room(L, R, amt) {
    echo(L, R, 0.029, 0.041, 0.42, amt * 0.45, 5000);
    echo(L, R, 0.113, 0.167, 0.48, amt * 0.5, 3200);
    echo(L, R, 0.31, 0.43, 0.38, amt * 0.35, 2200);
  }
  // One blown note: harmonics + vibrato (fading in) + optional glide from the previous pitch + breath noise + onset chiff.
  function blowNote(r, f, fPrev, dur, c) {
    var rel = c.rel, n = Math.floor((dur + rel) * SR), o = new Float32Array(n), ph = r(), vph = r() * TAU, H = c.harm, i, h;
    var hmax = Math.min(H.length, Math.floor(14000 / (f * 1.1)));
    var gl = fPrev && c.glideP && r() < c.glideP ? c.glideT[0] + r() * (c.glideT[1] - c.glideT[0]) : 0;
    var vib = c.vib * (0.7 + 0.6 * r()), vr = c.vibRate * (0.9 + 0.2 * r());
    if (c.andolan && r() < c.andolan) { vib = 0.014; vr = 1.6 + r() * 0.8; }   // slow wide oscillation, bansuri style
    var nz = bqLin(noiseBurst(r, n / SR), BP, Math.min(9000, f * c.breathF), 1.2), ck = c.chiff;
    for (i = 0; i < n; i++) {
      var t = i / SR, ff = f;
      if (gl && t < gl) { var u = t / gl, s = (1 - Math.cos(Math.PI * u)) / 2; ff = fPrev * Math.pow(f / fPrev, s); }
      var vd = vib * Math.min(1, Math.max(0, (t - c.vibDelay) / 0.5));
      ff *= 1 + vd * Math.sin(vph + TAU * vr * t);
      ph += ff / SR; ph -= Math.floor(ph);
      var a = t < c.att ? (1 - Math.cos(Math.PI * t / c.att)) / 2 : 1;
      if (t > dur) a *= 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (t - dur) / rel));
      a *= 0.82 + 0.18 * Math.sin(Math.PI * Math.min(1, t / (dur + rel * 0.5)));   // gentle swell inside the note
      var v = 0;
      for (h = 0; h < hmax; h++) v += H[h] * sn(ph * (h + 1));
      v += nz[i] * c.breath * (0.5 + 0.5 * a) * 3;
      if (ck) v += nz[i] * ck * Math.exp(-t / 0.035) * 4;
      o[i] = v * a;
    }
    return o;
  }
  // Slow meandering phrases on a scale with rests between them; the loop starts and ends inside a rest (silence + room tail).
  function melodic(seed, c) {
    var r = rng(seed), L = new Float32Array(N), R = new Float32Array(N), lad = [], i;
    for (var oc = -2; oc <= 3; oc++) c.scale.forEach(function (x) { var f = c.base * x * Math.pow(2, oc); if (f >= c.lo * 0.999 && f <= c.hi * 1.001) lad.push(f); });
    lad.sort(function (a, b) { return a - b; });
    var homes = []; lad.forEach(function (f, k) { var x = Math.log2(f / c.base); x -= Math.floor(x + 1e-9); if (x < 0.01 || Math.abs(x - Math.log2(1.5)) < 0.01) homes.push(k); });
    var idx = homes[Math.floor(homes.length / 2)], t = 1 + r() * 1.5, prev = 0, endT = LOOP - c.tail;
    while (t < endT) {
      var notes, tt, i0 = idx, fits = false;
      for (var att = 0; att < 10 && !fits; att++) {   // near the end, retry with shorter phrases so the loop ends in a short rest
      var len = Math.max(2, c.phrase[0] + Math.floor(r() * (c.phrase[1] - c.phrase[0] + 1)) - (att >> 1)); notes = []; tt = t; idx = i0;
      for (i = 0; i < len; i++) {
        var st = pick(r, [-2, -1, -1, 1, 1, 2, 0, -3, 3]);
        idx = Math.max(0, Math.min(lad.length - 1, idx + st));
        if (i === len - 1) { var best = homes[0]; homes.forEach(function (k) { if (Math.abs(k - idx) < Math.abs(best - idx)) best = k; }); idx = best; }
        var d = pick(r, c.durs) * (i === len - 1 ? 1.6 : 1) * (1 - 0.06 * att);
        notes.push({ t: tt, f: lad[idx], d: d }); tt += d + c.gap;
      }
      fits = tt + c.rel <= endT;
      }
      if (!fits) break;
      notes.forEach(function (nt, k) {
        var sig = blowNote(r, nt.f, k ? notes[k - 1].f : prev, nt.d, c);
        put(L, R, S(nt.t), sig, c.pan + (r() - 0.5) * 0.15, c.gain * (0.8 + 0.2 * r()));
      });
      prev = notes[notes.length - 1].f;
      t = tt + c.rest[0] + r() * (c.rest[1] - c.rest[0]);
    }
    room(L, R, c.room);
    return { L: L, R: R };
  }
  var MAJP = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3], DORIAN = [1, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 5 / 3, 16 / 9], DURGA = [1, 9 / 8, 4 / 3, 3 / 2, 5 / 3];
  function flute() {
    return melodic(131, { base: D3, scale: MAJP, lo: 293.66, hi: 1174.7, harm: [1, 0.32, 0.11, 0.05, 0.025, 0.012],
      vib: 0.0055, vibRate: 4.8, vibDelay: 0.25, att: 0.14, rel: 0.45, breath: 0.16, breathF: 2.2, chiff: 0.18,
      glideP: 0.15, glideT: [0.06, 0.12], durs: [0.9, 1.3, 1.8, 2.6, 3.4], gap: 0.06, phrase: [3, 6], rest: [2.2, 5], tail: 2.2,
      pan: -0.15, gain: 0.32, room: 0.6 });
  }
  function bansuri() {
    // Raga Durga flavour (Sa Re Ma Pa Dha) on D, long notes joined by meend glides, andolan on some notes.
    return melodic(141, { base: D3, scale: DURGA, lo: 220, hi: 880, harm: [1, 0.22, 0.07, 0.025, 0.01],
      vib: 0.006, vibRate: 5.2, vibDelay: 0.45, andolan: 0.25, att: 0.2, rel: 0.6, breath: 0.26, breathF: 2.6, chiff: 0.1,
      glideP: 0.6, glideT: [0.25, 0.55], durs: [1.2, 1.8, 2.4, 3.2, 4.2], gap: 0, phrase: [3, 7], rest: [2, 4.5], tail: 2.6,
      pan: 0.1, gain: 0.34, room: 0.7 });
  }
  function clarinet() {
    // Chalumeau-to-clarion range, odd harmonics dominate (closed cylindrical bore).
    return melodic(151, { base: D3, scale: DORIAN, lo: 146.83, hi: 587.33, harm: [1, 0.04, 0.5, 0.035, 0.28, 0.03, 0.15, 0.02, 0.08, 0.012, 0.04, 0.008, 0.02],
      vib: 0.0025, vibRate: 4.6, vibDelay: 0.5, att: 0.09, rel: 0.4, breath: 0.045, breathF: 3.5, chiff: 0.04,
      glideP: 0.08, glideT: [0.05, 0.09], durs: [0.8, 1.2, 1.6, 2.4, 3.2], gap: 0.05, phrase: [4, 7], rest: [1.8, 4], tail: 2,
      pan: 0.15, gain: 0.26, room: 0.55 });
  }
  // Didgeridoo on D2: continuous buzzing drone whose vowel formants keep changing, breath pulses on a 110 BPM groove,
  // circular-breathing sniffs, and occasional "toots" on the overtone. Whole cycles per loop, so the drone itself is seamless.
  function didgeridoo() {
    var r = rng(161), f0 = Math.round(D3 / 2 * LOOP) / LOOP, STEP = 60 / 110 / 4, BARS = Math.round(LOOP / (STEP * 16)), i, j;
    var V = [[300, 800], [450, 950], [700, 1150], [550, 1700], [350, 2200], [250, 1300], [600, 1000]];
    var PAT = ["x...x...x...x...", "x..x..x.x..x..x.", "x.x...x.x.x...x.", "x...x.x...x.x.x.", "x..x.x..x..x.x..", "x.......x.......", "xx..x.x.xx..x.x."];
    var F1 = new Float32Array(M), F2 = new Float32Array(M), A = new Float32Array(M), t1 = new Float32Array(M), t2 = new Float32Array(M);
    var events = [], toots = [], sniffs = [], bar = 0, left = 0, pat = PAT[0], vseq = [0, 2];
    for (i = 0; i < M; i++) A[i] = 0.5;
    while (bar < BARS) {
      if (left <= 0) {
        left = Math.min(BARS - bar, 2 + Math.floor(r() * 3)); pat = pick(r, PAT);
        vseq = []; for (var k = 0, nv = 2 + Math.floor(r() * 3); k < nv; k++) vseq.push(Math.floor(r() * V.length));
        if (r() < 0.35) toots.push({ t: (bar + left - 1) * 16 * STEP + pick(r, [0, 8, 12]) * STEP, d: 0.25 + r() * 0.45 });
        if (r() < 0.6) sniffs.push((bar + left - 1) * 16 * STEP + 14 * STEP);
      }
      var vi = 0;
      for (var s = 0; s < 16; s++) if (pat[s] === "x") events.push({ t: (bar * 16 + s) * STEP, a: s % 4 === 0 ? 1 : 0.6, v: vseq[vi++ % vseq.length] });
      bar++; left--;
    }
    events.forEach(function (e) {
      var s0 = Math.floor(e.t * SR / CR), len = Math.floor(0.6 * SR / CR);
      for (j = 0; j < len; j++) { var tt = j * CR / SR; A[(s0 + j) % M] += 0.55 * e.a * Math.min(1, tt / 0.02) * Math.exp(-tt / 0.13); }
    });
    sniffs.forEach(function (st) {   // circular breathing: the drone thins out for a moment
      var s0 = Math.floor(st * SR / CR), len = Math.floor(0.28 * SR / CR);
      for (j = 0; j < len; j++) A[(s0 + j) % M] *= 1 - 0.6 * Math.sin(Math.PI * j / len);
    });
    for (var n = 0; n < events.length; n++) {
      var e = events[n], nx = events[(n + 1) % events.length], a0 = Math.floor(e.t * SR / CR), a1 = Math.floor(nx.t * SR / CR);
      if (a1 <= a0) a1 += M;
      for (j = a0; j < a1; j++) { t1[j % M] = V[e.v][0]; t2[j % M] = V[e.v][1]; }
    }
    var kf = 1 - Math.exp(-1 / (0.035 * SR / CR)), c1 = t1[M - 1], c2 = t2[M - 1];
    for (var pass = 0; pass < 2; pass++) for (j = 0; j < M; j++) { c1 += kf * (t1[j] - c1); c2 += kf * (t2[j] - c2); if (pass) { F1[j] = c1; F2[j] = c2; } }
    var H = 34, amps = [], src = new Float32Array(N), inc = f0 / SR;
    for (var h = 1; h <= H; h++) amps.push(Math.pow(h, -0.85) * (h % 2 ? 1 : 0.75));
    for (i = 0; i < N; i++) { var ph = i * inc, v = 0; for (h = 0; h < H; h++) v += amps[h] * sn(ph * (h + 1)); src[i] = v * 0.3; }
    var out = [];
    for (var c = 0; c < 2; c++) {
      var rr = rng(1610 + c), b1 = bq(src, BP, F1, 4 + c * 0.5), b2 = bq(src, BP, F2, 7), lo = bq(src, LP, 260, 0.7), br = bq(pink(rr), BP, F2, 2), y = new Float32Array(N);
      for (i = 0; i < N; i++) y[i] = lo[i] * 0.6 + b1[i] * 1.1 + b2[i] * 0.9 + br[i] * 0.05;
      out.push(mulCtl(y, A));
    }
    var L = out[0], R = out[1];
    toots.forEach(function (tt) {
      var sig = tone(tt.d, function (u) { return f0 * 3 * (1 + 0.02 * Math.sin(Math.PI * u)); }, function (u) { return Math.min(1, u * 8) * Math.min(1, (1 - u) * 5); }, 0.45, 0.25);
      put(L, R, S(tt.t), sig, 0, 0.22);
    });
    sniffs.forEach(function (st) {
      var sz = env(bqLin(noiseBurst(r, 0.22), BP, 1800, 1.5), function (u) { return Math.sin(Math.PI * u); });
      put(L, R, S(st), sz, 0, 0.05);
    });
    room(L, R, 0.35);
    return { L: L, R: R };
  }

  /* ---------- new animal, ambience, noise and number sounds (synth primary or MP3 fallback) ---------- */
  function stereoNoise(seed, maker) {
    return { L: maker(rng(seed)), R: maker(rng(seed + 1)) };
  }
  function whiteNoise() {
    var s = stereoNoise(201, function (r) { return white(r); });
    s.L = bq(s.L, HP, 30, 0.7); s.R = bq(s.R, HP, 30, 0.7);
    return s;
  }
  function pinkNoise() {
    var s = stereoNoise(211, function (r) { return pink(r); });
    s.L = bq(s.L, HP, 25, 0.7); s.R = bq(s.R, HP, 25, 0.7);
    return s;
  }
  function brownNoise() {
    var s = stereoNoise(221, function (r) { return brown(r); });
    s.L = bq(s.L, HP, 20, 0.7); s.R = bq(s.R, HP, 20, 0.7);
    return s;
  }
  function fan() {
    var out = [];
    for (var c = 0; c < 2; c++) {
      var rr = rng(231 + c), x = bq(pink(rr), LP, 900, 0.6);
      add(x, bq(brown(rr), LP, 220, 0.7), 0.55);
      add(x, bq(white(rr), BP, 1800, 0.8), 0.04);
      var blade = Math.round(28 * LOOP) / LOOP, i;
      for (i = 0; i < N; i++) {
        var m = 0.82 + 0.18 * Math.sin(TAU * blade * i / SR + c * 0.7);
        x[i] *= m;
      }
      out.push(x);
    }
    return { L: out[0], R: out[1] };
  }
  function hospitalBp() {
    var L = new Float32Array(N), R = new Float32Array(N), period = 1.2, t, f1 = 880, f2 = 659.25;
    function beep(f, dur) {
      return tone(dur, function () { return f; }, function (u) {
        var a = u < 0.08 ? u / 0.08 : Math.pow(1 - (u - 0.08) / 0.92, 1.4);
        return a;
      }, 0.08);
    }
    var a = beep(f1, 0.07), b = beep(f2, 0.08);
    for (t = 0.15; t < LOOP; t += period) {
      put(L, R, S(t), a, -0.05, 0.22);
      put(L, R, S(t + 0.16), b, 0.05, 0.2);
    }
    return { L: L, R: R };
  }
  function starGlow() {
    var r = rng(241), L = new Float32Array(N), R = new Float32Array(N), i, notes = [523.25, 659.25, 783.99, 987.77, 1174.7, 1318.5];
    notes.forEach(function (nf, ni) {
      var f = Math.round(nf * LOOP) / LOOP, w = walk(r, 0.07, 0.15, 1), shimmer = Math.round((0.07 + ni * 0.013) * LOOP) / LOOP;
      for (i = 0; i < N; i++) {
        var tt = i / SR, g = w[i >> 5] * (0.55 + 0.45 * Math.sin(TAU * shimmer * tt + ni));
        var v = (Math.sin(TAU * f * tt) + 0.18 * Math.sin(TAU * f * 2.003 * tt)) * g * 0.045;
        L[i] += v * (ni % 2 ? 0.7 : 1); R[i] += v * (ni % 2 ? 1 : 0.7);
      }
    });
    add(L, bq(pink(rng(242)), HP, 4000, 0.7), 0.012);
    add(R, bq(pink(rng(243)), HP, 4200, 0.7), 0.012);
    echo(L, R, 0.19, 0.27, 0.35, 0.28, 4500);
    return { L: L, R: R };
  }
  function forestTrees() {
    // Wood movement only: creaks, rubs, leaf ticks. No wind bed.
    var r = rng(251), L = new Float32Array(N), R = new Float32Array(N), t = 0.4;
    while (t < LOOP) {
      t += expo(r, 1.6);
      var kind = r(), pan = (r() * 2 - 1) * 0.7;
      if (kind < 0.45) {
        var f0 = 90 + r() * 70, dur = 0.35 + r() * 0.7;
        var creak = tone(dur, function (u) { return f0 * (1 - 0.18 * u) * (1 + 0.03 * Math.sin(TAU * 7 * u)); },
          function (u) { return Math.sin(Math.PI * u) * (0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, u * 3))); }, 0.35, 0.12);
        put(L, R, S(t), creak, pan, 0.16 + 0.1 * r());
      } else if (kind < 0.75) {
        var rub = bqLin(noiseBurst(r, 0.18 + r() * 0.25), BP, 700 + r() * 900, 2.2);
        env(rub, function (u) { return Math.sin(Math.PI * u) * (0.6 + 0.4 * Math.sin(u * 28)); });
        put(L, R, S(t), rub, pan, 0.07);
      } else {
        var leaf = bqLin(noiseBurst(r, 0.05 + r() * 0.06), HP, 2500, 0.7);
        env(leaf, function (u) { return Math.exp(-u * 6); });
        put(L, R, S(t), leaf, pan, 0.035);
      }
    }
    echo(L, R, 0.08, 0.12, 0.18, 0.12, 2800);
    return { L: L, R: R };
  }
  function socialGathering() {
    // Unintelligible murmur from formant-filtered noise. No dishes or glass.
    var out = [];
    for (var c = 0; c < 2; c++) {
      var rr = rng(261 + c), x = bq(pink(rr), BP, walk(rr, 0.35, 280, 720), 1.1);
      add(x, bq(pink(rr), BP, walk(rr, 0.28, 900, 1600), 1.4), 0.45);
      mulCtl(x, walk(rr, 0.5, 0.55, 1));
      out.push(x);
    }
    return { L: out[0], R: out[1] };
  }
  function bassoPriests() {
    var r = rng(271), L = new Float32Array(N), R = new Float32Array(N), i;
    var f0 = Math.round(82.41 * LOOP) / LOOP, f1 = Math.round(98 * LOOP) / LOOP, f2 = Math.round(110 * LOOP) / LOOP;
    var phrase = [f0, f0, f1, f0, f2, f1, f0], step = LOOP / 14;
    for (i = 0; i < N; i++) {
      var tt = i / SR, idx = Math.floor(tt / step) % phrase.length, f = phrase[idx];
      var local = (tt % step) / step, env = Math.sin(Math.PI * Math.min(1, local * 1.15)) * (local < 0.92 ? 1 : (1 - local) / 0.08);
      var v = 0, h;
      for (h = 1; h <= 8; h++) v += Math.sin(TAU * f * h * tt) / Math.pow(h, 1.15);
      v *= env * 0.09;
      L[i] += v; R[i] += v * 0.92;
    }
    echo(L, R, 0.21, 0.31, 0.42, 0.38, 1800);
    echo(L, R, 0.47, 0.61, 0.3, 0.22, 1400);
    return { L: L, R: R };
  }
  function nightCrickets() {
    // High, repetitive, not melodic. Distinct from the existing crickets id.
    var r = rng(281), L = scale(bq(pink(rng(282)), HP, 5000, 0.7), 0.04), R = scale(bq(pink(rng(283)), HP, 5200, 0.7), 0.04);
    for (var c = 0; c < 5; c++) {
      var fc = 7800 + r() * 1800, pd = 0.012, gap = 0.01, pan = r() * 2 - 1, A = 0.07 + 0.05 * r();
      var pulse = tone(pd, function () { return fc; }, function (u) { var s = Math.sin(Math.PI * u); return s * s; });
      var t = r() * 0.2, end = t + LOOP;
      while (t < end) {
        put(L, R, S(t), pulse, pan, A);
        t += pd + gap + r() * 0.004;
      }
    }
    return { L: L, R: R };
  }
  function seagulls() {
    var r = rng(291), L = scale(bq(pink(rng(292)), LP, 800, 0.7), 0.08), R = scale(bq(pink(rng(293)), LP, 800, 0.7), 0.08), t = 0.3;
    while (t < LOOP) {
      t += expo(r, 0.85);
      var f0 = 900 + r() * 700, dur = 0.18 + r() * 0.22, pan = (r() * 2 - 1) * 0.8;
      var call = tone(dur, function (u) { return f0 * (1.15 - 0.45 * u); }, function (u) { return Math.sin(Math.PI * u); }, 0.25, 0.1);
      put(L, R, S(t), call, pan, 0.12 + 0.08 * r());
    }
    echo(L, R, 0.12, 0.18, 0.22, 0.16, 3500);
    return { L: L, R: R };
  }
  function dolphins() {
    var r = rng(301), L = scale(bq(brown(rng(302)), LP, 400, 0.7), 0.12), R = scale(bq(brown(rng(303)), LP, 400, 0.7), 0.12), t = 0.2;
    while (t < LOOP) {
      t += expo(r, 0.35);
      var pan = (r() * 2 - 1) * 0.7;
      if (r() < 0.55) {
        var click = env(bqLin(noiseBurst(r, 0.012), BP, 4000 + r() * 3000, 2), function (u) { return Math.exp(-u * 8); });
        put(L, R, S(t), click, pan, 0.08);
      } else {
        var f0 = 1800 + r() * 2200, dur = 0.18 + r() * 0.25;
        var wh = tone(dur, function (u) { return f0 * (1 + 0.35 * Math.sin(Math.PI * u)); }, function (u) { return Math.sin(Math.PI * u); }, 0.1);
        put(L, R, S(t), wh, pan, 0.1);
      }
    }
    return { L: L, R: R };
  }
  function whales() {
    var r = rng(311), L = new Float32Array(N), R = new Float32Array(N), t = 1;
    while (t < LOOP) {
      var f0 = 70 + r() * 50, dur = 2.2 + r() * 2.4, pan = (r() * 2 - 1) * 0.4;
      var moan = tone(dur, function (u) { return f0 * (1 + 0.25 * Math.sin(Math.PI * u)); }, function (u) { return Math.pow(Math.sin(Math.PI * u), 0.7); }, 0.4, 0.15);
      put(L, R, S(t), moan, pan, 0.28);
      t += dur + 1.5 + r() * 3;
    }
    echo(L, R, 0.4, 0.55, 0.35, 0.25, 600);
    return { L: L, R: R };
  }
  function bears() {
    var r = rng(321), L = scale(bq(brown(rng(322)), LP, 250, 0.7), 0.1), R = scale(bq(brown(rng(323)), LP, 250, 0.7), 0.1), t = 1.2;
    while (t < LOOP) {
      t += expo(r, 3.2);
      var pan = (r() * 2 - 1) * 0.5, dur = 0.4 + r() * 0.6, f0 = 80 + r() * 40;
      var huff = tone(dur, function (u) { return f0 * (1 - 0.1 * u); }, function (u) { return Math.sin(Math.PI * u); }, 0.5, 0.2);
      var nz = env(bqLin(noiseBurst(r, dur), BP, 400, 0.8), function (u) { return Math.sin(Math.PI * u); });
      for (var j = 0; j < huff.length; j++) huff[j] += nz[j] * 0.4;
      put(L, R, S(t), huff, pan, 0.2);
    }
    return { L: L, R: R };
  }
  function texasWolves() {
    var r = rng(331), L = scale(bq(brown(rng(332)), LP, 200, 0.7), 0.06), R = scale(bq(brown(rng(333)), LP, 200, 0.7), 0.06), t = 1.5;
    while (t < LOOP) {
      var pan = (r() * 2 - 1) * 0.6, f0 = 280 + r() * 80, dur = 1.6 + r() * 1.4;
      var howl = tone(dur, function (u) { return f0 * (0.85 + 0.4 * Math.sin(Math.PI * u)); }, function (u) { return Math.pow(Math.sin(Math.PI * u), 0.6); }, 0.25, 0.08);
      put(L, R, S(t), howl, pan, 0.16);
      if (r() < 0.6) put(L, R, S(t + 0.4), howl, -pan, 0.1);
      t += dur + 3 + r() * 4;
    }
    echo(L, R, 0.28, 0.4, 0.3, 0.22, 1800);
    return { L: L, R: R };
  }
  function catPurr(seed, fPurr, bright, breath) {
    var out = [];
    for (var c = 0; c < 2; c++) {
      var rr = rng(seed + c), x = bq(brown(rr), LP, bright, 0.7), i;
      var fp = Math.round(fPurr * LOOP) / LOOP, br = Math.round(breath * LOOP) / LOOP;
      for (i = 0; i < N; i++) {
        var tt = i / SR;
        var purr = 0.55 + 0.45 * Math.sin(TAU * fp * tt);
        var inhale = 0.7 + 0.3 * Math.sin(TAU * br * tt + c);
        x[i] *= purr * inhale;
      }
      add(x, bq(pink(rr), BP, bright * 1.6, 0.8), 0.08);
      out.push(x);
    }
    return { L: out[0], R: out[1] };
  }
  function catPurrSoft() { return catPurr(341, 24, 280, 0.28); }
  function catPurrWarm() { return catPurr(351, 26, 420, 0.33); }
  function catPurrDeep() { return catPurr(361, 20, 180, 0.22); }
  function numberTone(seed, digits, base, pulseHz, gain) {
    var L = new Float32Array(N), R = new Float32Array(N), i, n = digits.length;
    var step = LOOP / (n * 2);
    for (i = 0; i < N; i++) {
      var tt = i / SR, idx = Math.floor(tt / step) % n, d = digits[idx];
      var f = Math.round(base * Math.pow(2, d / 12) * LOOP) / LOOP;
      var local = (tt % step) / step, env = 0.35 + 0.65 * Math.pow(Math.sin(Math.PI * local), 1.2);
      var pulse = 0.75 + 0.25 * Math.sin(TAU * pulseHz * tt);
      var v = (Math.sin(TAU * f * tt) + 0.22 * Math.sin(TAU * f * 2 * tt) + 0.08 * Math.sin(TAU * f * 3 * tt)) * env * pulse * gain;
      L[i] += v; R[i] += v * 0.9;
      var drone = Math.sin(TAU * (Math.round(base * 0.5 * LOOP) / LOOP) * tt) * 0.03;
      L[i] += drone; R[i] += drone;
    }
    echo(L, R, 0.16, 0.23, 0.28, 0.2, 2400);
    return { L: L, R: R };
  }
  function numEuler() { return numberTone(371, [2, 7, 1, 8, 2, 8, 1, 8, 2, 8, 4, 5, 9, 0, 4, 5], 196, 0.5, 0.07); }
  function numPi() { return numberTone(381, [3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3], 220, 0.25, 0.07); }
  function numPhi() { return numberTone(391, [1, 6, 1, 8, 0, 3, 3, 9, 8, 8, 7, 4, 9, 8, 9, 5], 174.61, 1 / 1.6180339887, 0.07); }
  function numFibonacci() { return numberTone(401, [1, 1, 2, 3, 5, 8, 3, 1, 4, 5, 9, 4, 3, 7, 1, 8], 164.81, 0.125, 0.07); }

  var DEFS = {
    ocean: [ocean, 1], river: [river, 0.9], waterfall: [waterfall, 0.85], rain: [rain, 0.9], thunder: [thunder, 1],
    crickets: [crickets, 0.6], fireplace: [fireplace, 0.95], birds: [birds, 0.7], dinosaurs: [dinosaurs, 0.85], aliens: [aliens, 0.75], jawharp: [jawharp, 0.8],
    didgeridoo: [didgeridoo, 0.9], flute: [flute, 0.7], bansuri: [bansuri, 0.7], clarinet: [clarinet, 0.7],
    seagulls: [seagulls, 0.75], dolphins: [dolphins, 0.7], whales: [whales, 0.85], bears: [bears, 0.8], "texas-wolves": [texasWolves, 0.75],
    "cat-purr-soft": [catPurrSoft, 0.7], "cat-purr-warm": [catPurrWarm, 0.7], "cat-purr-deep": [catPurrDeep, 0.75], "night-crickets": [nightCrickets, 0.55],
    "forest-trees": [forestTrees, 0.7], "hospital-bp": [hospitalBp, 0.55], fan: [fan, 0.8], "star-glow": [starGlow, 0.65],
    "social-gathering": [socialGathering, 0.7], "basso-priests": [bassoPriests, 0.75],
    "white-noise": [whiteNoise, 0.7], "pink-noise": [pinkNoise, 0.7], "brown-noise": [brownNoise, 0.75],
    "num-euler": [numEuler, 0.6], "num-pi": [numPi, 0.6], "num-phi": [numPhi, 0.6], "num-fibonacci": [numFibonacci, 0.6]
  };

  // Loudness-match: scale so the 90th percentile of 0.5 s RMS hits a common target, then a soft limiter.
  function finish(res, factor) {
    var L = bq(res.L, HP, 25, 0.7), R = bq(res.R, HP, 25, 0.7), w = SR / 2, rms = [], i, j;
    for (i = 0; i + w <= N; i += w) { var s = 0; for (j = i; j < i + w; j++) s += L[j] * L[j] + R[j] * R[j]; rms.push(Math.sqrt(s / (2 * w))); }
    rms.sort(function (a, b) { return a - b; });
    var p90 = rms[Math.floor(rms.length * 0.9)] || 1e-6, g = 0.12 * factor / p90, oL = new Int16Array(N), oR = new Int16Array(N);
    function lim(x) { var a = Math.abs(x); if (a > 0.7) a = 0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3); return (x < 0 ? -a : a) * 32767; }
    for (i = 0; i < N; i++) { oL[i] = lim(L[i] * g); oR[i] = lim(R[i] * g); }
    return { L: oL, R: oR, flashes: res.flashes || [] };
  }
  function render(id) { var d = DEFS[id]; if (!d) throw new Error("unknown sound " + id); return finish(d[0](), d[1]); }

  var API = { SR: SR, LOOP: LOOP, N: N, ids: Object.keys(DEFS), render: render };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else if (typeof window !== "undefined") window.RGSynth = API;
  else if (typeof self !== "undefined") {
    self.onmessage = function (e) {
      var id = e.data && e.data.id;
      try { var o = render(id); self.postMessage({ id: id, L: o.L, R: o.R, flashes: o.flashes }, [o.L.buffer, o.R.buffer]); }
      catch (err) { self.postMessage({ id: id, error: String(err && err.message || err) }); }
    };
  }
})();
