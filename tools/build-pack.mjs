#!/usr/bin/env node
// Build a content pack for the game.
//
//   node tools/build-pack.mjs <pack-dir> <output>
//
// <pack-dir> holds pack.js (an ES module with `export default {...}`) and,
// optionally, questions.json. The question bank is prepended to the module as
// `const QUESTIONS = [...]`.
//
// If <output> ends in .enc.json the module is encrypted with AES-256-GCM, using
// a key derived (PBKDF2-SHA-256) from the PACK_PASSPHRASE environment variable.
// Otherwise the plain module is written, e.g. for local testing as
// packs/<id>.local.js (ignored by git).

import {readFile, writeFile, access} from 'node:fs/promises';
import {join} from 'node:path';
import {webcrypto as crypto} from 'node:crypto';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) {
  console.error('Usage: node tools/build-pack.mjs <pack-dir> <output.js | output.enc.json>');
  process.exit(1);
}

const exists = p => access(p).then(() => true, () => false);
const qPath = join(dir, 'questions.json');
const questions = await exists(qPath) ? JSON.parse(await readFile(qPath, 'utf8')) : [];
const source = `const QUESTIONS = ${JSON.stringify(questions)};\n` + await readFile(join(dir, 'pack.js'), 'utf8');

if (!out.endsWith('.enc.json')) {
  await writeFile(out, source);
  console.log(`Wrote ${out} (plain, ${questions.length} questions)`);
  process.exit(0);
}

const passphrase = process.env.PACK_PASSPHRASE;
if (!passphrase) {
  console.error('Set PACK_PASSPHRASE to encrypt the pack.');
  process.exit(1);
}
const b64 = u8 => Buffer.from(u8).toString('base64');
const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const iterations = 310000;
const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({name: 'PBKDF2', hash: 'SHA-256', salt, iterations}, base, {name: 'AES-GCM', length: 256}, false, ['encrypt']);
const data = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, new TextEncoder().encode(source)));
const envelope = {format: 'climb-pack', version: 1, kdf: {name: 'PBKDF2', hash: 'SHA-256', iterations, salt: b64(salt)}, cipher: 'AES-GCM', iv: b64(iv), data: b64(data)};
await writeFile(out, JSON.stringify(envelope) + '\n');
console.log(`Wrote ${out} (encrypted, ${questions.length} questions)`);
