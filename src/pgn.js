// Reads the PGN of a finished game.

import { Chess } from '../vendor/chess.js';

const RESULTS = ['1-0', '0-1', '1/2-1/2'];

/** Returns { start: FEN, moves: chess.js moves, white, black, result } or throws an Error to show. */
export function readGame(text) {
  const chess = new Chess();
  try {
    chess.loadPgn(text.trim());
  } catch {
    throw new Error('This is not a PGN I can read. Copy the whole text, including the lines in [brackets].');
  }
  const moves = chess.history({ verbose: true });
  if (!moves.length) throw new Error('There are no moves in this PGN.');
  const headers = chess.getHeaders();
  const result = RESULTS.find((r) => headers.Result === r) ?? RESULTS.find((r) => text.trim().endsWith(r));
  if (!result && !chess.isGameOver()) throw new Error('This game is not finished yet. Come back when it is over, and we will go through it.');
  const name = (value, fallback) => (value && value !== '?' ? value : fallback);
  return { start: moves[0].before, moves, white: name(headers.White, 'White'), black: name(headers.Black, 'Black'), result: result ?? '' };
}
