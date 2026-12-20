// Demo content pack: a small, public example of the pack format.
// Real packs live outside this repository and are published encrypted
// (see README.md).

const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = a => a[ri(0, a.length - 1)];

export default {
  id: 'demo',
  lang: 'en',
  locale: 'en-GB',
  subjects: {
    ar: {name: 'Arithmetic', abbr: 'Ar', color: '#2f6fe0', text: ['#1f5fbf', '#8fbaff']},
    sp: {name: 'Space', abbr: 'Sp', color: '#e0731f', text: ['#b0560f', '#ffb27a']},
  },
  levels: {g: 'Basic', u: 'Challenge'},
  // Static questions. Multiple choice: o = options, a = index of the right one.
  // Numeric: n = accepted answers as strings, u = optional unit. e = explanation.
  questions: [
    {id: 'sp1', s: 'sp', l: 'g', q: 'Which planet is closest to the Sun?', o: ['Venus', 'Mercury', 'Mars', 'Earth'], a: 1, e: 'Mercury orbits closest to the Sun.'},
    {id: 'sp2', s: 'sp', l: 'g', q: 'What does the Moon mainly reflect?', o: ['Sunlight', 'Starlight', 'Earth\'s heat', 'Its own light'], a: 0, e: 'The Moon gives off no light of its own; it reflects sunlight.'},
    {id: 'sp3', s: 'sp', l: 'u', f: 1, q: 'Why do we have seasons on Earth?', o: ['Earth\'s distance to the Sun changes a lot', 'Earth\'s axis is tilted', 'The Sun gets hotter in summer', 'The Moon blocks sunlight in winter'], a: 1, e: 'The tilt of Earth\'s axis changes how directly sunlight hits each hemisphere during the year.'},
    {id: 'sp4', s: 'sp', l: 'u', q: 'Light from the Sun takes about 8 minutes to reach Earth. About how many seconds is that?', n: ['480'], u: 's', e: '8 · 60 = 480 seconds.'},
  ],
  // Generators make a fresh question each time: return {q, e} plus {o, a} or {n, u}.
  generators: [
    {s: 'ar', l: 'g', k: 'add', f: () => {const a = ri(100, 999), b = ri(100, 999); return {q: `What is ${a} + ${b}?`, n: [a + b], e: `${a} + ${b} = ${a + b}.`}}},
    {s: 'ar', l: 'g', k: 'sub', f: () => {const a = ri(500, 999), b = ri(100, a - 1); return {q: `What is ${a} − ${b}?`, n: [a - b], e: `${a} − ${b} = ${a - b}. Check: ${b} + ${a - b} = ${a}.`}}},
    {s: 'ar', l: 'u', k: 'mul', f: () => {const a = ri(12, 99), b = ri(3, 9); return {q: `What is ${a} · ${b}?`, n: [a * b], e: `${a} · ${b} = ${a * b}.`}}},
    {s: 'ar', l: 'u', k: 'pct', f: () => {const p = pick([10, 20, 25, 50]), N = ri(2, 20) * 20; return {q: `What is ${p} % of ${N}?`, n: [N * p / 100], e: `${p} % of ${N} = ${N} · ${p} / 100 = ${N * p / 100}.`}}},
  ],
  genRate: {ar: 1, '*': 0},
};
