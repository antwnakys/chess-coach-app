// Evaluations from White's side: { cp } in hundredths of a pawn, or { mate: n } where a positive
// n means White mates in n moves. A finished game is { mate: 0, winner: 'w' | 'b' }.

export const DRAW = { cp: 0 };

const isMate = (score) => score.mate !== undefined;

/** Moves until mate from `color`'s side: positive when it mates, negative when it gets mated. */
export function mateFor(score, color) {
  if (!isMate(score) || score.mate === 0) return null;
  return color === 'w' ? score.mate : -score.mate;
}

/** Winning chances of `color` from 0 to 1 (logistic fit used by Lichess). */
export function winChance(score, color) {
  let white;
  if (isMate(score)) white = (score.mate === 0 ? score.winner === 'w' : score.mate > 0) ? 1 : 0;
  else white = 1 / (1 + Math.exp(-0.00368208 * score.cp));
  return color === 'w' ? white : 1 - white;
}

/** Conventional notation from White's side: +0.4, -1.3, M3, -M2. */
export function formatScore(score) {
  if (isMate(score)) {
    if (score.mate === 0) return score.winner === 'w' ? '1-0' : '0-1';
    return score.mate > 0 ? `M${score.mate}` : `-M${-score.mate}`;
  }
  const pawns = (score.cp / 100).toFixed(1);
  return pawns === '-0.0' || pawns === '0.0' ? '0.0' : score.cp > 0 ? `+${pawns}` : pawns;
}

export function describeScore(score, me) {
  if (isMate(score)) {
    if (score.mate === 0) return score.winner === me ? 'Checkmate, you won' : 'Checkmate, you lost';
    const moves = mateFor(score, me);
    return moves > 0 ? `You have mate in ${moves}` : `You are getting mated in ${-moves}`;
  }
  const pawns = (me === 'w' ? score.cp : -score.cp) / 100;
  const size = Math.abs(pawns);
  if (size < 0.3) return 'About equal';
  const degree = size < 0.9 ? 'slightly better' : size < 2.5 ? 'clearly better' : 'winning';
  return pawns > 0 ? `You are ${degree}` : `Your opponent is ${degree}`;
}
