// Squares are numbered 0..63 in FEN order: 0 is a8, 7 is h8, 63 is h1.
// A "placement" is an array of 64 piece letters (as in FEN) or null.

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
export const FILES = 'abcdefgh';

export const fileOf = (square) => square & 7;
/** Rank from 0 (first rank) to 7 (eighth rank). */
export const rankOf = (square) => 7 - (square >> 3);
export const squareName = (square) => FILES[fileOf(square)] + (rankOf(square) + 1);
export const squareIndex = (name) => (8 - Number(name[1])) * 8 + FILES.indexOf(name[0]);
export const at = (file, rank) => (7 - rank) * 8 + file;
export const distance = (a, b) => Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));

/** Square shown at screen row and column, where 0, 0 is the top-left. */
export const squareAt = (row, col, whiteBottom) => (whiteBottom ? row * 8 + col : 63 - (row * 8 + col));

export const colorOf = (piece) => (piece === null ? null : piece === piece.toUpperCase() ? 'w' : 'b');
export const other = (color) => (color === 'w' ? 'b' : 'w');

export function parsePlacement(fen) {
  const squares = [];
  for (const char of fen.split(' ')[0]) {
    if (char === '/') continue;
    if (char >= '1' && char <= '8') for (let i = 0; i < Number(char); i++) squares.push(null);
    else squares.push(char);
  }
  return squares;
}

export function placementFen(squares) {
  const rows = [];
  for (let row = 0; row < 8; row++) {
    let text = '';
    let gap = 0;
    for (let col = 0; col < 8; col++) {
      const piece = squares[row * 8 + col];
      if (!piece) {
        gap++;
        continue;
      }
      if (gap) text += gap;
      gap = 0;
      text += piece;
    }
    rows.push(text + (gap || ''));
  }
  return rows.join('/');
}
