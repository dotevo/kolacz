# TODO — Kołacz Live Sequencer (DSL architecture and fixes)

> Working document, kept up to date with the design decisions made before changes to the engine and UI.

---

## 1. Language fundamentals (DSL) — current decisions

### A. Agreed rules and names (no backward-compatibility obligation)
1. **Two forms of base calls (short and long):**
   - `n(...)` / `note(...)` — concrete pitches (`a3`, `c#4`, `E5` as a note in octave 5, articulations `v D U b / h p`) and the target track for FX/timbres.
   - `d(...)` / `deg(...)` — scale degrees (`0 2 4`, `0,2,4`).
     - **Strict-type rule:** `deg` without `.scale(...)` **does not play** (no hidden default scale). The ghost preview at the end of the line shows the final type/state (e.g. `// -> deg (add .scale())`), so the user sees at once that the pattern is not yet a `note`.
     - `.oct(...)` works on `deg`, `note` and `chord` alike.
   - `s(...)` / `samp(...)` — sample / drum patterns (`bd ~ [sd sd] ~`).
   - `c(...)` / `chord(...)` — chord progressions (`<Am F C G>`, `Cm@2 G7@2`, `C F G`) with **exactly the same mini-notation rules as `note`** (spaces = split of one bar, `<>` = one per bar, `@`, `*`, `[]`, `~`, `D/U`).
2. **One shared, extensible catalogue of styles and types (`dslCatalog.ts`):**
   - No more inconsistent names in different places (`island` vs `campfire` vs `pop`). One canonical set of names for strum styles (`strum`), chords/voicings (`chord`), arpeggios (`arp`), gallops (`gallop`) and instruments — shared by the engine, autocompletion, `ncurses` widgets and the docs, so new entries are added in one place.
   - In effect `note("A3 ...").chord("maj")` and `chord("Am ...")` produce the same result type in the engine (polyphonic `note`).
3. **`.spread(...)` is separate from `strum(...)`:**
   - The delay between strings of a stroke is `.spread(0.028)`.
   - `strum(...)` / `.strum(...)` is only for the strumming rhythm; `.pattern({ intro: strum(...), riff: gallop(...) })` mixes styles across sections.
4. **Unified logic and filter operations, independent of the notation type (`note`, `deg`, `chord`, `samp`):**
   - `and`, `or`, `xor`, `not`, `every`, `prob`, `changed`, `lowest`, `highest` and **`match(...)`** (instead of the overloaded `.only("D")`) work on the event structure alone, without looking at the semantics of the base type, both as functions and as methods on every track type.
   - **`.only(...)`** remains a filter for **song sections** only (`.only("intro", "chorus")`).
   - **`.match(...)`** filters concrete events in a pattern: stroke direction (`"D"`, `"U"`), specific notes/degrees/samples/chords (`"0"`, `"bd"`, `"A3"`, `"Am"`), value lists, etc.
   - **Removing pitch vs articulation + token replacement:**
     - A function/method turning notes/chords/samples into `0` (`rhythm()`).
     - A function/method removing ornaments/articulations `v`, `D`, `U`, `b`, `h`, `p` while keeping pitch (`plain()`).
     - `replace(pat, from, to)` / `.replace(...)` (and the map `{ "0": "sh" }`) — replaces whole tokens while keeping time modifiers (`@2`).
5. **Universal parameter value generators:**
   - Instead of `panRand`, `panSweep`, `autopan` use the general `rand(min, max)`, `sweep(min, max, steps)`, `wave(min, max, cycles)`, `pingpong(a, b)` on any parameter (`.pan()`, `.gain()`, `.lpf()`, `.pm()`, ...).

### B. Final decisions (closed and implemented)
1. **Instrument selection name (instead of `.s()` / `.sound()`):** **`.i(...)` / `.inst(...)`** (`s` is reserved for `s(...)` / `samp(...)`).
2. **Names for "turn the note into `0`" and "remove `v D U b`":** **`rhythm()`** (notes/chords/samples become `0`, rhythm kept) and **`plain()`** (removes ornaments and articulations `v`, `D`, `U`, `b`, `h`, `p`, `/`, keeps pitch).
3. **Default timbre when a `note`/`chord` track has no `.i(...)` yet:** `note(...)` / `n(...)` defaults to **`saw`**, `chord(...)` / `c(...)` defaults to **`piano`**.

---

## 2. Bugs found and improvements after the fundamentals were fixed

- [x] **Lesson 13 / 19 (`19_logika_wzorcow`) — wrong preview after filters `.match("D")`, `.lowest()`, `.and()`, etc.**
  - *Fix:* `buildGhostLineHtml` and the immutable `Pat` filters show the actually filtered strokes (filtered-out events are dimmed or skipped, e.g. no `0U` for `.match("D")`).
- [x] **Tutorial 4 (`04_gitara_artykulacje`) — `gallop` preview while `strum` plays, and `Em` vs `E5` mix-up**
  - *Fix:* inactive branches of section maps (`riff: gallop(...)`) compute their preview from the section's own configuration (`.chord("power")` → `E5`), and live highlighting distinguishes identical texts across sections.
- [x] **#6 — `ncurses` widgets and value hints inside section maps `{ ... }`**
  - *Fix:* widget scanning and value autocompletion also work inside section maps (`.pickup({ intro: "mid", _: "bridge" })`, `.amp({ ... })`, `.cab({ ... })`, `.i({ ... })`, `.chord({ ... })`, `.strum({ ... })`, ...).
- [x] **#8 and #10 — chord preview at `.chord(...)` and `oct` naming (`D8` vs `D6 D8`)**
  - *Fix:* the `.chord("oct")` chord is labelled **`D+8`**, and `.chord(...)` shows the notes / intervals of the active chord.
- [x] **`.strum({ intro: "island", _: "punk" })` and `chord({ ... }).strum({ ... })`**
  - *Fix:* a section map of strum styles can be applied directly on a track via `.strum({ ... })` and `.pattern({ ... })` (instead of the older `chords(..., ...)`).
- [x] **Docs (`HelpModal`) and tutorial presets updated**
  - *Fix:* help unified in 7 languages and all tutorial presets and examples migrated to the final DSL syntax.

---

## 3. Review after the merge (our version)

Fixes made while merging the AI Studio changes (they did not work in the incoming package):

- `audio.ts` imported a nonexistent `CHORDS` -> the build broke (now `CHORD_SYMBOL_INTERVALS`).
- `replace()` on a track did not work in user code (a string literal is wrapped in a `Pat` and was taken for a map).
- `strum()` with an unknown style silently played garbage -> now a readable error listing the styles.
- Strum styles have one canonical name (`island`, `folk`, ...); there are no aliases (`campfire`, `ballad`, `pop`).
- Tests: `strum("<...>")` checks real events (not a static preview), `wave` is not shadowed, `kind === 'drum'`.
- Help headings `.s("guitar")` -> `.i("guitar")`.
- Tutorials are numbered by index order; the campfire tutorial is lesson 14.
- Guitar view: the strum "hand" ball follows a physical model (`src/engine/strumBall.ts`) covered by `tests/strumball.test.ts`.
- Ghost preview ids are per occurrence (`ghostEventId`), so repeats from one token (`hh*8`, strum strokes) light up one at a time.

Open for discussion: `.accent()` still does not exist; the preview of `deg` without `.scale()` shows the type but the editor gives no warning.
