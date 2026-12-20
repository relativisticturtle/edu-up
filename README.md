# edu-up

Small educational games that run as a static website (for example on GitHub Pages).

## Climb to Space

A roguelike climbing quiz. The player climbs from the ground to a space station
along a randomly generated map hidden in fog. Every node is a question, coloured
by subject; diamonds are harder challenge questions and heart questions give an
extra life. A wrong answer costs a life and sends the player back down.

The game engine is generic. All learning content (subjects, questions, question
generators, UI language and an optional overview tab) comes from a **content pack**.

```
index.html            page shell
css/style.css         styles
js/game.js            game engine
js/packs.js           pack loading and decryption
packs/index.json      pack id -> file
packs/demo.js         public demo pack (plain ES module)
packs/*.enc.json      encrypted packs
tools/build-pack.mjs  builds and encrypts a pack
```

Choose a pack with `?pack=<id>`; the default is set in `packs/index.json`.

## Content packs

A pack is an ES module whose default export looks like this (see `packs/demo.js`):

```js
export default {
  id: 'demo', lang: 'en', locale: 'en-GB',
  subjects: {ar: {name: 'Arithmetic', abbr: 'Ar', color: '#2f6fe0', text: ['#1f5fbf', '#8fbaff']}},
  levels: {g: 'Basic', u: 'Challenge'},
  questions: [/* {id, s, l, q, e, o+a | n+u, f?} */],
  generators: [/* {s, l, k, f: () => question} */],
  genRate: {ar: 1, '*': 0.3},          // share of generated questions per subject
  overview: {intro, tipLabel, sections}, // optional overview tab
  strings: {/* overrides of the English UI texts in js/game.js */},
};
```

Question fields: `s` subject id, `l` level (`g` basic, `u` challenge), `q` question,
`e` explanation, and either `o` (options) with `a` (index of the right option) or
`n` (accepted numeric answers as strings) with an optional unit `u`. `f: 1` marks an
"understanding" question.

### Encrypted packs

Some packs are kept out of this repository in plain form and only published
encrypted. The pack source (`pack.js` plus an optional `questions.json`) lives in a
private location, and is built with:

```sh
PACK_PASSPHRASE='…' node tools/build-pack.mjs path/to/se_stem_12yr packs/se_stem_12yr.enc.json
```

The pack is encrypted with AES-256-GCM using a key derived from the passphrase
(PBKDF2-SHA-256). Packs are listed in `packs/index.json`:

```json
{
  "default": "se_stem_12yr",
  "packs": {
    "demo": {"file": "demo.js"},
    "se_stem_12yr": {"file": "se_stem_12yr.enc.json", "key": "…"}
  }
}
```

With a `key` in the index the pack opens without any input; this keeps the content
out of plain view and out of search engines, but anyone who reads the source can
decrypt it. Leave the `key` out to require a passphrase instead: the game then asks
for it, or takes it from the URL fragment (`#key=…`, never sent to the server), and
remembers it in the browser.

For local testing, build a plain copy that git ignores and open `?pack=se_stem_12yr.local`:

```sh
node tools/build-pack.mjs path/to/se_stem_12yr packs/se_stem_12yr.local.js
```

## Running locally

The page loads its scripts as modules and fetches packs, so it must be served over
http:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000.

## GitHub Pages

Settings → Pages → Source: *Deploy from a branch*, branch `main`, folder `/ (root)`.
