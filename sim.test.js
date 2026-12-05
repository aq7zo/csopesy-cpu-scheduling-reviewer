// Scheduler checks. Run: node sim.test.js
// Pulls simulate()/simulateMulti() straight out of index.html so the page and the tests never drift.
const fs = require("fs"), assert = require("assert");
const html = fs.readFileSync(__dirname + "/index.html", "utf8");
const src = html.slice(html.indexOf("/* ---------- simulation ---------- */"), html.indexOf("/* ---------- render ---------- */"));
const { simulate, simulateMulti } = new Function(src + "return{simulate,simulateMulti}")();

const QUIZ = [{id:"P1",at:0,bt:10,pr:3},{id:"P2",at:1,bt:5,pr:1},{id:"P3",at:3,bt:2,pr:4},{id:"P4",at:5,bt:8,pr:2},{id:"P5",at:7,bt:6,pr:5}];
const EXAM = [{id:"P1",at:0,bt:8,pr:1},{id:"P2",at:2,bt:6,pr:2},{id:"P3",at:3,bt:2,pr:3},{id:"P4",at:5,bt:4,pr:4},{id:"P5",at:8,bt:5,pr:5}];
const cts = r => r.P.map(p => p.ct);

// per-tick grid: grid[c][t] = process id or "0"
function grid(r, k) {
  const T = r.steps.length ? r.steps[r.steps.length - 1].e : 0, g = [...Array(k)].map(() => Array(T).fill("0"));
  for (const x of r.steps) for (let t = x.s; t < x.e; t++)
    if (x.lanes) x.lanes.forEach((l, c) => { if (l) g[c][t] = l.p }); else if (x.p) g[0][t] = x.p;
  return g;
}

// 1. hand-worked single-core answers on the quiz data (CT per process)
assert.deepStrictEqual(cts(simulate(QUIZ, "fcfs", 2)), [10, 15, 17, 25, 31], "FCFS");
assert.deepStrictEqual(cts(simulate(QUIZ, "sjf", 2)), [10, 17, 12, 31, 23], "SJF");
assert.deepStrictEqual(cts(simulate(QUIZ, "prio", 2)), [10, 15, 25, 23, 31], "Priority");
assert.deepStrictEqual(cts(simulate(QUIZ, "srtf", 2)), [31, 8, 5, 22, 14], "SRTF");
assert.deepStrictEqual(cts(simulate(QUIZ, "rr", 2)), [27, 17, 8, 31, 29], "RR q=2");

// 2. the midterm exam: preemptive SJF on 2 CPUs, answer key cell by cell
const exam = simulate(EXAM, "srtf", 2, 2), eg = grid(exam, 2);
assert.deepStrictEqual(eg[0].join(" "), "P1 P1 P1 P1 P1 P1 P1 P1 P2 P2 P2 P2 P2 0", "exam CPU0");
assert.deepStrictEqual(eg[1].join(" "), "0 0 P2 P3 P3 P4 P4 P4 P4 P5 P5 P5 P5 P5", "exam CPU1");
assert.deepStrictEqual(cts(exam), [8, 13, 5, 9, 14], "exam CT");

// 3. hand-worked 2-core answers for the other algorithms on the exam data
assert.deepStrictEqual(cts(simulate(EXAM, "fcfs", 2, 2)), [8, 8, 10, 12, 15], "FCFS x2");
assert.deepStrictEqual(cts(simulate(EXAM, "rr", 2, 2)), [12, 10, 6, 12, 15], "RR q=2 x2");
assert.deepStrictEqual(grid(simulate(EXAM, "rr", 2, 2), 2).map(r => r.join(" ")),
  ["P1 P1 P2 P2 P3 P3 P1 P1 P2 P2 P1 P1 P5 P5 P5", "0 0 P1 P1 P2 P2 P4 P4 P5 P5 P4 P4 0 0 0"], "RR x2 grid");

// 4. randomized: multi-core engine at k=1 must agree with the original single-core engine,
//    and every k must satisfy the scheduling invariants
const rnd = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
let cases = 0;
for (let iter = 0; iter < 3000; iter++) {
  const n = rnd(1, 7), ps = [...Array(n)].map((_, i) => ({ id: "P" + (i + 1), at: rnd(0, 8), bt: rnd(1, 9), pr: rnd(1, 4) }));
  const q = rnd(1, 4);
  for (const algo of ["fcfs", "sjf", "prio", "srtf", "rr"]) {
    const one = simulate(ps, algo, q), multi1 = simulateMulti(ps, algo, q, 1);
    const tag = `${algo} q=${q} ${JSON.stringify(ps)}`;
    assert.deepStrictEqual(cts(multi1), cts(one), "k=1 CT mismatch " + tag);
    assert.deepStrictEqual(multi1.P.map(p => p.first), one.P.map(p => p.first), "k=1 start mismatch " + tag);
    assert.deepStrictEqual(grid(multi1, 1), grid(one, 1), "k=1 timeline mismatch " + tag);
    for (let k = 1; k <= 4; k++) {
      const r = simulate(ps, algo, q, k), g = grid(r, k), T = g[0].length, tagk = tag + " k=" + k;
      const rem = Object.fromEntries(ps.map(p => [p.id, p.bt])), prev = new Set();
      for (let t = 0; t < T; t++) {
        const on = g.map(row => row[t]).filter(x => x !== "0");
        assert.strictEqual(new Set(on).size, on.length, "process on two CPUs " + tagk);
        const ready = ps.filter(p => p.at <= t && rem[p.id] > 0);
        on.forEach(id => assert.ok(ready.some(p => p.id === id), `${id} runs before arrival or after finishing at ${t} ` + tagk));
        assert.strictEqual(on.length, Math.min(k, ready.length), `CPU idle while a process waits at ${t} ` + tagk);
        if (algo === "srtf") { // the k smallest remaining times run; ties: running keeps, then earlier arrival, then lower number
          const want = [...ready].sort((a, b) => rem[a.id] - rem[b.id] || prev.has(b.id) - prev.has(a.id) || a.at - b.at || ps.indexOf(a) - ps.indexOf(b)).slice(0, k).map(p => p.id);
          assert.deepStrictEqual(new Set(on), new Set(want), `SRTF picked wrong set at ${t} ` + tagk);
        }
        prev.clear(); on.forEach(id => { prev.add(id); rem[id]-- });
      }
      ps.forEach((p, i) => {
        assert.strictEqual(rem[p.id], 0, p.id + " did not get its full burst " + tagk);
        const ticks = g.flatMap((row, c) => row.map((x, t) => x === p.id ? [c, t] : null)).filter(Boolean);
        assert.strictEqual(r.P[i].first, Math.min(...ticks.map(x => x[1])), "Start wrong " + tagk);
        assert.strictEqual(r.P[i].ct, Math.max(...ticks.map(x => x[1])) + 1, "CT wrong " + tagk);
        if (["fcfs", "sjf", "prio"].includes(algo)) { // non-preemptive: one unbroken run on one CPU
          assert.strictEqual(new Set(ticks.map(x => x[0])).size, 1, p.id + " switched CPU " + tagk);
          assert.strictEqual(r.P[i].ct - r.P[i].first, p.bt, p.id + " was interrupted " + tagk);
        }
      });
      if (algo === "rr") g.forEach(row => { // no CPU runs the same process longer than q while others wait
        for (let t = 0, run = 0; t < T; t++) {
          run = t && row[t] === row[t - 1] && row[t] !== "0" ? run + 1 : 1;
          if (run > q) { // quantum ran out and it kept the CPU: only allowed if nobody else was waiting
            const waiting = r.P.filter(p => p.at <= t && p.ct > t && !g.some(r2 => r2[t] === p.id));
            assert.strictEqual(waiting.length, 0, `RR ran ${row[t]} past q at ${t} ` + tagk);
            run = 1; // a new turn starts here
          }
        }
      });
      cases++;
    }
  }
}
console.log(`all checks passed (${cases} randomized runs)`);
