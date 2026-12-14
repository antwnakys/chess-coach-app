// Board analysis primitives: exchanges, loose pieces, forks, pins, discovered attacks.
//
// chess.js knows the rules; these helpers answer questions it does not, such as "who wins a
// series of captures on this square?". They work on placements (arrays of 64 piece letters).

import { Chess } from '../../vendor/chess.js';
import { at, colorOf, fileOf, other, rankOf, squareIndex } from '../squares.js';
import { turnOf } from '../game.js';

export const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
export const SLIDERS = 'brq';
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];

export const kindAt = (squares, square) => squares[square]?.toLowerCase() ?? null;
export const valueAt = (squares, square) => VALUES[kindAt(squares, square)] ?? 0;
export const findPieces = (squares, kinds, color) =>
  squares.flatMap((p, i) => (p && colorOf(p) === color && kinds.includes(p.toLowerCase()) ? [i] : []));

/** Squares the piece on `square` attacks, including those holding its own side's pieces. */
export function attacks(squares, square) {
  const kind = kindAt(squares, square);
  if (!kind) return [];
  const file = fileOf(square), rank = rankOf(square);
  const found = [];
  const add = (df, dr) => {
    const f = file + df, r = rank + dr;
    if (f < 0 || f > 7 || r < 0 || r > 7) return false;
    found.push(at(f, r));
    return squares[at(f, r)] === null;
  };
  if (kind === 'p') {
    const forward = colorOf(squares[square]) === 'w' ? 1 : -1;
    add(-1, forward);
    add(1, forward);
  } else if (kind === 'n') {
    for (const [df, dr] of KNIGHT) add(df, dr);
  } else {
    const directions = [...(kind === 'b' ? [] : STRAIGHT), ...(kind === 'r' ? [] : DIAGONAL)];
    for (const [df, dr] of directions) for (let n = 1; add(df * n, dr * n) && kind !== 'k'; n++);
  }
  return found;
}

export const attackers = (squares, color, target) =>
  squares.flatMap((p, i) => (p && colorOf(p) === color && attacks(squares, i).includes(target) ? [i] : []));

/** Squares strictly between two squares on one line; empty if they share no line. */
export function between(a, b) {
  const df = fileOf(b) - fileOf(a), dr = rankOf(b) - rankOf(a);
  if (df && dr && Math.abs(df) !== Math.abs(dr)) return [];
  const length = Math.max(Math.abs(df), Math.abs(dr));
  return Array.from({ length: Math.max(0, length - 1) }, (_, i) =>
    at(fileOf(a) + Math.sign(df) * (i + 1), rankOf(a) + Math.sign(dr) * (i + 1)),
  );
}

/** True if the piece may go to `target` without exposing its king to a line attack. */
function freeToGo(squares, square, target) {
  const color = colorOf(squares[square]);
  const king = squares.indexOf(color === 'w' ? 'K' : 'k');
  if (king < 0 || king === square) return true;
  for (const slider of findPieces(squares, SLIDERS, other(color))) {
    const line = between(slider, king);
    if (!line.includes(square) || line.some((s) => s !== square && squares[s])) continue;
    const straight = fileOf(slider) === fileOf(king) || rankOf(slider) === rankOf(king);
    const fits = kindAt(squares, slider) === 'q' || (kindAt(squares, slider) === 'r') === straight;
    if (fits && target !== slider && !line.includes(target)) return false;
  }
  return true;
}

/** Cheapest piece of `side` that can capture on `target`, or undefined. */
function cheapestAttacker(squares, side, target) {
  return attackers(squares, side, target)
    .filter((s) => freeToGo(squares, s, target))
    .sort((a, b) => valueAt(squares, a) - valueAt(squares, b))[0];
}

/** Material `side` wins by starting captures on `target` (0 if it should not). */
export function exchange(squares, target, side) {
  if (!squares[target]) return 0;
  const from = cheapestAttacker(squares, side, target);
  if (from === undefined) return 0;
  const after = squares.slice();
  after[target] = after[from];
  after[from] = null;
  if (kindAt(squares, from) === 'k' && attackers(after, other(side), target).length) return 0;
  return Math.max(0, valueAt(squares, target) - exchange(after, target, other(side)));
}

/** Net material result of a capture after the best recaptures. Can be negative. */
export function captureGain(squares, from, to) {
  const after = squares.slice();
  after[to] = after[from];
  after[from] = null;
  return valueAt(squares, to) - exchange(after, to, other(colorOf(squares[from])));
}

/** Material balance in pawns from `color`'s side. */
export const material = (squares, color) =>
  squares.reduce((sum, p) => (p && p.toLowerCase() !== 'k' ? sum + VALUES[p.toLowerCase()] * (colorOf(p) === color ? 1 : -1) : sum), 0);

/** Pieces of `color` the opponent could win if it were their move: Map of square -> details. */
export function loosePieces(squares, color) {
  const found = new Map();
  squares.forEach((piece, square) => {
    if (!piece || colorOf(piece) !== color || piece.toLowerCase() === 'k') return;
    const gain = exchange(squares, square, other(color));
    if (gain > 0) {
      const attacker = cheapestAttacker(squares, other(color), square);
      found.set(square, { gain, attacker, defended: attackers(squares, color, square).length > 0 });
    }
  });
  return found;
}

/** Enemy pieces the piece on `attacker` really threatens: king, bigger pieces, loose pieces. */
export function seriousTargets(squares, attacker) {
  const color = colorOf(squares[attacker]);
  if (!color) return [];
  return attacks(squares, attacker)
    .filter((square) => {
      if (colorOf(squares[square]) !== other(color)) return false;
      if (kindAt(squares, square) === 'k') return true;
      if (!freeToGo(squares, attacker, square)) return false;
      return valueAt(squares, square) > valueAt(squares, attacker) || captureGain(squares, attacker, square) > 0;
    })
    .sort((a, b) => valueAt(squares, b) - valueAt(squares, a));
}

/** Targets of a working fork: at least two, and the forking piece cannot simply be taken. */
export function forkTargets(squares, attacker) {
  const targets = seriousTargets(squares, attacker);
  if (targets.length < 2 || targets.every((s) => kindAt(squares, s) === 'p')) return [];
  return exchange(squares, attacker, other(colorOf(squares[attacker]))) > 0 ? [] : targets;
}

/**
 * Pins and skewers made by `color`'s bishops, rooks and queens:
 * { attacker, front, back, kind: 'pin' | 'skewer', absolute }, where `back` stands behind `front`.
 */
export function lineTactics(squares, color) {
  const found = [];
  for (const attacker of findPieces(squares, SLIDERS, color)) {
    if (exchange(squares, attacker, other(color)) > 0) continue;
    const own = valueAt(squares, attacker);
    const direct = attacks(squares, attacker);
    for (const front of direct) {
      if (colorOf(squares[front]) !== other(color) || kindAt(squares, front) === 'p') continue;
      const opened = squares.slice();
      opened[front] = null;
      for (const back of attacks(opened, attacker)) {
        if (direct.includes(back) || colorOf(squares[back]) !== other(color)) continue;
        const frontValue = valueAt(squares, front), backValue = valueAt(squares, back);
        if (backValue > frontValue && backValue > own) {
          found.push({ attacker, front, back, kind: 'pin', absolute: kindAt(squares, back) === 'k' });
        } else if (frontValue > backValue && backValue >= 3 && frontValue > own && exchange(opened, back, color) > 0) {
          found.push({ attacker, front, back, kind: 'skewer', absolute: kindAt(squares, front) === 'k' });
        }
      }
    }
  }
  return found;
}

/** [slider, target] pairs opened because the piece that moved left a line. */
export function discoveredAttacks(before, after, from, to) {
  const mover = colorOf(before[from]);
  const found = [];
  for (const slider of findPieces(after, SLIDERS, mover)) {
    if (slider === to || before[slider] !== after[slider]) continue;
    const old = attacks(before, slider);
    for (const target of seriousTargets(after, slider)) {
      if (!old.includes(target) && between(slider, target).includes(from)) found.push([slider, target]);
    }
  }
  return found;
}

/** SAN of a mating move `color` would have if it were their turn, or null. */
export function mateInOne(fen, color) {
  let position = fen;
  if (turnOf(fen) !== color) {
    if (new Chess(fen).isCheck()) return null; // the other side has to deal with a check first
    const parts = fen.split(' ');
    parts[1] = color;
    parts[3] = '-';
    position = parts.join(' ');
  }
  return new Chess(position).moves().find((san) => san.endsWith('#')) ?? null;
}

export function isPassed(squares, square, color) {
  const ahead = (r) => (color === 'w' ? r > rankOf(square) : r < rankOf(square));
  return !findPieces(squares, 'p', other(color)).some((p) => Math.abs(fileOf(p) - fileOf(square)) <= 1 && ahead(rankOf(p)));
}

/** 'open', 'half-open' (no pawn of `color`) or 'closed'. */
export function fileState(squares, file, color) {
  const pawns = (c) => findPieces(squares, 'p', c).some((p) => fileOf(p) === file);
  return pawns(color) ? 'closed' : pawns(other(color)) ? 'half-open' : 'open';
}

export const isEndgame = (squares) => squares.reduce((n, p) => n + (p && !'pk'.includes(p.toLowerCase()) ? VALUES[p.toLowerCase()] : 0), 0) <= 26;

/** Squares named in algebraic notation, as a convenience for constants. */
export const named = (...names) => names.map(squareIndex);
