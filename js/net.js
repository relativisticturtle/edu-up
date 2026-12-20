// Multiplayer networking on Firebase Realtime Database.
//
// Data layout (see database.rules.json):
// There is one shared room (see ROOM in multiplayer.js); the layout allows more.
//   rooms/<CODE>/meta              {state: 'lobby'|'playing', created, seed?, startAt?}
//   rooms/<CODE>/slots/<0..3>      uid of the player holding that colour slot (max 4 players)
//   rooms/<CODE>/players/<uid>     {slot, name, ready, online, left?, node, row, maxRow, score, lives, done, finishedAt}
//
// The Firebase SDK is loaded from the CDN only when multiplayer is opened.
// Add ?emulator to the page URL to use local Firebase emulators instead.

import config from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
export const MAX_PLAYERS = 4;
const EMULATOR = new URLSearchParams(location.search).has('emulator');
const CONFIG = EMULATOR ? {apiKey: 'demo', projectId: 'demo-edu-up', databaseURL: 'http://127.0.0.1:9000?ns=demo-edu-up'} : config;
export const isConfigured = () => !!CONFIG;

let db, uid, fb, offset = 0;

export async function connect() {
  if (db) return uid;
  const [{initializeApp}, auth, rtdb] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-database.js`)]);
  fb = rtdb;
  const app = initializeApp(CONFIG);
  const a = auth.getAuth(app);
  db = rtdb.getDatabase(app);
  if (EMULATOR) {
    auth.connectAuthEmulator(a, 'http://127.0.0.1:9099', {disableWarnings: true});
    rtdb.connectDatabaseEmulator(db, '127.0.0.1', 9000);
  }
  uid = (await auth.signInAnonymously(a)).user.uid;
  rtdb.onValue(rtdb.ref(db, '.info/serverTimeOffset'), s => {offset = s.val() || 0});
  return uid;
}

export const myId = () => uid;
export const serverNow = () => Date.now() + offset;
const roomRef = (code, path = '') => fb.ref(db, `rooms/${code}${path ? '/' + path : ''}`);

// A player record stays in the room when its connection drops (online: false)
// or when the player leaves a running game (left: true), so that the result
// still counts. Such records are purged in the lobby, by any client.
export const isGone = p => p.left || p.online === false;

export async function purgeGone(code, players) {
  for (const [id, p] of Object.entries(players || {})) {
    if (id === uid || !isGone(p)) continue;
    await fb.remove(roomRef(code, `players/${id}`)).catch(() => {});
    await fb.remove(roomRef(code, `slots/${p.slot}`)).catch(() => {});
  }
}

function keepOnline(code) {
  const me = roomRef(code, `players/${uid}`);
  fb.onDisconnect(me).cancel();
  fb.onDisconnect(fb.child(me, 'online')).set(false);
}

// Resolves to the slot number, or throws 'full' / 'started'. Creates the room
// if it does not exist. A game is "stale" if nobody active is left in it or it
// ended long ago (after maxGameMs); then the room is reset to the lobby on joining.
export async function joinRoom(code, name, maxGameMs) {
  await fb.runTransaction(roomRef(code, 'meta'), m => m ? undefined : {state: 'lobby', created: serverNow()});
  const room = (await fb.get(roomRef(code))).val() || {};
  const meta = room.meta, players = room.players || {}, slots = room.slots || {};
  if (players[uid] && !players[uid].left) {await fb.update(roomRef(code, `players/${uid}`), {online: true}); keepOnline(code); return players[uid].slot}
  const active = Object.entries(players).filter(([id, p]) => id !== uid && !isGone(p));
  const stale = meta.state === 'playing' && (!active.length || serverNow() > (meta.startAt || 0) + maxGameMs);
  if (meta.state !== 'lobby' && !stale) throw new Error('started');
  if (players[uid]) await fb.remove(roomRef(code, `players/${uid}`));
  if (players[uid] && slots[players[uid].slot] === uid) await fb.remove(roomRef(code, `slots/${players[uid].slot}`));
  await purgeGone(code, players);
  // Free slots left behind by players who are gone (e.g. an interrupted leave).
  if (!active.length) for (const k of Object.keys(slots)) await fb.remove(roomRef(code, `slots/${k}`)).catch(() => {});
  for (let slot = 0; slot < MAX_PLAYERS; slot++) {
    const r = await fb.runTransaction(roomRef(code, `slots/${slot}`), v => v ? undefined : uid);
    if (!r.committed) continue;
    await fb.set(roomRef(code, `players/${uid}`), {slot, name, ready: false, online: true});
    keepOnline(code);
    if (stale) await backToLobby(code);
    return slot;
  }
  throw new Error('full');
}

// Calls onLost() if we come back online and our record is gone (purged by others).
export function watchConnection(code, onLost) {
  let first = true;
  return fb.onValue(fb.ref(db, '.info/connected'), async s => {
    if (!s.val()) return;
    if (first) {first = false; return}
    const mine = (await fb.get(roomRef(code, `players/${uid}`))).val();
    if (mine && !mine.left) {await fb.update(roomRef(code, `players/${uid}`), {online: true}); keepOnline(code)}
    else onLost();
  });
}

// keepResult: leave a running game but keep the record (and result) in it.
export async function leaveRoom(code, slot, keepResult) {
  const me = roomRef(code, `players/${uid}`);
  await fb.onDisconnect(me).cancel();
  await fb.onDisconnect(fb.child(me, 'online')).cancel();
  if (keepResult) {await fb.update(me, {left: true, online: false}); return}
  const players = (await fb.get(roomRef(code, 'players'))).val() || {};
  if (Object.values(players).filter(p => !isGone(p)).length <= 1) await fb.remove(roomRef(code, 'meta')).catch(() => {});
  await fb.remove(me);
  await fb.remove(roomRef(code, `slots/${slot}`));
}

export const updateMe = (code, data) => fb.update(roomRef(code, `players/${uid}`), data);

// Start the game once: only the first caller moves the room from lobby to playing.
// (A transaction may first run on an empty local cache; returning null then lets
// the server answer with the real value and run it again.)
export const startGame = (code, countdownMs) => fb.runTransaction(roomRef(code, 'meta'), m =>
  m === null ? null : m.state === 'lobby' ? {...m, state: 'playing', seed: Math.floor(Math.random() * 1e9), startAt: serverNow() + countdownMs} : undefined,
  // Not applied locally: every client tries to start, and only the committed seed may be shown.
  {applyLocally: false});

export async function backToLobby(code) {
  await fb.runTransaction(roomRef(code, 'meta'), m => m === null ? null : m.state === 'playing' ? {state: 'lobby', created: m.created} : undefined);
  await purgeGone(code, (await fb.get(roomRef(code, 'players'))).val());
}

// Calls cb({meta, players}) on every change. Returns an unsubscribe function.
export function watchRoom(code, cb) {
  return fb.onValue(roomRef(code), s => {const v = s.val() || {}; cb({meta: v.meta || null, players: v.players || {}})});
}

export const markFinished = code => fb.update(roomRef(code, `players/${uid}`), {finishedAt: fb.serverTimestamp()});
