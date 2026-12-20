// Multiplayer: lobby, shared climb, countdown, time limit and podium.
//
// Everyone in a room climbs the same map (same seed) but gets their own
// questions. Each player publishes their position and progress; the others
// are drawn as semi-transparent climbers. The game ends when everyone is done
// (reached the goal, ran out of lives or got stuck) or after DURATION.

import * as net from './net.js';

const COUNTDOWN = 3000, DURATION = 5 * 60 * 1000;
// Body and hat colour per slot.
const COLORS = [['#ffd23f', '#e5383b'], ['#e5383b', '#ffd23f'], ['#2ec4b6', '#1b4965'], ['#9b5de5', '#f15bb5']];
const NAME_KEY = 'climb:name';

export function initMultiplayer(g) {
  const {$, esc} = g;
  const T = () => g.T();
  let code = null, slot = null, room = {meta: null, players: {}}, unwatch = null;
  let phase = 'idle'; // idle | lobby | playing | results
  let seed = null, tick = null, sentFinish = false, myRun = null;

  const savedName = () => {try {return localStorage.getItem(NAME_KEY) || ''} catch (e) {return ''}};
  const nameFor = (p) => p.name || T().colorNames[p.slot];
  const me = () => room.players[net.myId()];
  const playerList = () => Object.entries(room.players).map(([id, p]) => ({id, ...p})).sort((a, b) => a.slot - b.slot);
  const endAt = () => (room.meta?.startAt || 0) + DURATION;
  const allDone = () => playerList().every(p => p.done);

  // ---------- Entry form and lobby ----------
  function drawMessage(text) {$('vLobby').innerHTML = `<h2>${esc(T().multi)}</h2><p>${esc(text)}</p><div class="row"><a href="#">${esc(T().toStart)}</a></div>`}

  function drawEntry(error = '') {
    $('vLobby').innerHTML = `<h2>${esc(T().multi)}</h2>
      <p><label>${esc(T().yourName)}<br><input id="mpName" maxlength="16" value="${esc(savedName())}" placeholder="${esc(T().colorNames[0])}"></label></p>
      <div class="row"><button class="main" id="mpCreate">${esc(T().createRoom)}</button></div>
      <p class="muted">${esc(T().orJoin)}</p>
      <form class="row" id="mpJoin"><input class="code" id="mpCode" maxlength="4" autocomplete="off" aria-label="${esc(T().roomCode)}" placeholder="ABCD"><button type="submit">${esc(T().join)}</button></form>
      ${error ? `<p class="err">${esc(error)}</p>` : ''}`;
  }

  function drawLobby() {
    const link = `${location.origin}${location.pathname}${location.search}#room=${code}`;
    $('vLobby').innerHTML = `<h2>${esc(T().multi)}</h2>
      <p class="muted">${esc(T().roomCode)}</p><div class="roomcode">${esc(code)}</div>
      <p class="muted">${esc(T().share)}</p>
      <div class="row"><button id="mpCopy" data-link="${esc(link)}">${esc(T().copyLink)}</button></div>
      <div class="seats" id="mpSeats"></div>
      <p><label>${esc(T().yourName)}<br><input id="mpName" maxlength="16" value="${esc(me()?.name ?? savedName())}" placeholder="${esc(T().colorNames[slot])}"></label></p>
      <p id="mpStatus" class="muted"></p>
      <div class="row"><button class="main" id="mpReady"></button><button id="mpLeave">${esc(T().leave)}</button></div>`;
    updateLobby();
  }

  function updateLobby() {
    if (phase !== 'lobby' || !$('mpSeats')) return;
    const bySlot = {}; playerList().forEach(p => bySlot[p.slot] = p);
    $('mpSeats').innerHTML = [0, 1, 2, 3].map(i => {
      const p = bySlot[i];
      if (!p) return `<div class="seat empty">${g.climberSvg('#9aa5b1', '#6b7682')}<span>${esc(T().freeSeat)}</span></div>`;
      return `<div class="seat ${p.id === net.myId() ? 'me' : ''}">${g.climberSvg(...COLORS[i])}<span>${esc(nameFor(p))}${p.id === net.myId() ? ` (${esc(T().you)})` : ''}</span>${p.ready ? `<span class="ok">✓ ${esc(T().ready)}</span>` : ''}</div>`;
    }).join('');
    const n = playerList().length;
    $('mpStatus').textContent = n < 2 ? T().waitMore : T().waitReady;
    $('mpReady').textContent = me()?.ready ? T().notReady : T().imReady;
  }

  async function enterRoom(c) {
    drawMessage(T().connecting);
    try {
      await net.connect();
      slot = await net.joinRoom(c, savedName());
    } catch (e) {
      const msg = {full: T().errFull, started: T().errStarted, missing: T().errMissing}[e.message] || T().errConnect;
      if (!msg || msg === T().errConnect) console.error(e);
      code = null; drawEntry(msg); return;
    }
    code = c; phase = 'lobby'; seed = null;
    if (location.hash !== `#room=${code}`) history.replaceState(null, '', `#room=${code}`);
    unwatch = net.watchRoom(code, onRoom);
    drawLobby();
  }

  async function create() {
    drawMessage(T().connecting);
    try {
      await net.connect();
      const c = await net.createRoom(savedName());
      location.hash = `#room=${c}`; // route() -> open(c) joins the room we already hold a seat in
    } catch (e) {console.error(e); drawEntry(T().errConnect)}
  }

  // ---------- Room updates ----------
  function onRoom(v) {
    room = v;
    if (!v.meta || !me()) {if (phase !== 'idle') {cleanup(); drawEntry(T().errMissing)} return}
    if (phase === 'lobby') {
      if (v.meta.state === 'playing' && v.meta.seed !== seed) return startPlaying();
      updateLobby();
      const ps = playerList();
      if (v.meta.state === 'lobby' && ps.length >= 2 && ps.every(p => p.ready)) net.startGame(code, COUNTDOWN);
    } else if (phase === 'playing') {
      if (!$('vPlay').hidden) g.render();
      if (myRun?.done) showWaiting();
      checkEnd();
    }
  }

  function startPlaying() {
    phase = 'playing'; seed = room.meta.seed; sentFinish = false;
    net.updateMe(code, {ready: false, node: 0, row: 0, maxRow: 0, score: 0, lives: 1, done: null, finishedAt: null});
    g.startRun(seed, controller);
    clearInterval(tick); tick = setInterval(onTick, 200); onTick();
  }

  function onTick() {
    const now = net.serverNow(), start = room.meta?.startAt || 0, cd = $('countdown');
    if (now < start) {cd.hidden = false; cd.textContent = Math.ceil((start - now) / 1000)}
    else if (now < start + 700) {cd.hidden = false; cd.textContent = T().go}
    else cd.hidden = true;
    const left = Math.max(0, Math.min(DURATION, endAt() - now));
    $('hTimer').textContent = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
    if (now >= endAt()) g.timeUp();
    checkEnd();
  }

  function checkEnd() {
    if (phase === 'playing' && (allDone() || net.serverNow() >= endAt())) {phase = 'results'; clearInterval(tick); $('countdown').hidden = true; showResults()}
  }

  // ---------- Controller used by the game engine ----------
  const controller = {
    get color() {return COLORS[slot][0]},
    get hat() {return COLORS[slot][1]},
    started: () => net.serverNow() >= (room.meta?.startAt || Infinity),
    others: () => playerList().filter(p => p.id !== net.myId() && p.node != null).map(p => ({node: p.node, name: nameFor(p), color: COLORS[p.slot][0], hat: COLORS[p.slot][1]})),
    publish(run) {
      myRun = run;
      const rows = run.log.filter(l => l.ok).map(l => run.nodes[l.nid].row);
      const maxRow = run.done === 'win' ? run.nodes[run.cur].row : Math.max(0, ...rows);
      net.updateMe(code, {node: run.cur, row: run.nodes[run.cur].row, maxRow, score: run.score, lives: run.lives, done: run.done || null});
      if (run.done === 'win' && !sentFinish) {sentFinish = true; net.markFinished(code)}
    },
    finished(run) {myRun = run; if (phase === 'results') showResults(); else showWaiting()},
  };

  // ---------- Waiting panel and podium ----------
  function ranking() {
    return playerList().sort((a, b) =>
      (a.finishedAt ? 0 : 1) - (b.finishedAt ? 0 : 1) || (a.finishedAt || 0) - (b.finishedAt || 0) || (b.maxRow || 0) - (a.maxRow || 0) || (b.score || 0) - (a.score || 0));
  }
  const describe = p => p.finishedAt ? T().reachedGoal : g.fmtAlt(g.alt(p.maxRow || 0));

  function showWaiting() {
    if (phase !== 'playing') return;
    $('panel').style.setProperty('--c', 'var(--acc)');
    $('panel').innerHTML = `<div class="end"><span class="tag" style="color:var(--mut)">${esc(T().runOver)}</span><h2 id="qh">${esc(T().waitOthers)}</h2>
      <ol class="standings">${ranking().map(p => `<li>${esc(nameFor(p))}: ${esc(p.done ? describe(p) : T().stillClimbing)}, ${p.score || 0} ${esc(T().points)}</li>`).join('')}</ol></div>`;
    $('modal').classList.remove('top'); $('modal').hidden = false;
  }

  function showResults() {
    const r = ranking(), place = (p, i) => p ? `<div class="place p${i + 1}">${g.climberSvg(...COLORS[p.slot])}<span class="name">${esc(nameFor(p))}</span><div class="block">${i + 1}</div></div>` : '<div class="place"></div>';
    $('panel').style.setProperty('--c', 'var(--acc)');
    $('panel').innerHTML = `<div class="end"><span class="tag" style="color:var(--mut)">${esc(allDone() ? T().runOver : T().timeUp)}</span><h2 id="qh">${esc(T().results)}</h2>
      <div class="podium">${place(r[1], 1)}${place(r[0], 0)}${place(r[2], 2)}</div>
      <ol class="standings">${r.map(p => `<li>${esc(nameFor(p))}: ${esc(describe(p))}, ${p.score || 0} ${esc(T().points)}</li>`).join('')}</ol>
      <div class="row"><button id="mpHome">${esc(T().toStart)}</button><button class="main" id="mpAgain">${esc(T().toLobby)}</button></div></div>`;
    $('modal').classList.remove('top'); $('modal').hidden = false;
  }

  function backToLobby() {
    g.closeM(); g.endRun(); myRun = null; phase = 'lobby';
    net.backToLobby(code);
    g.showView('lobby'); drawLobby();
  }

  // ---------- Lifecycle ----------
  function cleanup() {
    if (unwatch) unwatch();
    clearInterval(tick); unwatch = null; tick = null; $('countdown').hidden = true;
    if (phase === 'playing' || phase === 'results') g.endRun();
    phase = 'idle'; myRun = null;
  }

  return {
    active: () => phase !== 'idle',
    async leave() {
      const c = code, s = slot;
      cleanup(); code = null; slot = null;
      if (c != null) await net.leaveRoom(c, s).catch(e => console.error(e));
    },
    open(c) {
      c = net.normaliseCode(c);
      if (!net.isConfigured()) {g.showView('lobby'); drawMessage(T().notConfigured); return}
      if (code && c === code) {if (phase === 'lobby') {g.showView('lobby'); drawLobby()} return}
      g.showView('lobby');
      if (code) this.leave();
      if (c.length === 4) enterRoom(c); else drawEntry();
    },
    bind() {
      document.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.id === 'mpCreate') create();
        else if (b.id === 'mpReady') net.updateMe(code, {ready: !me()?.ready});
        else if (b.id === 'mpLeave') location.hash = '#multi';
        else if (b.id === 'mpHome') location.hash = '';
        else if (b.id === 'mpAgain') backToLobby();
        else if (b.id === 'mpCopy') navigator.clipboard?.writeText(b.dataset.link).then(() => {b.textContent = T().copied});
      });
      document.addEventListener('submit', e => {
        if (e.target.id !== 'mpJoin') return;
        e.preventDefault();
        const c = net.normaliseCode($('mpCode').value);
        if (c.length === 4) location.hash = `#room=${c}`;
      });
      document.addEventListener('change', e => {
        if (e.target.id !== 'mpName') return;
        const name = e.target.value.trim().slice(0, 16);
        try {localStorage.setItem(NAME_KEY, name)} catch (err) {}
        if (code && phase === 'lobby') net.updateMe(code, {name});
      });
    },
  };
}
