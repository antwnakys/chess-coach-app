// Turns a series of piece placements into a game with moves, turns and castling rights.
//
// A picture does not say whose turn it is. We get that by explaining every new placement as legal
// moves from the previous one, and only fall back to a guess when that fails.

import { Chess } from '../vendor/chess.js';
import { START, at, colorOf, other, parsePlacement, placementFen, squareIndex, squareName } from './squares.js';

export const Change = Object.freeze({
  SAME: 'same', // nothing new
  NEW_GAME: 'new game', // starting position
  MOVES: 'moves', // one or more legal moves were played
  REWIND: 'rewind', // back to an earlier position of this game
  RESYNC: 'resync', // unrelated position, side to move guessed
  WAITING: 'waiting', // unclear, or does not follow from the game; the last position stays in use
  INVALID: 'invalid', // cannot be a chess position
});

const START_FEN = `${START} w KQkq - 0 1`;
const boardOf = (fen) => fen.split(' ')[0];
export const turnOf = (fen) => fen.split(' ')[1];

function differences(a, b) {
  const squares = [];
  for (let i = 0; i < 64; i++) if (a[i] !== b[i]) squares.push(i);
  return squares;
}

/** Finds exactly `plies` legal moves from `fen` to the target placement, as chess.js moves. */
export function findMoves(fen, target, plies) {
  const diff = differences(parsePlacement(fen), target);
  if (!diff.length || diff.length > 4 * plies) return null;
  const chess = new Chess(fen);
  if (plies === 1) {
    const goal = placementFen(target);
    for (const square of diff) {
      if (target[square]) continue; // the square a piece left must be empty
      for (const move of chess.moves({ square: squareName(square), verbose: true })) {
        if (boardOf(move.after) === goal) return [move];
      }
    }
    return null;
  }
  for (const move of chess.moves({ verbose: true })) {
    // Every explained change starts or ends on a square that looks different.
    if (!diff.includes(squareIndex(move.from)) && !diff.includes(squareIndex(move.to))) continue;
    const rest = findMoves(move.after, target, plies - 1);
    if (rest) return [move, ...rest];
  }
  return null;
}

/** Assumes castling is still allowed where king and rook are on their home squares. */
function inferCastling(squares) {
  const has = (file, rank, piece) => squares[at(file, rank)] === piece;
  let rights = '';
  if (has(4, 0, 'K')) rights += (has(7, 0, 'R') ? 'K' : '') + (has(0, 0, 'R') ? 'Q' : '');
  if (has(4, 7, 'k')) rights += (has(7, 7, 'r') ? 'k' : '') + (has(0, 7, 'r') ? 'q' : '');
  return rights || '-';
}

/** Builds a legal position for exactly this side to move, or returns null. */
function positionFor(squares, turn) {
  for (const color of ['w', 'b']) {
    const pieces = squares.filter((p) => colorOf(p) === color);
    if (pieces.length > 16 || pieces.filter((p) => p.toLowerCase() === 'p').length > 8) return null;
  }
  const fen = `${placementFen(squares)} ${turn} ${inferCastling(squares)} - 0 1`;
  try {
    const chess = new Chess(fen);
    const king = squareName(squares.indexOf(turn === 'w' ? 'k' : 'K'));
    return chess.isAttacked(king, turn) ? null : fen; // the side that just moved may not be in check
  } catch {
    return null;
  }
}

export class GameTracker {
  constructor(me = 'w', patience = 1500) {
    this.me = me;
    this.patience = patience; // milliseconds an unexplained position must persist
    this.reset();
  }

  reset() {
    this.start = null; // FEN the game was joined at
    this.moves = []; // chess.js moves since then
    this.turnGuessed = false;
    this.odd = null;
    this.oddSince = 0;
    this.beforeResync = null;
  }

  get fen() {
    return this.moves.at(-1)?.after ?? this.start;
  }

  /** User correction of the side to move. False if that would be illegal. */
  setTurn(turn) {
    if (!this.fen || turnOf(this.fen) === turn) return false;
    const fen = positionFor(parsePlacement(this.fen), turn);
    if (!fen) return false;
    this.start = fen;
    this.moves = [];
    this.turnGuessed = false;
    return true;
  }

  explain(target, certain) {
    const resume = this.beforeResync;
    if (resume && !differences(parsePlacement(resume.moves.at(-1)?.after ?? resume.start), target).length) {
      Object.assign(this, { start: resume.start, moves: resume.moves, beforeResync: null, turnGuessed: false });
      return { change: Change.REWIND, moves: [] };
    }
    const stories = [{ start: this.start, moves: this.moves }];
    if (this.turnGuessed) {
      const flipped = positionFor(parsePlacement(this.fen), other(turnOf(this.fen)));
      if (flipped) stories.push({ start: flipped, moves: [] });
    }
    if (resume) stories.push(resume);

    const extend = (plies) => {
      for (const story of stories) {
        const found = findMoves(story.moves.at(-1)?.after ?? story.start, target, plies);
        if (!found) continue;
        Object.assign(this, { start: story.start, moves: [...story.moves, ...found], beforeResync: null });
        if (plies === 1) this.turnGuessed = false;
        return { change: Change.MOVES, moves: found };
      }
      return null;
    };

    const next = extend(1);
    if (next) return next;
    // A takeback, or stepping back through the game.
    const goal = placementFen(target);
    for (let length = this.moves.length - 1; length >= 0; length--) {
      if (boardOf(length ? this.moves[length - 1].after : this.start) === goal) {
        this.moves = this.moves.slice(0, length);
        return { change: Change.REWIND, moves: [] };
      }
    }
    return certain ? (extend(2) ?? extend(3)) : null;
  }

  /**
   * Takes a placement (array of 64) and returns { change, moves }. With `certain` false, some squares
   * could not be read well: then only a position that clearly belongs to the game is accepted.
   */
  update(target, now, certain = true) {
    const result = (change) => ({ change, moves: [] });
    if (this.fen && !differences(parsePlacement(this.fen), target).length) {
      this.odd = null;
      return result(Change.SAME);
    }
    const name = placementFen(target);
    if (name === START) {
      this.reset();
      this.start = START_FEN;
      return result(Change.NEW_GAME);
    }
    if (this.fen) {
      const explained = this.explain(target, certain);
      if (explained) {
        this.odd = null;
        return explained;
      }
    }
    if (!certain) {
      this.odd = null;
      return result(Change.WAITING);
    }
    const fresh = positionFor(target, this.me) ?? positionFor(target, other(this.me));
    if (!fresh) {
      this.odd = null;
      return result(Change.INVALID);
    }
    if (this.fen) {
      // Often a piece being dragged or an unfinished animation: do not drop the game yet.
      if (this.odd !== name) {
        this.odd = name;
        this.oddSince = now;
      }
      if (now - this.oddSince < this.patience) return result(Change.WAITING);
      if (!this.turnGuessed) this.beforeResync = { start: this.start, moves: this.moves };
    }
    Object.assign(this, { odd: null, start: fresh, moves: [], turnGuessed: true });
    return result(Change.RESYNC);
  }
}
