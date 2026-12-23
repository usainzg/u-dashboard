/* Run analysis. Pure functions: Suunto tool output in, numbers out. */
const RunAnalysis = (() => {
  const RUNS = new Set(["TrailRunning", "Running", "Treadmill", "TrackRunning"]);
  const isRun = w => RUNS.has(w.activityName);
  const median = a => {
    if (!a.length) return null;
    const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);

  /* Minetti et al. 2002: energy cost of running by grade, relative to flat. */
  const cost = g => {
    const i = Math.max(-0.35, Math.min(0.35, g));
    return (155.4 * i ** 5 - 30.4 * i ** 4 - 43.3 * i ** 3 + 46.3 * i ** 2 + 19.5 * i + 3.6) / 3.6;
  };

  /* Table of windows -> rows with grade, grade-adjusted speed, walking flag. */
  function rows(samples) {
    const ix = Object.fromEntries(samples.fields.map((f, i) => [f, i]));
    const step = samples.windowDuration, end = samples.elapsedDuration;
    const get = (r, f) => (ix[f] === undefined ? null : r[ix[f]]);
    let prev = 0;
    const out = samples.data.map((r, i) => {
      const t = i * step, d1 = get(r, "endDistance") ?? prev, d0 = prev;
      prev = d1;
      return { t, dt: Math.min(step, end - t), d0, d1, d: (d0 + d1) / 2,
        hr: get(r, "avgHeartRate"), v: get(r, "avgSpeed") ?? 0, cad: get(r, "avgCadence"), alt: get(r, "avgAltitude") };
    });
    const pts = out.filter(r => r.alt !== null);
    const altAt = d => {
      if (!pts.length) return null;
      let lo = 0, hi = pts.length - 1;
      if (d <= pts[0].d) return pts[0].alt;
      if (d >= pts[hi].d) return pts[hi].alt;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].d <= d) lo = m; else hi = m; }
      const a = pts[lo], b = pts[hi];
      return b.d === a.d ? b.alt : a.alt + (b.alt - a.alt) * (d - a.d) / (b.d - a.d);
    };
    const last = out.length ? out[out.length - 1].d1 : 0;
    for (const r of out) {
      const a = Math.max(0, r.d - 50), b = Math.min(last, r.d + 50);
      r.grade = pts.length && b - a > 20 ? (altAt(b) - altAt(a)) / (b - a) : 0;
      r.moving = r.v > 0.5;
      r.walk = r.moving && r.cad !== null && r.cad > 0.6 && r.cad < 1.15 && r.v < 2.2;
      r.gap = r.v * cost(r.grade);
    }
    return out;
  }

  /* Climbs and descents: turning points that reverse by at least `rev` metres. */
  function hills(rs, { rev = 8, minGain = 25, minGrade = 0.025 } = {}) {
    const p = rs.map((r, i) => ({ i, a: r.alt })).filter(x => x.a !== null);
    if (p.length < 3) return [];
    const turns = [];
    let lo = p[0], hi = p[0], dir = 0;
    for (const x of p) {
      if (dir >= 0 && x.a > hi.a) hi = x;
      if (dir <= 0 && x.a < lo.a) lo = x;
      if (dir === 0) {
        if (x.a - lo.a >= rev) { turns.push(lo); dir = 1; hi = x; }
        else if (hi.a - x.a >= rev) { turns.push(hi); dir = -1; lo = x; }
      } else if (dir === 1 && hi.a - x.a >= rev) { turns.push(hi); dir = -1; lo = x; }
      else if (dir === -1 && x.a - lo.a >= rev) { turns.push(lo); dir = 1; hi = x; }
    }
    if (dir) turns.push(dir === 1 ? hi : lo);
    const out = [];
    for (let k = 1; k < turns.length; k++) {
      const a = turns[k - 1], b = turns[k], part = rs.slice(a.i, b.i + 1);
      const len = rs[b.i].d - rs[a.i].d, gain = b.a - a.a;
      if (len <= 0 || Math.abs(gain) < minGain || Math.abs(gain / len) < minGrade) continue;
      out.push({ up: gain > 0, d0: rs[a.i].d, d1: rs[b.i].d, len, gain, grade: gain / len, ...stats(part), vam: Math.abs(gain) / (rs[b.i].t - rs[a.i].t) * 3600 });
    }
    return out;
  }

  function stats(part) {
    const mv = part.filter(r => r.moving), time = sum(mv, r => r.dt);
    const h = mv.filter(r => r.hr !== null), ht = sum(h, r => r.dt);
    const dist = sum(mv, r => r.v * r.dt), gd = sum(mv, r => r.gap * r.dt);
    const beats = sum(h, r => r.hr / 60 * r.dt);
    return { time, stopped: sum(part, r => r.dt) - time, speed: time ? dist / time : null, gap: time ? gd / time : null,
      hr: ht ? sum(h, r => r.hr * r.dt) / ht : null,
      walk: time ? sum(mv.filter(r => r.walk), r => r.dt) / time : 0,
      perBeat: beats ? sum(h, r => r.gap * r.dt) / beats : null };
  }

  const BINS = [[0, .03], [.03, .06], [.06, .09], [.09, .12], [.12, .15], [.15, 9]];
  const walkByGrade = rs => BINS.map(([a, b]) => {
    const s = rs.filter(r => r.moving && r.cad !== null && r.grade >= a && r.grade < b);
    const time = sum(s, r => r.dt), walk = sum(s.filter(r => r.walk), r => r.dt);
    return { a, b, time, walk, share: time ? walk / time : null };
  });
  /* Uphill grade that best separates running from walking. */
  function switchGrade(rs) {
    const s = rs.filter(r => r.moving && r.cad !== null && r.grade > 0);
    const w = sum(s.filter(r => r.walk), r => r.dt), n = sum(s, r => r.dt) - w;
    if (w < 180 || n < 180) return null;
    let best = null;
    for (let g = 0.02; g <= 0.3; g += 0.005) {
      const miss = sum(s.filter(r => r.walk && r.grade < g), r => r.dt) / w, bad = sum(s.filter(r => !r.walk && r.grade >= g), r => r.dt) / n;
      if (!best || miss + bad < best.err) best = { g, err: miss + bad };
    }
    return best.err < 0.5 ? best.g : null;
  }

  /* One point per minute of steady running, for heart rate against grade-adjusted speed.
     Skips the first 8 minutes, walking, stops, steep downhill and very steep uphill. */
  function minutes(rs) {
    const by = new Map();
    for (const r of rs) { const k = Math.floor(r.t / 60); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    const out = [];
    for (const [k, g] of by) {
      if (k < 8 || g.some(r => !r.moving || r.walk || r.hr === null || r.grade < -0.03 || r.grade > 0.12)) continue;
      const time = sum(g, r => r.dt);
      if (time < 40) continue;
      out.push({ t: k * 60, gap: sum(g, r => r.gap * r.dt) / time, hr: sum(g, r => r.hr * r.dt) / time });
    }
    return out;
  }
  /* Mean heart-rate difference at matched grade-adjusted speed. */
  function hrDelta(now, past) {
    const key = p => Math.round(p.gap / 0.25), bins = new Map();
    for (const p of past) { if (!bins.has(key(p))) bins.set(key(p), []); bins.get(key(p)).push(p.hr); }
    const d = now.filter(p => (bins.get(key(p)) || []).length >= 5).map(p => p.hr - median(bins.get(key(p))));
    return d.length >= 8 ? { bpm: sum(d, x => x) / d.length, n: d.length } : null;
  }

  /* Overall difference plus the spread against each earlier run. It only counts as
     different when at least 4 runs compare, 80% of them agree, and it is 3+ bpm. */
  function compare(now, runs) {
    const all = hrDelta(now, runs.flat());
    if (!all) return null;
    const each = runs.map(r => hrDelta(now, r)).filter(Boolean).map(d => d.bpm);
    const agree = each.filter(b => Math.sign(b) === Math.sign(all.bpm)).length;
    return { ...all, lo: each.length ? Math.min(...each) : null, hi: each.length ? Math.max(...each) : null, runs: each.length,
      clear: each.length >= 4 && agree >= each.length * .8 && Math.abs(all.bpm) >= 3 };
  }

  const band = (hr, z) => (hr < z.zone3 ? "easy" : hr < z.zone4 ? "steady" : "hard");
  /* Earlier runs with the same intensity band and a comparable duration. */
  function similar(w, all, z, bad, n = 6) {
    if (!w.hrAvgValue) return [];
    return all.filter(o => isRun(o) && o.workoutId !== w.workoutId && o.startTime < w.startTime && o.hrAvgValue && !bad.has(o.workoutId)
      && band(o.hrAvgValue, z) === band(w.hrAvgValue, z)
      && o.totalTimeSeconds > w.totalTimeSeconds * .6 && o.totalTimeSeconds < w.totalTimeSeconds * 1.6)
      .sort((a, b) => (a.startTime < b.startTime ? 1 : -1)).slice(0, n);
  }

  const rate = w => w.tss.trainingStressScore / (w.totalTimeSeconds / 3600);
  /* Warnings that need only the workout list. */
  function listWarnings(all) {
    const runs = all.filter(w => isRun(w) && w.totalTimeSeconds >= 900), out = [];
    for (const w of runs) {
      if (!w.hrAvgValue) { out.push({ id: w.workoutId, start: w.startTime, kind: "No heart rate", text: "The run has no heart-rate summary, so its load is not comparable." }); continue; }
      if (!w.tss) continue;
      const peers = runs.filter(o => o !== w && o.hrAvgValue && o.tss && Math.abs(o.hrAvgValue - w.hrAvgValue) <= 5);
      if (peers.length < 4) continue;
      const m = median(peers.map(rate)), r = rate(w) / m;
      if (r < .65 || r > 1.5) out.push({ id: w.workoutId, start: w.startTime, kind: r < 1 ? "Load looks too low" : "Load looks too high",
        text: `Load is ${Math.round(w.tss.trainingStressScore)}, but runs at a similar heart rate would give about ${Math.round(m * w.totalTimeSeconds / 3600)} for this duration.` });
    }
    return out;
  }
  /* Warnings from the streams of one run. */
  function streamWarnings(rs) {
    const out = [];
    let gap = 0, start = 0, worst = null;
    for (const r of rs) {
      if (r.hr === null) { if (!gap) start = r.t; gap += r.dt; if (!worst || gap > worst.gap) worst = { gap, start }; } else gap = 0;
    }
    if (worst && worst.gap >= 120) out.push({ kind: "Heart rate dropped out", text: `No heart rate for ${Math.round(worst.gap / 60)} min, starting ${Math.round(worst.start / 60)} min in. Averages and load only reflect the rest.` });
    const step = rs[0] ? rs[0].dt : 99;
    if (step <= 10) {
      const jumps = [];
      for (let i = 6; i + 3 < rs.length; i++) {
        const a = rs[i], b = rs[i + 2];
        if (a.t < 300 || a.hr === null || b.hr === null || b.hr - a.hr < 25) continue;
        const before = rs.slice(i - 3, i + 1), after = rs.slice(i, i + 4);
        const m = (s, f) => sum(s, f) / s.length;
        const flat = (f, tol) => Math.abs(m(after, f) - m(before, f)) <= tol * Math.max(.1, m(before, f));
        if (flat(r => r.v, .12) && flat(r => r.cad ?? 0, .08)) { jumps.push(a.t); i += 6; }
      }
      if (jumps.length) out.push({ kind: "Sudden heart-rate jump", text: `Heart rate rose 25+ bpm within 20 s at steady pace and cadence, at ${jumps.map(t => Math.round(t / 60) + " min").join(", ")}. Likely a sensor error.` });
    }
    return out;
  }

  /* Monday-based weeks from the local date part of startTime. */
  function weeks(all, today, n = 12) {
    const day = s => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
    const monday = x => x - ((x + 3) % 7), last = monday(day(today));
    const out = Array.from({ length: n }, (_, i) => ({ start: new Date((last - 7 * (n - 1 - i)) * 864e5).toISOString().slice(0, 10), run: 0, other: 0, km: 0, runs: 0, time: 0 }));
    for (const w of all) {
      const i = n - 1 - (last - monday(day(w.startTime))) / 7;
      if (i < 0 || i >= n) continue;
      const l = w.tss ? w.tss.trainingStressScore : 0;
      if (isRun(w)) { out[i].run += l; out[i].km += (w.totalDistance || 0) / 1000; out[i].runs++; out[i].time += w.totalTimeSeconds; } else out[i].other += l;
    }
    return out;
  }

  return { isRun, median, cost, rows, hills, stats, walkByGrade, switchGrade, minutes, hrDelta, compare, band, similar, listWarnings, streamWarnings, weeks };
})();
if (typeof module !== "undefined") module.exports = RunAnalysis;
