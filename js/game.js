// Climb to Space: a roguelike climbing quiz.
//
// The player climbs from the ground to a space station along a randomly
// generated map. Every node is a question; a wrong answer costs a life and
// sends the player back. All learning content (subjects, questions,
// generators, UI language) comes from a content pack, see README.md.

import {loadPack} from './packs.js';
import {initMultiplayer, ICON_EXIT} from './multiplayer.js';

const $ = i => document.getElementById(i);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
// Normalise a typed numeric answer: unicode minus, spaces, decimal comma, trailing unit.
const norm = v => v.trim().replace(/[−–]/g, '-').replace(/\s/g, '').replace(',', '.').replace(/^(-?\d+(\.\d+)?)[^\d.]*$/, '$1');
const shuf = a => a.map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(p => p[1]);

// English defaults; a pack can override any of these in pack.strings.
const DEFAULT_STRINGS = {
  title: 'Climb to Space',
  tabPlay: 'Climb', tabOverview: 'Overview',
  lives: 'Lives', livesOf: n => `${n} of 3 lives`, points: 'points',
  newRun: 'New expedition', giveUp: 'Give up? Tap again', challenge: 'Challenge',
  zones: ['Ground', 'Mountain', 'Atmosphere', 'Space'],
  zonesIn: ['on the ground', 'on the mountain', 'in the atmosphere', 'in space'],
  landmarks: ['Ground', 'Tree line', 'Summit, 8,849 m', 'Clouds', 'Kármán line, 100 km: space begins', 'Space station, 400 km'],
  backToStart: 'Go back to the start', goal: 'The space station, the goal',
  heartQ: 'Heart question', heartQAria: 'heart question',
  visitedOk: 'correct, go here', visitedBad: 'wrong, used up',
  yourAnswer: 'Your answer', submit: 'Answer', sign: 'Change sign',
  correct: p => `Correct! +${p} points`,
  wrong: a => `Not quite. You lose a life and have to go back. Correct answer: ${a}`,
  bonusLife: 'Heart question: you get an extra life.', bonusFull: 'Heart question, but you already have all 3 lives.',
  seeResult: 'See how it went', climbOn: 'Keep climbing', back: 'Go back',
  understanding: 'Understanding', generated: 'New problem',
  runOver: 'The expedition is over', won: 'You reached the space station!',
  reached: (alt, where) => `You reached ${alt} ${where}`,
  stuck: 'Every way up is blocked by used-up questions.',
  summary: (score, ok, total, best) => `<b>${score} points</b> · ${ok} correct of ${total}${best ? ` · your best: ${best} points` : ''}`,
  review: 'Questions to look at again', rightAnswer: 'Correct answer:',
  seeMap: 'Look at the map',
  loadFailed: 'Could not load the questions. Reload the page.',
  // Start page and multiplayer
  tabHome: 'Start',
  solo: 'Single player', soloDesc: 'Climb on your own and pick up where you left off.',
  multi: 'Multiplayer', multiDesc: 'Race up to 3 friends to the space station.',
  yourName: 'Your name', connecting: 'Connecting…',
  notConfigured: 'Multiplayer is not set up on this site yet.',
  errFull: 'The room is full. Try again later.', errStarted: 'A game is in progress. Try again later.',
  errLost: 'The connection to the room was lost.', errConnect: 'Could not connect. Check the internet connection and try again.',
  freeSeat: 'Free spot', you: 'you', ready: 'Ready', imReady: 'I\'m ready', notReady: 'Not ready after all', leave: 'Leave',
  waitMore: 'Waiting for at least one more player…', waitReady: 'The game starts when everyone is ready.',
  colorNames: ['Yellow', 'Red', 'Turquoise', 'Purple'],
  go: 'Go!', close: 'Close', leftTag: 'left', leaveConfirm: 'Tap again to leave',
  timeUp: 'Time\'s up!', results: 'Results', reachedGoal: 'reached the space station',
  toLobby: 'Back to the lobby', toStart: 'Back to start',
};

let P, T, Q, SUB, LOC, DEC, multiplayer;

// ---------- Map ----------
const R = 20, TOP = R + 1, ROWH = 128, PADB = 70, PADT = 90, H = PADB + PADT + TOP * ROWH;
const yOf = r => H - PADB - r * ROWH;
// mulberry32: small seeded PRNG so a map can be regenerated from its seed.
function rng(a) {return () => {a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296}}
// Altitude in metres at key rows: ground, tree line, summit, Kármán line, space station.
const ALT = [[0, 0], [5, 600], [11, 8849], [16, 100000], [21, 400000]];
function alt(r) {for (let i = 1; i < ALT.length; i++) {const [a, x] = ALT[i - 1], [b, y] = ALT[i]; if (r <= b) return x + (y - x) * (r - a) / (b - a)} return 400000}
const fmtAlt = m => m < 1000 ? Math.round(m) + ' m' : (m < 10000 ? (m / 1000).toFixed(1).replace('.', DEC) : Math.round(m / 1000).toLocaleString(LOC)) + ' km';
const zoneIdx = r => r <= 5 ? 0 : r <= 11 ? 1 : r <= 16 ? 2 : 3;
const fmtNum = s => String(s).replace('.', DEC);

function gen(seed) {
  const r = rng(seed), nodes = [], edges = [], rows = [];
  const add = (row, lane, s, l) => {const n = {id: nodes.length, row, lane, x: (lane + .5) * 20 + (row > 0 && row < TOP ? (r() - .5) * 7 : 0), s, l}; nodes.push(n); return n};
  rows[0] = [add(0, 2, null, null)];
  const subs = Object.keys(SUB);
  for (let k = 1; k <= R; k++) {
    const cnt = k === 1 ? 3 : 2 + Math.floor(r() * 3);
    const lanes = [0, 1, 2, 3, 4].map(v => [r(), v]).sort((a, b) => a[0] - b[0]).slice(0, cnt).map(p => p[1]).sort((a, b) => a - b);
    const pu = .1 + .75 * (k - 1) / (R - 1); // share of challenge nodes grows with height
    rows[k] = lanes.map(ln => add(k, ln, subs[Math.floor(r() * subs.length)], r() < pu ? 'u' : 'g'));
  }
  // one heart question (extra life) roughly every third row
  for (let k = 2; k <= R; k += 3) {const L = rows[Math.min(R, k + Math.floor(r() * 2))]; L[Math.floor(r() * L.length)].h = 1}
  rows[TOP] = [add(TOP, 2, null, null)];
  const link = (a, b) => {if (!edges.some(e => e[0] === a.id && e[1] === b.id)) edges.push([a.id, b.id])};
  const near = (L, ln) => [...L].sort((p, q) => Math.abs(p.lane - ln) - Math.abs(q.lane - ln));
  rows[1].forEach(b => link(rows[0][0], b));
  rows[R].forEach(a => link(a, rows[TOP][0]));
  for (let k = 1; k < R; k++) {
    const A = rows[k], B = rows[k + 1];
    for (const a of A) {let t = B.filter(b => Math.abs(b.lane - a.lane) <= 1); if (t.length < 2) t = near(B, a.lane).slice(0, 2); t.forEach(b => link(a, b))}
    for (const b of B) if (!edges.some(e => e[1] === b.id)) link(near(A, b.lane)[0], b);
  }
  return {nodes, edges};
}

// ---------- Game state ----------
// `run` is the climb on screen: the saved single-player run, or a multiplayer
// run when `mp` (the multiplayer controller) is set.
let run, best = 0, openNum = '', LS_RUN, LS_BEST, mp = null;
function newRun(seed = Math.floor(Math.random() * 1e9)) {
  const m = gen(seed);
  run = {seed, nodes: m.nodes, edges: m.edges, cur: 0, trav: [], lives: 1, score: 0, used: run ? run.used.slice(-60) : [], log: [], q: null, done: null};
  save();
}
function save() {
  if (mp) {mp.publish(run); return}
  try {localStorage.setItem(LS_RUN, JSON.stringify(run)); localStorage.setItem(LS_BEST, best)} catch (e) {}
}
function loadSolo() {
  run = null;
  try {const s = JSON.parse(localStorage.getItem(LS_RUN) || 'null'); if (s && s.nodes && s.edges && s.trav) run = s} catch (e) {}
  if (!run || !run.nodes) newRun();
}
const finish = () => mp ? mp.finished(run) : openEnd();
const node = id => run.nodes[id];
const res = () => {const o = {}; run.log.forEach(l => o[l.nid] = l.ok); return o};
const nexts = () => {const o = res(); return run.edges.filter(e => e[0] === run.cur && !(e[1] in o)).map(e => e[1])};
const safe = () => {const o = res(); return run.nodes.filter(n => n.id === 0 || o[n.id] === true).map(n => n.id)};
const maxRow = () => Math.max(...safe().map(i => node(i).row));
const stuck = () => {const o = res(); return !safe().some(a => run.edges.some(e => e[0] === a && !(e[1] in o)))};
const qOf = x => x.g || Q.find(y => y.id === x.qid);
const pts = q => q.l === 'u' ? 25 : 10;
const answerText = q => q.o ? q.o[q.a] : fmtNum(q.n[0]) + (q.u ? ' ' + q.u : '');

function generate(s, l) {
  let c = P.generators.filter(g => g.s === s && g.l === l);
  if (!c.length) c = P.generators.filter(g => g.s === s);
  if (!c.length) return null;
  const g = c[Math.floor(Math.random() * c.length)], o = g.f();
  return {id: 'gen-' + g.k + '-' + Date.now(), s, l: g.l, gen: 1, q: o.q, o: o.o, a: o.a, n: o.n ? o.n.map(String) : undefined, u: o.u, e: o.e};
}

// Run fn with Math.random replaced by a seeded generator, so that pack
// generators (which use Math.random) give the same result for everyone.
function withRandom(random, fn) {
  const saved = Math.random; Math.random = random;
  try {return fn()} finally {Math.random = saved}
}

function pickQ(n) {
  const rate = P.genRate[n.s] ?? P.genRate['*'] ?? 0.3;
  const hasStatic = Q.some(q => q.s === n.s);
  if (!hasStatic || Math.random() < rate) {const g = generate(n.s, n.l); if (g) return g}
  const free = mp ? Q : Q.filter(q => !run.used.includes(q.id)); // in multiplayer a node's question must not depend on history
  const pool = free.length ? free : Q;
  const pref = [q => q.s === n.s && q.l === n.l, q => q.s === n.s, () => true];
  for (const f of pref) {const c = pool.filter(f); if (c.length) return c[Math.floor(Math.random() * c.length)]}
  return generate(n.s, n.l);
}

function move(id) {
  if (run.q || run.done || id === run.cur || (mp && !mp.started())) return;
  if (safe().includes(id)) {run.cur = id; save(); render(); return}
  if (!nexts().includes(id)) return;
  const n = node(id), from = run.cur; run.cur = id;
  if (n.row === TOP) {run.trav.push([from, id]); run.score += run.lives * 20; run.done = 'win'; if (!mp) best = Math.max(best, run.score); save(); render(); finish(); return}
  const pick = () => {const q = pickQ(n); return {q, perm: q.o && q.o.length === 4 ? shuf([0, 1, 2, 3]) : null}};
  // A question closed with ✕ comes back unchanged. In multiplayer everyone gets
  // the same question (and option order) on the same node.
  const held = run.held?.[id];
  const {q, perm} = held ? {q: qOf(held), perm: held.perm} : mp ? withRandom(rng(run.seed * 31 + id), pick) : pick();
  n.s = q.s; n.l = q.l;
  if (!q.gen) {run.used = run.used.filter(x => x !== q.id); run.used.push(q.id)}
  run.q = {nid: id, from, qid: q.id, g: q.gen ? q : null, perm, pick: null, ok: null, bonus: 0};
  save(); render(); openQ();
}

function answer(pick) {
  const st = run.q, q = qOf(st); if (st.ok !== null) return;
  const ok = q.o ? pick === q.a : q.n.some(n => Math.abs(parseFloat(n) - parseFloat(norm(String(pick)))) < 1e-9);
  st.pick = pick; st.ok = ok;
  const n = node(st.nid);
  if (ok) {run.score += pts(q); run.trav.push([st.from, st.nid]); if (n.h) {if (run.lives < 3) {run.lives++; st.bonus = 1} else st.bonus = 2}}
  else run.lives--;
  run.log.push({nid: st.nid, qid: q.id, g: st.g, ok, pick});
  if (run.held) delete run.held[st.nid];
  save(); render(); openQ();
}

// Close an unanswered question: back to where we came from, no life lost, answer not shown.
function skip() {
  const st = run.q; if (!mp || !st || st.ok !== null) return; // multiplayer only
  (run.held ||= {})[st.nid] = {qid: st.qid, g: st.g, perm: st.perm};
  run.cur = st.from; run.q = null;
  save(); closeM(); render(); focusMe();
}

function cont() {
  if (!run.q || run.q.ok === null) return;
  if (!run.q.ok) run.cur = run.q.from;
  run.q = null;
  if (run.lives <= 0) run.done = 'lose'; else if (stuck()) run.done = 'stuck';
  if (run.done && !mp) best = Math.max(best, run.score);
  save(); closeM(); render();
  if (run.done) finish(); else focusMe();
}

// ---------- Drawing ----------
const heart = f=>`<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.2 0 3.6 1.2 4.3 2.4h2c.7-1.2 2.1-2.4 4.3-2.4 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" fill="${f?'#e5383b':'none'}" stroke="${f?'#e5383b':'#8794a1'}" stroke-width="2.2"/></svg>`;
const climberSvg = (body = '#ffd23f', hat = '#e5383b') => `<svg viewBox="0 0 34 44"><ellipse cx="17" cy="41" rx="11" ry="3" fill="rgba(0,0,0,.3)"/><path d="M6 40 Q17 14 28 40Z" fill="${body}" stroke="#1b1b1b" stroke-width="2"/><circle cx="17" cy="21" r="8" fill="${body}" stroke="#1b1b1b" stroke-width="2"/><path d="M9 19 Q17 10 25 19Z" fill="${hat}" stroke="#1b1b1b" stroke-width="1.5"/></svg>`;
const station=`<svg viewBox="0 0 70 70"><rect x="2" y="27" width="22" height="16" fill="#3b6fd8" stroke="#dfe7f5" stroke-width="2"/><rect x="46" y="27" width="22" height="16" fill="#3b6fd8" stroke="#dfe7f5" stroke-width="2"/><path d="M8 27v16M14 27v16M19 27v16M52 27v16M58 27v16M63 27v16" stroke="#9fb9ee" stroke-width="1"/><rect x="24" y="33" width="22" height="4" fill="#c9d1dc"/><rect x="28" y="20" width="14" height="30" rx="5" fill="#eef2f7" stroke="#8a96a6" stroke-width="2"/><circle cx="35" cy="30" r="3" fill="#ffd23f"/></svg>`;

function scene(W){
  const r=rng(run.seed+7),y=yOf,o=[];
  const g=`<defs><linearGradient id="sky" x1="0" y1="1" x2="0" y2="0">
  <stop offset="0" stop-color="#cdebf7"/><stop offset="${(y(0)-y(8))/H}" stop-color="#9fd3f2"/>
  <stop offset="${(y(0)-y(12))/H}" stop-color="#4f97dc"/><stop offset="${(y(0)-y(15))/H}" stop-color="#1b3f86"/>
  <stop offset="${(y(0)-y(17))/H}" stop-color="#07102a"/><stop offset="1" stop-color="#03050d"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  o.push(g);
  // stars
  for(let i=0;i<160;i++){const sy=r()*(y(15.5));o.push(`<circle cx="${(r()*W).toFixed(1)}" cy="${sy.toFixed(1)}" r="${(r()*1.3+.3).toFixed(2)}" fill="#fff" opacity="${(sy<y(17.5)?.5+r()*.5:r()*.4).toFixed(2)}"/>`)}
  // planet and moon
  o.push(`<circle cx="${W*.84}" cy="${y(19.2)}" r="${Math.min(46,W*.08)}" fill="#d9d4c7"/><circle cx="${W*.84-12}" cy="${y(19.2)-8}" r="8" fill="#bdb6a6"/><circle cx="${W*.84+14}" cy="${y(19.2)+12}" r="6" fill="#c4bdae"/>`);
  o.push(`<circle cx="${W*.12}" cy="${y(17.8)}" r="${Math.min(22,W*.04)}" fill="#e39a5b"/>`);
  // curvature of the Earth where space begins
  o.push(`<path d="M${-W*.2} ${y(15.6)} Q${W/2} ${y(16.6)} ${W*1.2} ${y(15.6)}" stroke="#7fc4ff" stroke-width="3" fill="none" opacity=".45"/>`);
  // clouds
  const cloud=(cx,cy,s)=>`<g fill="#fff" opacity=".9"><ellipse cx="${cx}" cy="${cy}" rx="${46*s}" ry="${16*s}"/><ellipse cx="${cx-22*s}" cy="${cy-8*s}" rx="${22*s}" ry="${15*s}"/><ellipse cx="${cx+16*s}" cy="${cy-12*s}" rx="${26*s}" ry="${18*s}"/></g>`;
  [[.15,6.5,.8],[.8,8.2,1],[.3,12.4,1.2],[.72,13.3,.9],[.1,13.9,.7],[.55,11.8,.7]].forEach(([a,b,s])=>o.push(cloud(W*a,y(b),s)));
  // mountain
  const P=(x,row)=>`${(W*x/100).toFixed(1)},${y(row).toFixed(1)}`;
  o.push(`<polygon points="${P(-10,2)} ${P(8,5.5)} ${P(18,4.8)} ${P(35,7.2)} ${P(55,11.2)} ${P(72,8)} ${P(82,8.6)} ${P(110,3)} ${P(110,0)} ${P(-10,0)}" fill="#6d7680"/>`);
  o.push(`<polygon points="${P(35,7.2)} ${P(55,11.2)} ${P(58,6)} ${P(48,4)}" fill="#5a626b"/>`);
  o.push(`<polygon points="${P(46.5,9.6)} ${P(55,11.2)} ${P(64,9.6)} ${P(60,9.9)} ${P(57,9.4)} ${P(53,9.9)} ${P(50,9.5)}" fill="#f4f7fa"/>`);
  o.push(`<polygon points="${P(-10,1.3)} ${P(20,2.2)} ${P(50,1.5)} ${P(80,2.4)} ${P(110,1.4)} ${P(110,-1)} ${P(-10,-1)}" fill="#5c9a3f"/>`);
  o.push(`<rect x="0" y="${y(-.2)}" width="${W}" height="${PADB}" fill="#4a7f33"/>`);
  // spruce trees
  for(let i=0;i<14;i++){const x=r()*W,b=y(.4+r()*1.2),h=22+r()*18;o.push(`<polygon points="${x},${b-h} ${x-h*.35},${b} ${x+h*.35},${b}" fill="#2f5d2a"/>`)}
  // paths
  const vis=run.nodes.filter(n=>n.row<=Math.min(TOP,maxRow()+2));
  const visId=new Set(vis.map(n=>n.id));
  const onPath=(a,b)=>run.trav.some(t=>t[0]===a&&t[1]===b);
  const rs=run.log.reduce((o,l)=>(o[l.nid]=l.ok,o),{});
  for(const[a,b]of run.edges){if(!visId.has(a)||!visId.has(b))continue;const A=node(a),B=node(b);
    const p=onPath(a,b),live=a===run.cur&&!run.done&&!run.q&&!(b in rs);
    o.push(`<line x1="${W*A.x/100}" y1="${y(A.row)}" x2="${W*B.x/100}" y2="${y(B.row)}" stroke="${p?'#ffd23f':live?'#fff':'rgba(255,255,255,.5)'}" stroke-width="${p?6:live?4:2.5}" stroke-dasharray="${p||live?'0':'6 6'}" stroke-linecap="round"/>`)}
  return o.join('');
}

function render() {
  const W = $('world').clientWidth || 600;
  $('world').style.height = H + 'px';
  const sc = $('scene'); sc.setAttribute('viewBox', `0 0 ${W} ${H}`); sc.innerHTML = scene(W);
  const cr = node(run.cur).row, vis = mp && run.done ? TOP : Math.min(TOP, maxRow() + 2), nx = run.done || run.q ? [] : nexts();
  const res = run.log.reduce((o, l) => (o[l.nid] = l.ok, o), {}), back = run.done || run.q ? [] : safe().filter(i => i !== run.cur);
  let h = '';
  for (const n of run.nodes) {
    if (n.row > vis) continue;
    if (n.row === 0) {if (back.includes(0)) h += `<button class="node back start" data-n="0" style="left:${n.x}%;top:${yOf(0)}px" aria-label="${esc(T.backToStart)}"></button>`; continue}
    const st = `left:${n.x}%;top:${yOf(n.row)}px`;
    const can = nx.includes(n.id);
    if (n.row === TOP) {h += `<button class="node goal ${can ? 'go' : ''}" data-n="${n.id}" style="${st}" ${can ? '' : 'disabled'} aria-label="${esc(T.goal)}">${station}</button>`; continue}
    const visited = n.id in res, bk = back.includes(n.id), on = can || bk;
    const label = `${SUB[n.s].name}, ${P.levels[n.l].toLowerCase()}${n.h ? ', ' + T.heartQAria : ''}${visited ? ', ' + (res[n.id] ? T.visitedOk : T.visitedBad) : ''}`;
    h += `<button class="node ${n.l} ${can ? 'go' : ''} ${bk ? 'back' : ''} ${!on && n.id !== run.cur ? 'dim' : ''} ${visited && !res[n.id] ? 'used' : ''}" data-n="${n.id}" style="${st};--c:var(--${n.s})" ${on ? '' : 'disabled'} aria-label="${esc(label)}"><span>${esc(SUB[n.s].abbr)}</span>${n.h && !visited ? `<span class="hz">${heart(1)}</span>` : ''}${visited ? `<span class="m ${res[n.id] ? '' : 'x'}">${res[n.id] ? '✓' : '✗'}</span>` : ''}</button>`;
  }
  [0, 5.5, 11.5, 13.5, 16.5, TOP].forEach((r, i) => {if (r <= vis + .5) h += `<div class="zl" style="top:${yOf(r) + (r === 0 ? 40 : r === TOP ? -50 : 0)}px">${esc(T.landmarks[i])}</div>`});
  const me = node(run.cur);
  // Other players: side by side when several stand on the same node (I stand in the middle).
  const crowd = {[run.cur]: 1};
  if (mp) for (const o of mp.others()) {
    const n = node(o.node); if (!n) continue;
    const k = crowd[o.node] = (crowd[o.node] || 0) + 1, off = (k % 2 ? -1 : 1) * Math.ceil((k - 1) / 2) * 22;
    h += `<div class="other" style="left:calc(${n.x}% + ${off}px);top:${yOf(n.row)}px">${climberSvg(o.color, o.hat)}<small>${esc(o.name)}</small></div>`;
  }
  h += `<div id="me" style="left:${me.x}%;top:${yOf(me.row)}px">${mp ? climberSvg(mp.color, mp.hat) : climberSvg()}</div>`;
  $('layer').innerHTML = h;
  $('fog').style.height = Math.max(0, yOf(vis + .55)) + 'px';
  $('fog').hidden = vis >= TOP;
  $('hearts').innerHTML = [0, 1, 2].map(i => heart(i < run.lives)).join(''); $('hearts').setAttribute('aria-label', T.livesOf(run.lives));
  $('hScore').textContent = run.score;
  $('hAlt').textContent = fmtAlt(alt(cr)); $('hZone').textContent = T.zones[zoneIdx(cr)];
}

function focusMe(smooth) {
  const me = $('me'); if (!me) return;
  const r = me.getBoundingClientRect();
  window.scrollTo({top: window.scrollY + r.top - window.innerHeight * .62, behavior: smooth === false ? 'auto' : (matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth')});
}

// ---------- Question dialog ----------
function openQ() {
  const st = run.q, q = qOf(st), n = node(st.nid), a = st.ok !== null;
  let body;
  if (q.o) {
    body = '<div class="opts">' + (st.perm || q.o.map((_, i) => i)).map(i => {let c = ''; if (a) {if (i === q.a) c = 'ok'; else if (i === st.pick) c = 'no'} return `<button data-opt="${i}" class="${c}" ${a ? 'disabled' : ''}>${esc(q.o[i])}</button>`}).join('') + '</div>';
  } else {
    body = `<form class="num" id="nf"><label for="nin">${esc(T.yourAnswer)}</label>${a ? '' : `<button type="button" id="neg" class="neg" aria-label="${esc(T.sign)}" title="${esc(T.sign)}">±</button>`}<input id="nin" inputmode="decimal" autocomplete="off" ${a ? 'disabled' : ''} value="${esc(a ? st.pick : openNum)}">${q.u ? `<span>${esc(q.u)}</span>` : ''}${a ? '' : `<button class="main" type="submit">${esc(T.submit)}</button>`}</form>`;
  }
  let fb = '';
  if (a) {
    fb = `<div class="fb ${st.ok ? '' : 'no'}"><strong>${esc(st.ok ? T.correct(pts(q)) : T.wrong(answerText(q)))}</strong>${esc(q.e)}${st.bonus === 1 ? `<p class="bonus">${esc(T.bonusLife)}</p>` : st.bonus === 2 ? `<p class="bonus">${esc(T.bonusFull)}</p>` : ''}</div>
    <div class="row"><button class="main" id="cont">${esc(run.lives <= 0 ? T.seeResult : st.ok ? T.climbOn : T.back)}</button></div>`;
  }
  $('panel').style.setProperty('--c', `var(--${q.s})`); $('panel').style.setProperty('--t', `var(--t${q.s})`);
  const tags = [P.levels[q.l], q.f && T.understanding, q.gen && T.generated, n.h && T.heartQ, fmtAlt(alt(n.row))].filter(Boolean).join(' · ');
  $('panel').innerHTML = `<span class="tag">${esc(SUB[q.s].name)}</span><span class="tag" style="color:var(--mut)">${esc(tags)}</span><h2 id="qh">${esc(q.q)}</h2>${body}${fb}${a || !mp ? '' : `<button class="x" id="skipQ" aria-label="${esc(T.close)}" title="${esc(T.close)}">✕</button>`}`;
  $('modal').hidden = false;
  const touch = matchMedia('(pointer:coarse)').matches;
  const f = a ? $('cont') : ($('nin') ? (touch ? null : $('nin')) : $('panel').querySelector('[data-opt]'));
  $('modal').classList.toggle('top', !!$('nin') && touch && !a);
  f && f.focus({preventScroll: true}); $('panel').scrollTop = 0; fitVV();
}
function closeM() {$('modal').hidden = true}

// Keep the dialog above the on-screen keyboard on phones.
function fitVV() {
  const v = window.visualViewport, m = $('modal'); if (!v || !m) return;
  m.style.top = v.offsetTop + 'px'; m.style.height = v.height + 'px';
  const kb = v.height < window.innerHeight * .75 && document.activeElement && document.activeElement.id === 'nin';
  m.classList.toggle('kb', kb);
  if (kb) {const p = $('panel'), inp = $('nin'); requestAnimationFrame(() => {if (inp.getBoundingClientRect().bottom > v.height - 8) p.scrollTop += inp.getBoundingClientRect().bottom - v.height + 16})}
}
if (window.visualViewport) {visualViewport.addEventListener('resize', fitVV); visualViewport.addEventListener('scroll', fitVV)}
document.addEventListener('focusin', e => {if (e.target.id === 'nin') setTimeout(fitVV, 50)});
document.addEventListener('focusout', e => {if (e.target.id === 'nin') setTimeout(fitVV, 50)});

function openEnd() {
  const win = run.done === 'win', cr = maxRow();
  const by = {}; for (const k in SUB) by[k] = {r: 0, t: 0};
  run.log.forEach(l => {const q = qOf(l); if (!q || !by[q.s]) return; by[q.s].t++; if (l.ok) by[q.s].r++});
  const miss = run.log.filter(l => !l.ok).map(qOf).filter(Boolean);
  $('panel').style.setProperty('--c', win ? 'var(--acc)' : 'var(--bad)');
  $('panel').innerHTML = `<div class="end"><span class="tag" style="color:var(--mut)">${esc(T.runOver)}</span>
  <h2 id="qh">${esc(win ? T.won : T.reached(fmtAlt(alt(cr)), T.zonesIn[zoneIdx(cr)]))}</h2>${run.done === 'stuck' ? `<p>${esc(T.stuck)}</p>` : ''}
  <p>${T.summary(run.score, run.log.filter(l => l.ok).length, run.log.length, best)}</p>
  <div class="bars">${Object.keys(SUB).map(k => `<div style="--c:var(--${k})"><span>${esc(SUB[k].name)}</span><i><b style="width:${by[k].t ? by[k].r / by[k].t * 100 : 0}%"></b></i><span>${by[k].r}/${by[k].t}</span></div>`).join('')}</div>
  ${miss.length ? `<div class="miss"><strong>${esc(T.review)}</strong>${miss.map(q => `<details><summary>${esc(q.q)}</summary><p><b>${esc(T.rightAnswer)}</b> ${esc(answerText(q))}</p><p>${esc(q.e)}</p></details>`).join('')}</div>` : ''}
  <div class="row"><button id="seeMap">${esc(T.seeMap)}</button><button class="main" id="again">${esc(T.newRun)}</button></div></div>`;
  $('modal').classList.remove('top'); $('modal').hidden = false; $('again').focus({preventScroll: true});
}

// ---------- Overview tab (optional, from pack.overview) ----------
function renderOverview() {
  const ov = P.overview;
  $('tOver').hidden = !ov;
  if (!ov) return;
  $('intro').innerHTML = ov.intro || '';
  $('subs').innerHTML = Object.entries(ov.sections || {}).map(([k, v]) => `<section style="--c:var(--${k});--t:var(--t${k})"><h2>${esc(SUB[k]?.name ?? k)}</h2>${v.areas.map(([h, li]) => `<h3>${esc(h)}</h3><ul>${li.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}${v.tip ? `<div class="tip"><strong>${esc(ov.tipLabel || '')}</strong> ${esc(v.tip)}</div>` : ''}</section>`).join('');
}
function showView(v) {
  for (const [k, id] of [['home', 'vHome'], ['play', 'vPlay'], ['over', 'vOver'], ['lobby', 'vLobby']]) $(id).hidden = k !== v;
  $('tHome').removeAttribute('aria-current'); $('tOver').removeAttribute('aria-current');
  if (v === 'home') $('tHome').setAttribute('aria-current', 'page');
  if (v === 'over') $('tOver').setAttribute('aria-current', 'page');
  if (v !== 'play') closeM();
}
function showPlay() {
  showView('play');
  render(); if (run.q) openQ(); else if (run.done && $('modal').dataset.seen !== '1') finish(); requestAnimationFrame(() => focusMe(false));
}
function route() {
  const h = location.hash;
  const multi = h === '#multi';
  if (!multi && multiplayer.active()) multiplayer.leave();
  $('newRun').hidden = false; $('hTimer').hidden = true; $('quit').hidden = true;
  if (multi) multiplayer.open();
  else if (h === '#overview' && P.overview) showView('over');
  else if (h === '#play') {if (!run || mp) {mp = null; loadSolo()} $('modal').dataset.seen = ''; showPlay()}
  else showView('home');
}

// ---------- Events ----------
let armed = false; // "New expedition" mid-run needs a second tap
let quitArmed = false; // so does leaving a multiplayer game
function disarmQuit() {quitArmed = false; const b = $('quit'); b.classList.remove('arm'); b.title = T.leave; b.setAttribute('aria-label', T.leave)}
function bindEvents() {
  document.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !run) return;
    if (b.dataset.n) {move(+b.dataset.n); if (!run.q && !run.done) focusMe()}
    else if (b.dataset.opt) answer(+b.dataset.opt);
    else if (b.id === 'cont') cont();
    else if (b.id === 'neg') {const i = $('nin'); if (i && !i.disabled) {const v = i.value.trim(); i.value = /^[-−–]/.test(v) ? v.replace(/^[-−–]\s*/, '') : '-' + v; openNum = i.value}}
    else if (b.id === 'skipQ') skip();
    else if (b.id === 'quit') {
      if (quitArmed) {quitArmed = false; location.hash = ''}
      else {quitArmed = true; b.classList.add('arm'); b.title = T.leaveConfirm; b.setAttribute('aria-label', T.leaveConfirm)}
    }
    else if (b.id === 'again') {newRun(); closeM(); $('modal').dataset.seen = ''; render(); focusMe(false)}
    else if (b.id === 'seeMap') {closeM(); $('modal').dataset.seen = '1'; window.scrollTo({top: 0})}
    else if (b.id === 'newRun') {
      if (run.done || run.log.length === 0 || armed) {armed = false; b.textContent = T.newRun; newRun(); closeM(); $('modal').dataset.seen = ''; render(); focusMe(false)}
      else {armed = true; b.textContent = T.giveUp}
    }
    if (b.id !== 'newRun' && armed) {armed = false; $('newRun').textContent = T.newRun}
    if (b.id !== 'quit' && quitArmed) disarmQuit();
  });
  document.addEventListener('keydown', e => {if (e.key === 'Escape' && mp && run?.q && run.q.ok === null && !$('modal').hidden) skip()});
  document.addEventListener('submit', e => {
    if (e.target.id !== 'nf') return;
    e.preventDefault();
    const v = $('nin')?.value || '';
    if (!v.trim() || norm(v) === '' || isNaN(parseFloat(norm(v)))) return;
    openNum = ''; answer(v);
  });
  document.addEventListener('input', e => {if (e.target.id === 'nin') openNum = e.target.value});
  // Keep the keyboard open (and the focus in the answer box) when tapping ±.
  document.addEventListener('mousedown', e => {if (e.target.closest('#neg')) e.preventDefault()});
  addEventListener('hashchange', route);
  new ResizeObserver(() => {if (!$('vPlay').hidden && run) render()}).observe($('world'));
  multiplayer.bind();
}

// ---------- Start ----------
function applyPack(pack) {
  P = {generators: [], questions: [], genRate: {}, levels: {g: 'Basic', u: DEFAULT_STRINGS.challenge}, ...pack};
  T = {...DEFAULT_STRINGS, ...(pack.strings || {})};
  Q = P.questions; SUB = P.subjects; LOC = P.locale || 'en';
  DEC = (1.5).toLocaleString(LOC).charAt(1);
  document.documentElement.lang = P.lang || 'en';
  document.title = T.title; $('title').textContent = T.title;
  $('tHome').textContent = T.tabHome; $('tOver').textContent = T.tabOverview;
  $('soloT').textContent = T.solo; $('soloD').textContent = T.soloDesc;
  $('multiT').textContent = T.multi; $('multiD').textContent = T.multiDesc;
  $('hPoints').textContent = T.points; $('newRun').textContent = T.newRun;
  $('quit').innerHTML = ICON_EXIT;
  // Subject colours as CSS variables: --<id> for fills, --t<id> for text (light, dark).
  const css = Object.entries(SUB).map(([k, s]) => `--${k}:${s.color};--t${k}:light-dark(${(s.text || [s.color, s.color]).join(',')});`).join('');
  const style = document.createElement('style'); style.textContent = `:root{${css}}`; document.head.append(style);
  $('legend').innerHTML = Object.entries(SUB).map(([k, s]) => `<span><i style="background:var(--${k})"></i>${esc(s.abbr)}</span>`).join('') + `<span><i class="d"></i>${esc(P.levels.u)}</span>`;
  LS_RUN = `climb:${P.id}:run`; LS_BEST = `climb:${P.id}:best`;
}

async function start() {
  const pack = await loadPack($('lock'));
  if (!pack) return;
  applyPack(pack);
  try {best = +localStorage.getItem(LS_BEST) || 0} catch (e) {}
  multiplayer = initMultiplayer({
    $, esc, T: () => T, climberSvg, showView, showPlay, render, closeM, focusMe, fmtAlt, alt,
    // Start a multiplayer climb on the shared map; ctl is the controller used by save/render/finish.
    startRun(seed, ctl) {mp = ctl; run = null; newRun(seed); $('modal').dataset.seen = ''; $('newRun').hidden = true; $('hTimer').hidden = false; $('quit').hidden = false; disarmQuit(); showPlay()},
    endRun() {mp = null; run = null},
    timeUp() {if (run && !run.done) {run.done = 'time'; run.q = null; closeM(); save(); render(); finish()}},
  });
  renderOverview(); bindEvents(); route();
}
start();
