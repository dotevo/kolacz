// Ruch reki przy strummingu (kulka w widoku gitary).
// Czysta funkcja (bez DOM) - model fizyczny, testowany jednostkowo.
//
// Jak graja gitarzysci i co z tego wynika:
//  * Reka wymachuje JAK METRONOM, w stalej siatce (np. osemki): na kazdy slot siatki jeden ruch,
//    na przemian w dol (D) i w gore (U). Slot bez dzwieku ("~") to ruch w powietrzu - reka
//    i tak przechodzi nad strunami, tylko nic nie gra.
//  * SPREAD = jak szybko reka przechodzi po strunach (czas przejscia przez 6 strun, `passSec`).
//    Predkosc przejscia jest stala: v = 1 / passSec (rozpietosc strun na sekunde).
//  * TEMPO = czas miedzy slotami (g). Po przejsciu przez struny reka leci dalej, hamuje,
//    zawraca i wraca do strun tak, by w nastepnym slocie znow uderzyc ze predkoscia v.
//    Na ten wymach zostaje g - passSec, wiec szerokosc wymachu (poza strunami):
//        e_max = (g - passSec) / (4 * passSec)   [w rozpietosciach strun]
//    Wolne tempo / szybka reka = szeroki wymach (kulka wylatuje poza gitare i znika),
//    szybkie tempo = reka przy strunach.
//  * Uderzenie trafia w pierwsza strune DOKLADNIE w chwili slotu (synchronizacja z dzwiekiem).

export type StrumDirLite = 'D' | 'U';

export interface StrumStroke {
  /** czas uderzenia w sekundach od poczatku biezacego taktu (moze byc ujemny / > taktu) */
  t: number;
  dir: StrumDirLite;
}

export interface StrumGrid {
  /** liczba slotow siatki na takt */
  slots: number;
  /** dlugosc slotu w sekundach */
  gSec: number;
  /** 0: parzyste sloty = D, 1: parzyste sloty = U */
  parity: 0 | 1;
}

export interface StrumBallState {
  /** pozycja pionowa: 0 = pierwsza struna (gora), 1 = ostatnia (dol); poza zakresem = poza gitara */
  pos: number;
  /** kierunek ruchu w tym slocie */
  dir: StrumDirLite;
  /** true = w tym slocie cos gra, false = ruch w powietrzu */
  sounding: boolean;
  /** 0..1 - widocznosc (reka znika, gdy od dawna nic nie gra) */
  alpha: number;
}

const SLOT_CANDIDATES = [4, 6, 8, 12, 16, 24, 32, 48];
const ALIGN_TOL = 0.03; // tolerancja dopasowania do siatki (w slotach)

/** Dobiera siatke slotow i faze D/U tak, by wszystkie uderzenia pasowaly do naprzemiennego ruchu. */
export function inferStrumGrid(strokes: StrumStroke[], barSec: number): StrumGrid | null {
  if (strokes.length === 0 || barSec <= 0) return null;
  let best: { score: number; slots: number; parity: 0 | 1 } | null = null;
  for (const slots of SLOT_CANDIDATES) {
    let aligned = true;
    const match = [0, 0];
    for (const s of strokes) {
      const x = (s.t / barSec) * slots;
      const j = Math.round(x);
      if (Math.abs(x - j) > ALIGN_TOL) {
        aligned = false;
        break;
      }
      const isEven = ((j % 2) + 2) % 2 === 0;
      // parity 0: parzyste = D
      if ((s.dir === 'D') === isEven) match[0]++;
      else match[1]++;
    }
    if (!aligned) continue;
    const parity: 0 | 1 = match[0] >= match[1] ? 0 : 1;
    const score = Math.max(match[0], match[1]);
    // preferuj siatke, w ktorej wszystkie uderzenia sa zgodne z naprzemiennoscia (najrzadsza taka)
    if (score === strokes.length) return { slots, gSec: barSec / slots, parity };
    if (!best || score > best.score) best = { score, slots, parity };
  }
  if (!best) return null;
  return { slots: best.slots, gSec: barSec / best.slots, parity: best.parity };
}

/** Pozycja reki w slocie: tau = czas od poczatku slotu, dir = kierunek ruchu w tym slocie. */
export function handPosition(tau: number, g: number, passSec: number, dir: StrumDirLite): number {
  const p = Math.min(Math.max(passSec, 1e-3), g * 0.85);
  const v = 1 / p;
  let y: number; // 0..1 przejscie, potem odleglosc poza koncem
  if (tau <= p) {
    y = tau / p; // przejscie przez struny ze stala predkoscia
  } else {
    const span = g - p; // czas wymachu poza strunami (tam i z powrotem)
    const t2 = Math.min(tau - p, span);
    const e = v * t2 - (v / span) * t2 * t2; // e(t) = v t - (v/span) t^2 (parabola, e(span)=0)
    y = 1 + Math.max(0, e);
  }
  // y: 0..1 przejscie (od pierwszej do ostatniej struny), >1 = poza ostatnia struna kierunku ruchu
  return dir === 'D' ? y : 1 - y;
}

/** Maksymalny wymach poza struny (w rozpietosciach strun) - do testow i opisu. */
export function handSwingWidth(g: number, passSec: number): number {
  const p = Math.min(Math.max(passSec, 1e-3), g * 0.85);
  return (g - p) / (4 * p);
}

export function computeStrumBall(
  strokes: StrumStroke[],
  now: number,
  passSec: number,
  barSec: number,
  grid?: StrumGrid | null
): StrumBallState | null {
  const gr = grid ?? inferStrumGrid(strokes, barSec);
  if (!gr) return null;
  const g = gr.gSec;
  const j = Math.floor(now / g + 1e-9);
  const tau = now - j * g;
  const isEven = ((j % 2) + 2) % 2 === 0;
  const dir: StrumDirLite = (gr.parity === 0) === isEven ? 'D' : 'U';
  const slotT = j * g;
  let sounding = false;
  let nearest = Infinity;
  for (const s of strokes) {
    if (Math.abs(s.t - slotT) < g * 0.2) sounding = true;
    nearest = Math.min(nearest, Math.abs(s.t - now));
  }
  // reka przestaje wymachiwac, gdy od ponad taktu nic nie gra
  const alpha = nearest <= barSec ? 1 : Math.max(0, 1 - (nearest - barSec) / barSec);
  if (alpha <= 0) return null;
  return { pos: handPosition(tau, g, passSec, dir), dir, sounding, alpha };
}

export interface StrumBarEvents {
  active: boolean;
  events: { t0: number; tok: string; isRest?: boolean }[];
}

/**
 * Zbiera uderzenia z poprzedniego, biezacego i nastepnego taktu (czas w sekundach od poczatku
 * biezacego taktu). Uzywane przez edytor i testy - ta sama sciezka, co dla grania.
 */
export function collectStrumStrokes(
  barAt: (offset: number) => StrumBarEvents | null,
  secPerBar: number,
  dirOf: (tok: string) => StrumDirLite | null
): StrumStroke[] {
  const out: StrumStroke[] = [];
  for (let off = -1; off <= 1; off++) {
    const bar = barAt(off);
    if (!bar || !bar.active) continue;
    let lastT = -1;
    for (const e of bar.events) {
      if (e.isRest || Math.abs(e.t0 - lastT) < 1e-6) continue;
      const d = dirOf(e.tok);
      if (!d) continue;
      lastT = e.t0;
      out.push({ t: (off + e.t0) * secPerBar, dir: d });
    }
  }
  return out;
}

/**
 * Pozycja pionowa kulki na ekranie. Gryf jest rysowany z basem na dole i wysokimi strunami na gorze,
 * a uderzenie D gra od basu do wysokich strun (tak samo jak strzalka D przy gryfie) - czyli na ekranie
 * D jedzie W GORE, U W DOL. pos: 0 = pierwsza struna uderzenia D (bas), 1 = ostatnia (wysokie).
 */
export function strumBallScreenY(pos: number, top: number, bot: number): number {
  return bot - pos * (bot - top);
}
