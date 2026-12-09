# TODO — Kołacz Live Sequencer (Architektura DSL i poprawki)

> Dokument roboczy utrzymywany na bieżąco na podstawie ustaleń projektowych przed wdrożeniem zmian w silniku i UI.

---

## 1. Fundamenty języka (DSL) — ustalenia bieżące

### A. Ustalone zasady i nazwy (bez obowiązku kompatybilności wstecznej)
1. **Dwie formy wywołań bazowych (krótka i długa):**
   - `n(...)` / `note(...)` — konkretne dźwięki/wysokości (`a3`, `c#4`, `E5` jako nuta w 5. oktawie, artykulacje `v D U b / h p`) oraz docelowy tor dla FX/brzmień.
   - `d(...)` / `deg(...)` — stopnie skali (`0 2 4`, `0,2,4`).
     - **Zasada ścisłego typu:** `deg` bez `.scale(...)` **nie gra** (brak ukrytej domyślnej skali). W ghosting preview na końcu linii pokazujemy typ/stan końcowy (np. `// -> deg (dodaj .scale())`), żeby użytkownik od razu widział, że wzorzec nie jest jeszcze `note`.
     - `.oct(...)` działa zarówno na `deg`, jak i na `note`/`chord`.
   - `s(...)` / `samp(...)` — wzorce sampli / perkusji (`bd ~ [sd sd] ~`).
   - `c(...)` / `chord(...)` — progresje akordowe (`<Am F C G>`, `Cm@2 G7@2`, `C F G`) działające **identycznie z zasadami mini-notacji jak `note`** (spacje = podział jednego taktu, `<>` = po jednym na takt, `@`, `*`, `[]`, `~`, `D/U`).
2. **Jednolity, rozszerzalny katalog stylów i typów (`dslCatalog.ts`):**
   - Koniec z niespójnymi nazwami w różnych miejscach (`island` vs `campfire` vs `pop`). Jeden kanoniczny zestaw nazw stylów bicia (`strum`), akordów/voicingów (`chord`), arpeggii (`arp`), galopów (`gallop`) i instrumentów — współdzielony przez silnik, autouzupełnianie, widgety `ncurses` i dokumentację, tak aby łatwo było dodawać kolejne pozycje w jednym miejscu.
   - Efektywnie `note("A3 ...").chord("maj")` oraz `chord("Am ...")` produkują w silniku ten sam typ wynikowy (wielogłosowe `note`).
3. **Rozdzielenie `.spread(...)` od `strum(...)`:**
   - Opóźnienie między strunami przy biciu nazywa się `.spread(0.028)`.
   - `strum(...)` / `.strum(...)` zostaje wyłącznie dla rytmu bicia; `.pattern({ intro: strum(...), riff: gallop(...) })` pozwala mieszać style w sekcjach.
4. **Ujednolicone operacje logiczne i filtrujące niezależne od typu zapisu (`note`, `deg`, `chord`, `samp`):**
   - Operacje `and`, `or`, `xor`, `not`, `every`, `prob`, `changed`, `lowest`, `highest` oraz **`match(...)`** (zamiast przeciążonego `.only("D")`) działają na samej strukturze zdarzeń bez zaglądania w semantykę typu bazowego, zarówno jako funkcje, jak i metody na każdym typie toru.
   - **`.only(...)`** pozostaje wyłącznie filtrem **sekcji utworu** (`.only("intro", "chorus")`).
   - **`.match(...)`** filtruje konkretne zdarzenia we wzorcu: kierunek bicia (`"D"`, `"U"`), konkretne nuty/stopnie/sample/akordy (`"0"`, `"bd"`, `"A3"`, `"Am"`), listy wartości itp.
   - **Usuwanie wysokości vs artykulacji + podmiana tokenów:**
     - Funkcja/metoda zamieniająca nuty/akordy/sample na `0` (roboczo `removeNote` vs `rhythm` / `stripPitch` — nazwa do finalnego wyboru).
     - Funkcja/metoda usuwająca ozdobniki/artykulacje `v`, `D`, `U`, `b`, `h`, `p` z zachowaniem wysokości (roboczo `removeExtra` vs `plain` / `clean` — nazwa do finalnego wyboru).
     - `replace(pat, from, to)` / `.replace(...)` (oraz mapa `{ "0": "sh" }`) — podmiana całych tokenów z zachowaniem modyfikatorów czasu (`@2`).
5. **Uniwersalne generatory wartości parametrów:**
   - Zamiast `panRand`, `panSweep`, `autopan` używamy ogólnych `rand(min, max)`, `sweep(min, max, steps)`, `wave(min, max, cycles)`, `pingpong(a, b)` na dowolnym parametrze (`.pan()`, `.gain()`, `.lpf()`, `.pm()`, itd.).

### B. Ustalenia końcowe (zamknięte i wdrożone)
1. **Nazwa wyboru instrumentu (zamiast `.s()` / `.sound()`):**
   - Wybrano **`.i(...)` / `.inst(...)`** (uwolnienie `s` wyłącznie dla `s(...)` / `samp(...)`).
2. **Nazwy na „zamień nutę na `0`” i „usuń `v D U b`”:**
   - Wybrano **`rhythm()`** (zamiana nut/akordów/sampli na `0` z zachowaniem rytmu) oraz **`plain()`** (usunięcie ozdobników i artykulacji `v`, `D`, `U`, `b`, `h`, `p`, `/` z zachowaniem wysokości).
3. **Domyślne brzmienie gdy tor `note`/`chord` nie wywoła jeszcze `.i(...)`:**
   - `note(...)` / `n(...)` startuje domyślnie z brzmieniem **`saw`**, a `chord(...)` / `c(...)` domyślnie z brzmieniem **`piano`**.

---

## 2. Wykryte błędy i ulepszenia po ustaleniu fundamentów

- [x] **Lekcja 13 / 19 (`19_logika_wzorcow`) — błędny podgląd po filtrach `.match("D")`, `.lowest()`, `.and()`, itd.**
  - *Rozwiązanie:* `buildGhostLineHtml` oraz logika niemutowalnych filtrów `Pat` pokazują rzeczywiste przefiltrowane uderzenia (z wygaszeniem lub pominięciem odfiltrowanych zdarzeń, np. bez `0U` przy `.match("D")`).
- [x] **Tutorial 4 (`04_gitara_artykulacje`) — podgląd `gallop` podczas gry `strum` i przekłamanie `Em` vs `E5`**
  - *Rozwiązanie:* Nieaktywne gałęzie map sekcji (`riff: gallop(...)`) wyliczają podgląd z własnej konfiguracji danej sekcji (`.chord("power")` → `E5`), a podświetlanie na żywo rozróżnia identyczne napisy między sekcjami.
- [x] **#6 — Widgety `ncurses` i podpowiedzi wartości wewnątrz map sekcji `{ ... }`**
  - *Rozwiązanie:* Skanowanie widgetów i autouzupełnianie wartości działają również wewnątrz map sekcji (`.pickup({ intro: "mid", _: "bridge" })`, `.amp({ ... })`, `.cab({ ... })`, `.i({ ... })`, `.chord({ ... })`, `.strum({ ... })`, itp.).
- [x] **#8 i #10 — Podgląd akordów przy `.chord(...)` oraz nazewnictwo `oct` (`D8` vs `D6 D8`)**
  - *Rozwiązanie:* Akord `.chord("oct")` jest oznaczany jako **`D+8`**, a przy `.chord(...)` wyświetlane są składowe nuty / interwały aktywnego akordu.
- [x] **`.strum({ intro: "campfire", _: "punk" })` i `chord({ ... }).strum({ ... })`**
  - *Rozwiązanie:* Mapę sekcji stylów bicia można stosować bezpośrednio na torze poprzez `.strum({ ... })` oraz `.pattern({ ... })` (zamiast starszego `chords(..., ...)`).
- [x] **Aktualizacja dokumentacji (`HelpModal`) i presetów samouczka**
  - *Rozwiązanie:* Ujednolicono pomoc w 7 językach oraz zmigrowano wszystkie 53 presety i przykłady samouczka do finalnej składni DSL.


---

## 3. Przegląd po scaleniu (nasza wersja)

Poprawki wprowadzone przy scalaniu zmian z AI Studio (nie działały w paczce wejściowej):

- `audio.ts` importował nieistniejące `CHORDS` -> build się wywalał (teraz `CHORD_SYMBOL_INTERVALS`).
- `replace()` na torze nie działało w kodzie użytkownika (literał tekstowy jest opakowany w `Pat`, a był brany za mapę).
- `strum()` z nieznanym stylem po cichu grał śmieci -> teraz czytelny błąd z listą stylów.
- Style bicia mają jedną nazwę kanoniczną (`island`, `folk`, ...); aliasów (`campfire`, `ballad`, `pop`) nie ma.
- Testy: `strum("<...>")` sprawdza prawdziwe zdarzenia (nie statyczny podgląd), `wave` nie jest przesłaniane, `kind === 'drum'`.
- Nagłówki pomocy `.s("guitar")` -> `.i("guitar")`.
- Numeracja samouczków wg kolejności w indeksie; samouczek ogniskowy jest lekcją 14.

Do dalszej dyskusji: `.accent()` nadal nie istnieje; podgląd `deg` bez `.scale()` pokazuje typ, ale nie ostrzega w edytorze.
