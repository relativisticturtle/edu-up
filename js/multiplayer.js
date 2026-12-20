// Multiplayer: lobby, shared climb, countdown, time limit and podium.
//
// There is a single shared room: opening multiplayer joins it (creating it if
// needed). Max 4 players; if it is full or a game is running, you try later.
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
const ROOM = 'MAIN'; // one shared room for the whole site

// Small icons for buttons (labelled with aria-label/title).
const icon = d => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const ICON_EXIT = icon('<path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/>');
const ICON_HOME = icon('<path d="M4 11l8-7 8 7M6 9.5V20h12V9.5"/>');
const ICON_AGAIN = icon('<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>');


export function initMultiplayer(g) {
  const {$, esc} = g;
  const T = () => g.T();
  let code = null, slot = null, room = {meta: null, players: {}}, unwatch = null, unwatchConn = null;
  let phase = 'idle'; // idle | lobby | playing | results
  let seed = null, tick = null, sentFinish = false, myRun = null;

  const savedName = () => {try {return localStorage.getItem(NAME_KEY) || ''} catch (e) {return ''}};
  const nameFor = (p) => p.name || T().colorNames[p.slot];
  const me = () => room.players[net.myId()];
  const playerList = () => Object.entries(room.players).map(([id, p]) => ({id, ...p})).sort((a, b) => a.slot - b.slot);
  const endAt = () => (room.meta?.startAt || 0) + DURATION;
  const active = () => playerList().filter(p => !net.isGone(p));
  // Players who left or lost their connection count as done.
  const allDone = () => playerList().every(p => p.done || net.isGone(p));

  // ---------- Entry form and lobby ----------
  function drawMessage(text) {$('vLobby').innerHTML = `<h2>${esc(T().multi)}</h2><p>${esc(text)}</p><div class="row"><a href="#">${esc(T().toStart)}</a></div>`}

  function drawLobby() {
    $('vLobby').innerHTML = `<h2>${esc(T().multi)}</h2>
      <div class="seats" id="mpSeats"></div>
      <p><label>${esc(T().yourName)}<br><input id="mpName" maxlength="16" value="${esc(me()?.name ?? savedName())}" placeholder="${esc(T().colorNames[slot])}"></label></p>
      <p id="mpStatus" class="muted"></p>
      <div class="row"><button class="main" id="mpReady"></button><button id="mpLeave" aria-label="${esc(T().leave)}" title="${esc(T().leave)}">${ICON_EXIT}</button></div>`;
    updateLobby();
  }

  function updateLobby() {
    if (phase !== 'lobby' || !$('mpSeats')) return;
    const bySlot = {}; active().forEach(p => bySlot[p.slot] = p);
    $('mpSeats').innerHTML = [0, 1, 2, 3].map(i => {
      const p = bySlot[i];
      if (!p) return `<div class="seat empty">${g.climberSvg('#9aa5b1', '#6b7682')}<span>${esc(T().freeSeat)}</span></div>`;
      return `<div class="seat ${p.id === net.myId() ? 'me' : ''}">${g.climberSvg(...COLORS[i])}<span>${esc(nameFor(p))}${p.id === net.myId() ? ` (${esc(T().you)})` : ''}</span>${p.ready ? `<span class="ok">✓ ${esc(T().ready)}</span>` : ''}</div>`;
    }).join('');
    const n = active().length;
    $('mpStatus').textContent = n < 2 ? T().waitMore : T().waitReady;
    $('mpReady').textContent = me()?.ready ? T().notReady : T().imReady;
  }

  async function enterRoom() {
    drawMessage(T().connecting);
    try {
      await net.connect();
      slot = await net.joinRoom(ROOM, savedName(), DURATION + 60000);
    } catch (e) {
      const msg = {full: T().errFull, started: T().errStarted}[e.message];
      if (!msg) console.error(e);
      drawMessage(msg || T().errConnect); return;
    }
    code = ROOM; phase = 'lobby'; seed = null;
    unwatch = net.watchRoom(code, onRoom);
    unwatchConn = net.watchConnection(code, onLost);
    drawLobby();
  }

  // ---------- Room updates ----------
  function onRoom(v) {
    if (phase === 'results') return; // the podium shows the final standings
    room = v;
    if (!v.meta || !me()) {if (phase === 'lobby' || !v.meta) onLost(); return}
    if (phase === 'lobby') {
      if (v.meta.state === 'playing' && v.meta.seed !== seed) return startPlaying();
      updateLobby();
      if (v.meta.state === 'lobby' && playerList().some(net.isGone)) net.purgeGone(code, v.players);
      const ps = active();
      if (v.meta.state === 'lobby' && ps.length >= 2 && ps.every(p => p.ready)) net.startGame(code, COUNTDOWN);
    } else if (phase === 'playing') {
      // Safety net: if the committed game differs from the one we started, switch before it begins.
      if (v.meta.state === 'playing' && v.meta.seed !== seed && net.serverNow() < v.meta.startAt) return startPlaying();
      if (!$('vPlay').hidden) g.render();
      checkEnd();
    }
  }

  function startPlaying() {
    phase = 'playing'; seed = room.meta.seed; sentFinish = false;
    net.updateMe(code, {ready: false, node: 0, row: 0, maxRow: 0, score: 0, lives: 1, done: null, finishedAt: null, online: true});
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
    others: () => playerList().filter(p => p.id !== net.myId() && p.node != null && !p.left).map(p => ({node: p.node, name: nameFor(p), color: COLORS[p.slot][0], hat: COLORS[p.slot][1]})),
    publish(run) {
      myRun = run;
      const rows = run.log.filter(l => l.ok).map(l => run.nodes[l.nid].row);
      const maxRow = run.done === 'win' ? run.nodes[run.cur].row : Math.max(0, ...rows);
      net.updateMe(code, {node: run.cur, row: run.nodes[run.cur].row, maxRow, score: run.score, lives: run.lives, done: run.done || null});
      if (run.done === 'win' && !sentFinish) {sentFinish = true; net.markFinished(code)}
    },
    // Done before the others: no dialog, the map is shown without fog to follow them.
    finished(run) {myRun = run; if (phase === 'results') showResults(); else {g.closeM(); g.render()}},
  };

  // ---------- Waiting panel and podium ----------
  function ranking() {
    return playerList().sort((a, b) =>
      (a.finishedAt ? 0 : 1) - (b.finishedAt ? 0 : 1) || (a.finishedAt || 0) - (b.finishedAt || 0) || (b.maxRow || 0) - (a.maxRow || 0) || (b.score || 0) - (a.score || 0) || (net.isGone(a) ? 1 : 0) - (net.isGone(b) ? 1 : 0));
  }
  const describe = p => (p.finishedAt ? T().reachedGoal : g.fmtAlt(g.alt(p.maxRow || 0))) + (net.isGone(p) ? ` (${T().leftTag})` : '');

  function showResults() {
    const r = ranking(), place = (p, i) => p ? `<div class="place p${i + 1}">${g.climberSvg(...COLORS[p.slot])}<span class="name">${esc(nameFor(p))}</span><div class="block">${i + 1}</div></div>` : '<div class="place"></div>';
    $('panel').style.setProperty('--c', 'var(--acc)');
    $('panel').innerHTML = `<div class="end"><span class="tag" style="color:var(--mut)">${esc(allDone() ? T().runOver : T().timeUp)}</span><h2 id="qh">${esc(T().results)}</h2>
      <div class="podium">${place(r[1], 1)}${place(r[0], 0)}${place(r[2], 2)}</div>
      <ol class="standings">${r.map(p => `<li>${esc(nameFor(p))}: ${esc(describe(p))}, ${p.score || 0} ${esc(T().points)}</li>`).join('')}</ol>
      <div class="row"><button id="mpHome" aria-label="${esc(T().toStart)}" title="${esc(T().toStart)}">${ICON_HOME}</button><button class="main" id="mpAgain" aria-label="${esc(T().toLobby)}" title="${esc(T().toLobby)}">${ICON_AGAIN}</button></div></div>`;
    $('modal').classList.remove('top'); $('modal').hidden = false;
  }

  function backToLobby() {
    g.closeM(); g.endRun(); myRun = null; phase = 'lobby';
    net.backToLobby(code);
    g.showView('lobby'); drawLobby();
  }

  // ---------- Lifecycle ----------
  // Our record is gone (purged while we were offline) or the room disappeared.
  function onLost() {
    if (phase === 'lobby') {cleanup(); code = null; enterRoom(); return}
    if (phase === 'playing') {cleanup(); code = null; g.showView('lobby'); drawMessage(T().errLost)}
  }

  function cleanup() {
    if (unwatch) unwatch();
    if (unwatchConn) unwatchConn();
    clearInterval(tick); unwatch = unwatchConn = null; tick = null; $('countdown').hidden = true;
    if (phase === 'playing' || phase === 'results') g.endRun();
    phase = 'idle'; myRun = null;
  }

  return {
    active: () => phase !== 'idle',
    async leave() {
      const c = code, s = slot, keep = phase === 'playing' || phase === 'results';
      cleanup(); code = null; slot = null;
      if (c != null) await net.leaveRoom(c, s, keep).catch(e => console.error(e));
    },
    open() {
      g.showView('lobby');
      if (!net.isConfigured()) {drawMessage(T().notConfigured); return}
      if (code) {if (phase === 'lobby') drawLobby(); return}
      enterRoom();
    },
    bind() {
      document.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.id === 'mpReady') net.updateMe(code, {ready: !me()?.ready});
        else if (b.id === 'mpLeave') location.hash = '';
        else if (b.id === 'mpHome') location.hash = '';
        else if (b.id === 'mpAgain') backToLobby();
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
