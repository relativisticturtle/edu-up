// Content pack loading.
//
// The pack is chosen with ?pack=<id> (default: "demo") and looked up in
// packs/index.json, which maps each id to its file: either a plain ES module
// (.js) or an encrypted pack (.enc.json) made by tools/build-pack.mjs.
//
// An encrypted pack needs a passphrase. It can be given in the URL fragment
// (#key=...), which browsers never send to the server, or typed into the form
// that is shown otherwise. The passphrase is remembered in localStorage.

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const keyStore = id => `climb:${id}:key`;

export async function decryptPack(envelope, passphrase) {
  const {kdf, iv, data} = envelope;
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    {name: 'PBKDF2', hash: kdf.hash, salt: b64(kdf.salt), iterations: kdf.iterations},
    base, {name: 'AES-GCM', length: 256}, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: b64(iv)}, key, b64(data));
  return dec.decode(plain);
}

async function importSource(source) {
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
  try {return (await import(url)).default} finally {URL.revokeObjectURL(url)}
}

function askPassphrase(container, error) {
  return new Promise(resolve => {
    container.innerHTML = `<div class="lock"><strong>This content pack is locked.</strong>
      <form id="lockForm"><input id="lockKey" type="password" autocomplete="current-password" aria-label="Passphrase" placeholder="Passphrase"><button class="main" type="submit">Unlock</button></form>
      ${error ? '<p class="err">Wrong passphrase.</p>' : ''}</div>`;
    const form = container.querySelector('#lockForm');
    form.addEventListener('submit', e => {e.preventDefault(); resolve(form.querySelector('#lockKey').value)}, {once: true});
    form.querySelector('#lockKey').focus();
  });
}

function takeKeyFromFragment(id) {
  const m = location.hash.match(/(?:^#|&)key=([^&]+)/);
  if (!m) return;
  try {localStorage.setItem(keyStore(id), decodeURIComponent(m[1]))} catch (e) {}
  history.replaceState(null, '', location.pathname + location.search);
}

export async function loadPack(container) {
  const id = new URLSearchParams(location.search).get('pack') || 'demo';
  if (!/^[\w.-]+$/.test(id)) {container.textContent = 'Invalid pack name.'; return null}
  takeKeyFromFragment(id);
  try {
    const index = await (await fetch('packs/index.json')).json();
    const file = index[id] || (id.endsWith('.local') ? `${id}.js` : null);
    if (!file || !/^[\w.-]+$/.test(file)) throw new Error(`Unknown pack "${id}"`);
    if (!file.endsWith('.enc.json')) return (await import(`../packs/${file}`)).default;
    const envelope = await (await fetch(`packs/${file}`)).json();
    let pass = null, failed = false;
    try {pass = localStorage.getItem(keyStore(id))} catch (e) {}
    for (;;) {
      if (pass == null) pass = await askPassphrase(container, failed);
      try {
        const pack = await importSource(await decryptPack(envelope, pass));
        try {localStorage.setItem(keyStore(id), pass)} catch (e) {}
        container.innerHTML = '';
        return pack;
      } catch (e) {
        if (!(e instanceof DOMException)) throw e; // decrypt failed = wrong passphrase
        failed = true; pass = null;
        try {localStorage.removeItem(keyStore(id))} catch (e) {}
      }
    }
  } catch (e) {
    console.error(e);
    container.innerHTML = `<p style="padding:20px">Could not load the content pack "${id}".</p>`;
    return null;
  }
}
