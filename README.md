# Kołacz — live-coding music sequencer

A browser-based, terminal-style live-coding sequencer. You write short patterns
(`bd*4`, `<0 5 3 4>`, `strum("0 4 5 3", "folk")`), and the page plays them with
its own synthesizers, drums, guitar amps and effects — no samples, no server.

Przeglądarkowy sekwencer muzyczny sterowany kodem. Piszesz krótkie wzorce, a
strona gra je własnymi syntezatorami, perkusją, wzmacniaczami gitarowymi i
efektami. Bez sampli, bez serwera. Przykłady są po polsku (słowa kluczowe DSL
po angielsku); interfejs zna 7 języków.

<<<<<<< HEAD
## Quick start
=======
View your app in AI Studio: https://ai.studio/apps/dfdbae79-5806-4aef-9011-2b46a9ff0713
>>>>>>> theirs

```bash
npm install
npm run dev          # http://localhost:3000
```

| Command | What it does |
| --- | --- |
| `npm run dev` | dev server with hot reload |
| `npm run build` | production build into `dist/` (relative paths, works under any URL prefix) |
| `npm run build:single` | one self-contained `dist-single/index.html` (JS + CSS inline, opens from `file://`) |
| `npm test` | DSP audits, notation, `.when`, pattern logic, presets (31 presets × 7 languages) |
| `npx tsc --noEmit` | type check |

Node 20+ is recommended. `.npmrc` sets `legacy-peer-deps=true` (a peer dependency of the build chain is stricter than the versions in use).

## Publishing on GitHub Pages

1. Create a repository and push this project to the `main` branch.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The workflow `.github/workflows/pages.yml` type-checks, builds and deploys `dist/`.
   The site appears at `https://<user>.github.io/<repo>/`.

The build uses `base: './'`, so no repository name needs to be configured.
Audio starts after the first click or key press (browser autoplay rules).

## Language in a nutshell

```js
bpm(120)
songBars(8)                         // loop length (or song([4,"intro"],[4,"drop"]))
const KEY   = scale("a", "minor", 2)
const STYLE = strum("0 4 5 3", "folk")           // one strum pattern in a constant

$KICK:   s("bd*4").duck(0.4)
$GUITAR: deg(STYLE).scale(KEY).i("guitar").chord("guitar").amp("acoustic")
$BASS:   deg(STYLE.match("D").lowest()).scale(KEY).oct(-1).i("bass")   // filter, don't rewrite
$LEAD:   deg("<[4@2 2 4] [0@4]>").scale(KEY).oct(1).i("flute").when("5-8")
```

* sources: `s`/`samp` (samples), `n`/`note` (absolute notes), `d`/`deg` (scale degrees, need `.scale()`), `c`/`chord` (chord symbols); instrument via `.i("guitar")`
* mini-notation: `~` rest, `*n`, `[a b]`, `<a b>`, `!n`, `a,b` chord, `x@2` longer note
* pattern logic: `and/or/xor/not(A, mask)`, `.match("D"|"U"|"0"|"bd")`, `.lowest()`, `.highest()`, `.changed()`, `.every(n)`, `.prob(p)`
* structure: `song`, `songBars`, `.only(section)`, `.skip(section)`, `.when("5-8, 12")`, `.unless(...)`, `modulate(semitones, bars)`
* the in-app Help dialog lists everything; presets 01–17 are a step-by-step tutorial.

## Layout

```
src/engine/   DSL (dsl*.ts), mini-notation, audio engine (audio*.ts), guitar and vocal synths, IPA
src/components/  editor, track inspector, header, timeline
public/presets/  presets as JSON segments (code + per-language comments) and index.json
tests/        DSP simulation (simAudio.ts) and test suites
```

Adding a preset: create `public/presets/<id>.json` (an array of `{ "text": "..." }` and
`{ "lang:pl": "...", "lang:en": "..." }` segments; missing languages fall back to English),
add an entry to `public/presets/index.json`, and import it in `src/engine/presets.ts`.
`npm test` fails if any of the three is out of sync, or if a sample is longer than 30 s.
