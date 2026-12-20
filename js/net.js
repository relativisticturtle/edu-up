// Multiplayer networking on Firebase Realtime Database.
//
// Data layout (see database.rules.json):
//   rooms/<CODE>/meta              {state: 'lobby'|'playing', created, seed?, startAt?}
//   rooms/<CODE>/slots/<0..3>      uid of the player holding that colour slot (max 4 players)
//   rooms/<CODE>/players/<uid>     {slot, name, ready, node, row, maxRow, score, lives, done, finishedAt}
//
// The Firebase SDK is loaded from the CDN only when multiplayer is opened.
// Add ?emulator to the page URL to use local Firebase emulators instead.

import config from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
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

export const normaliseCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

export async function createRoom(name) {
  for (let i = 0; i < 10; i++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => CODE_CHARS[b % CODE_CHARS.length]).join('');
    const r = await fb.runTransaction(roomRef(code, 'meta'), m => m ? undefined : {state: 'lobby', created: serverNow()});
    if (r.committed) {await joinRoom(code, name); return code}
  }
  throw new Error('Could not create a room');
}

// Resolves to the slot number, or throws 'full' / 'started' / 'missing'.
export async function joinRoom(code, name) {
  const meta = (await fb.get(roomRef(code, 'meta'))).val();
  if (!meta) throw new Error('missing');
  const mine = (await fb.get(roomRef(code, `players/${uid}`))).val();
  if (mine) return mine.slot;
  if (meta.state !== 'lobby') throw new Error('started');
  for (let slot = 0; slot < MAX_PLAYERS; slot++) {
    const r = await fb.runTransaction(roomRef(code, `slots/${slot}`), v => v ? undefined : uid);
    if (!r.committed) continue;
    const me = roomRef(code, `players/${uid}`);
    await fb.set(me, {slot, name, ready: false});
    // Leave the room automatically if the tab is closed or the connection drops.
    fb.onDisconnect(me).remove();
    fb.onDisconnect(roomRef(code, `slots/${slot}`)).remove();
    return slot;
  }
  throw new Error('full');
}

export async function leaveRoom(code, slot) {
  const players = (await fb.get(roomRef(code, 'players'))).val() || {};
  if (Object.keys(players).length <= 1) await fb.remove(roomRef(code, 'meta')).catch(() => {});
  await fb.remove(roomRef(code, `players/${uid}`));
  await fb.remove(roomRef(code, `slots/${slot}`));
}

export const updateMe = (code, data) => fb.update(roomRef(code, `players/${uid}`), data);

// Start the game once: only the first caller moves the room from lobby to playing.
export const startGame = (code, countdownMs) => fb.runTransaction(roomRef(code, 'meta'), m =>
  m && m.state === 'lobby' ? {...m, state: 'playing', seed: Math.floor(Math.random() * 1e9), startAt: serverNow() + countdownMs} : undefined);

export const backToLobby = code => fb.runTransaction(roomRef(code, 'meta'), m =>
  m && m.state === 'playing' ? {state: 'lobby', created: m.created} : undefined);

// Calls cb({meta, players}) on every change. Returns an unsubscribe function.
export function watchRoom(code, cb) {
  return fb.onValue(roomRef(code), s => {const v = s.val() || {}; cb({meta: v.meta || null, players: v.players || {}})});
}

export const markFinished = code => fb.update(roomRef(code, `players/${uid}`), {finishedAt: fb.serverTimestamp()});
