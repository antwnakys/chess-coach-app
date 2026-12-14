// Explains why a move is good, in words.

import { Chess } from '../../vendor/chess.js';
import { turnOf } from '../game.js';
import { mateFor } from '../score.js';
import { FILES, colorOf, distance, fileOf, other, parsePlacement, rankOf, squareIndex, squareName } from '../squares.js';
import * as t from './tactics.js';

const CENTRE = t.named('d4', 'e4', 'd5', 'e5');
export const TACTICAL = 66; // reasons at or above this weight are concrete tactics

const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const pieceName = (kind) => NAMES[kind];
const nameAt = (squares, square) => NAMES[t.kindAt(squares, square)] ?? 'piece';
/** "knight on f6" */
export const spot = (squares, square) => `${nameAt(squares, square)} on ${squareName(square)}`;
export const join = (parts) => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
const relativeRank = (square, color) => (color === 'w' ? rankOf(square) : 7 - rankOf(square));

/** A chess.js move object for a UCI move. Throws if it is illegal. */
export function toMove(fen, uci) {
  return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}

/** Plays a line of UCI moves, stopping at the first one that does not fit. */
export function playLine(fen, pv, limit) {
  const chess = new Chess(fen);
  const moves = [];
  for (const uci of pv.slice(0, limit)) {
    try {
      moves.push(chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }));
    } catch {
      break;
    }
  }
  return moves;
}

/** Numbered moves such as "12.Nf3 Nc6 13.d4". */
export function lineText(fen, pv, limit = 6) {
  return playLine(fen, pv, limit)
    .map((move, index) => {
      const number = move.before.split(' ')[5];
      return (move.color === 'w' ? `${number}.` : index ? '' : `${number}...`) + move.san;
    })
    .join(' ');
}

export function points(amount) {
  if (amount >= 8) return "a queen's worth of material";
  if (amount >= 5) return "a rook's worth of material";
  if (amount >= 3) return 'a piece';
  return amount === 2 ? 'the exchange or two pawns' : 'a pawn';
}

/** Material change for the side to move along the line, measured at its last quiet point. */
export function settledGain(fen, pv, limit = 8) {
  const color = turnOf(fen);
  const start = t.material(parsePlacement(fen), color);
  const moves = playLine(fen, pv, limit + 1);
  let result = 0;
  for (let i = 0; i + 1 < moves.length; i++) {
    if (moves[i + 1].captured || /[+#]$/.test(moves[i].san)) continue;
    result = t.material(parsePlacement(moves[i].after), color) - start;
  }
  return result;
}

const isCastling = (move) => /[kq]/.test(move.flags);
const isEnPassant = (move) => move.flags.includes('e');
const gainOf = (c) => t.captureGain(c.before, c.from, c.to) + (c.move.promotion ? t.VALUES[c.move.promotion] - 1 : 0);

// ----- reasons -----------------------------------------------------------------------------
// Each function takes the context built in `explainMove` and returns a list of
// { weight, text, hint }. `text` starts with a verb; `hint` nudges without giving the move away.

const reason = (weight, text, hint) => ({ weight, text, hint });

function captures(c) {
  const { move, before, us, pv, previous } = c;
  if (!move.captured) return [];
  const target = NAMES[move.captured], mover = NAMES[move.piece], where = move.to;
  if (previous?.captured && previous.to === move.to) return [reason(75, `Recaptures the ${target} on ${where}.`, 'A piece was just taken.')];
  if (isEnPassant(move)) return [reason(55, 'Takes the pawn en passant, before the chance disappears.', 'Remember the en passant rule.')];
  const gain = gainOf(c);
  if (gain > 0) {
    let text = `Wins the ${target} on ${where}, which is not defended enough.`;
    if (!t.attackers(before, other(us), c.to).length) text = `Wins the undefended ${target} on ${where}.`;
    else if (t.VALUES[move.piece] < t.VALUES[move.captured]) text = `Wins material: the ${mover} takes a more valuable ${target} on ${where}.`;
    return [reason(80 + Math.min(gain, 9), text, 'Something is not defended well enough.')];
  }
  if (gain === 0) {
    const trade = mover === target ? `Trades ${target}s on ${where}` : `Trades the ${mover} for the ${target} on ${where}`;
    const ahead = t.material(before, us) >= 2 ? ', and trades favour the side that is ahead' : '';
    return [reason(50, `${trade}${ahead}.`, 'Consider an exchange.')];
  }
  const text =
    pv.length > 2 && settledGain(c.fen, pv) >= 0
      ? `Gives up material on ${where} on purpose: ${lineText(move.after, pv.slice(1), 4)} justifies it.`
      : `Sacrifices the ${mover} on ${where} for activity and attacking chances.`;
  return [reason(85, text, 'A sacrifice may be possible.')];
}

function tactics(c) {
  const { move, before, after, us, them, from, to, check } = c;
  const found = [];
  const mover = nameAt(after, to);

  const discovered = t.discoveredAttacks(before, after, from, to);
  const discoveredCheck = discovered.find(([, target]) => t.kindAt(after, target) === 'k');
  if (discoveredCheck) {
    const king = after.indexOf(them === 'w' ? 'K' : 'k');
    const double = t.attackers(after, us, king).length > 1;
    const kind = double ? 'double check, so the king must move' : 'discovered check';
    found.push(reason(88, `Moves out of the way of the ${spot(after, discoveredCheck[0])} for a ${kind}.`, 'Look for a discovered check.'));
  } else if (discovered.length) {
    const [slider, target] = discovered[0];
    found.push(
      reason(78, `Uncovers an attack by the ${spot(after, slider)} on the ${spot(after, target)}.`, 'One of your pieces is blocking another.'),
    );
  }

  const fork = t.forkTargets(after, to);
  if (fork.length) {
    const targets = join(fork.slice(0, 3).map((s) => spot(after, s)));
    found.push(reason(84, `Forks the ${targets}.`, 'Look for a move that attacks two things.'));
  }

  const known = t.lineTactics(before, us);
  const fresh = t.lineTactics(after, us).find((x) => !known.some((k) => k.front === x.front && k.back === x.back));
  if (fresh) {
    const front = spot(after, fresh.front), back = spot(after, fresh.back);
    if (fresh.kind === 'pin') {
      const effect = fresh.absolute ? 'it cannot legally leave the line' : `moving it would cost the ${back}`;
      found.push(reason(68, `Pins the ${front} to the ${back}: ${effect}.`, 'Look for a pin.'));
    } else {
      found.push(reason(82, `Skewers the ${front}: when it moves, the ${back} falls.`, 'Two enemy pieces share a line.'));
    }
  }

  if (!fork.length && !t.exchange(after, to, them)) {
    const already = t.seriousTargets(before, from);
    const target = t.seriousTargets(after, to).find((s) => !'kp'.includes(t.kindAt(after, s)) && !already.includes(s));
    if (target !== undefined) {
      const text =
        t.valueAt(after, target) > t.valueAt(after, to)
          ? `Gains time: the ${mover} attacks the ${spot(after, target)}, which has to respond.`
          : `Attacks the ${spot(after, target)}, which is not defended enough.`;
      found.push(reason(66, text, 'Can you attack something and improve a piece at once?'));
    }
  }

  if (check && !discoveredCheck) {
    found.push(reason(52, 'Gives check and forces a reply.', 'Look at forcing moves first: checks.'));
  } else if (!check && !c.inCheck) {
    const mate = t.mateInOne(move.after, us);
    if (mate && !t.mateInOne(c.fen, us)) found.push(reason(79, `Threatens checkmate with ${mate}.`, 'Can you create a mate threat?'));
  }
  return found;
}

function defence(c) {
  const { move, before, after, us, them, from, to } = c;
  const found = [];
  if (!c.inCheck) {
    const mate = t.mateInOne(c.fen, them);
    if (mate && !c.check && !t.mateInOne(move.after, them)) {
      found.push(reason(90, `Stops the threat of ${mate.replace('#', '')} checkmate.`, 'Your king is in danger. What is the threat?'));
    }
  }
  const loose = t.loosePieces(before, us), now = t.loosePieces(after, us);
  if (loose.has(from) && !now.has(to) && !move.captured) {
    found.push(reason(74, `Moves the ${NAMES[move.piece]} out of danger on ${move.from}.`, 'One of your pieces is attacked.'));
  }
  const saved = [...loose.keys()].filter((s) => s !== from && !now.has(s) && colorOf(after[s]) === us);
  if (saved.length && move.piece !== 'k') {
    const best = saved.sort((a, b) => t.valueAt(before, b) - t.valueAt(before, a))[0];
    found.push(reason(72, `Protects the ${spot(before, best)}, which was under attack.`, 'One of your pieces needs help.'));
  }
  return found;
}

function kingMoves(c) {
  const { move, before, from, to } = c;
  if (isCastling(move)) return [reason(64, 'Castles: the king gets safe and the rook joins the game.', 'How safe is your king?')];
  if (move.piece !== 'k') return [];
  if (c.inCheck) return [reason(40, 'Steps out of check.', 'You are in check.')];
  const toCentre = (s) => Math.min(...CENTRE.map((centre) => distance(s, centre)));
  if (t.isEndgame(before) && toCentre(to) < toCentre(from)) {
    return [reason(45, 'Activates the king. In the endgame it is a strong fighting piece.', 'Use your king.')];
  }
  return [reason(30, 'Moves the king to a safer or more useful square.', 'Is your king on its best square?')];
}

function minorPiece(c) {
  const { move, before, after, us, them, from, to } = c;
  if (!'nb'.includes(move.piece)) return [];
  const piece = NAMES[move.piece];
  const found = [];
  if (move.piece === 'n' && [4, 5].includes(relativeRank(to, us))) {
    const chased = t
      .findPieces(after, 'p', them)
      .some((p) => Math.abs(fileOf(p) - fileOf(to)) === 1 && relativeRank(p, us) > relativeRank(to, us));
    const supported = t.attackers(after, us, to).some((s) => t.kindAt(after, s) === 'p');
    if (supported && !chased) {
      return [reason(58, `Puts the knight on an outpost: no pawn can ever chase it from ${move.to}.`, 'Find a hole in their pawns.')];
    }
  }
  if (move.piece === 'b' && ['g2', 'b2', 'g7', 'b7'].includes(move.to)) {
    return [reason(48, `Fianchettoes the bishop on ${move.to}, aiming down the long diagonal.`, 'Which diagonal is open?')];
  }
  if (relativeRank(from, us) === 0 && !t.isEndgame(before)) {
    const central = 'cdef'.includes(move.to[0]) && '3456'.includes(move.to[1]);
    const hits = t.attacks(after, to).filter((s) => CENTRE.includes(s)).map(squareName).sort();
    let text = `Develops the ${piece} from the back rank.`;
    if (central && hits.length) text = `Develops the ${piece} to ${move.to}, where it controls ${join(hits)}.`;
    else if (central) text = `Develops the ${piece} toward the centre.`;
    else if (c.canCastle) text = `Develops the ${piece} from the back rank and gets closer to castling.`;
    found.push(reason(46, text, 'Which piece is not playing yet?'));
  }
  const old = t.attacks(before, from);
  const knight = t.attacks(after, to).find((s) => after[s] === (them === 'w' ? 'N' : 'n') && !old.includes(s));
  if (knight !== undefined) {
    const guarded = t.attacks(after, knight).find((s) => CENTRE.includes(s) && colorOf(after[s]) === them);
    const extra = guarded === undefined ? '' : `, a defender of ${squareName(guarded)}`;
    found.push(reason(47, `Puts pressure on the ${spot(after, knight)}${extra}.`, 'Which defender can you bother?'));
  }
  return found;
}

function heavyPiece(c) {
  const { move, before, after, us, from, to } = c;
  if (!t.SLIDERS.includes(move.piece)) return [];
  const file = fileOf(to);
  const found = [];
  if (move.piece === 'r') {
    if (relativeRank(to, us) === 6) {
      found.push(
        reason(56, 'Puts the rook on the seventh rank, where it attacks pawns and boxes in the king.', 'Can a rook get behind their pawns?'),
      );
    }
    const state = t.fileState(after, file, us);
    if (state !== 'closed' && file !== fileOf(from)) {
      const verb = state === 'open' ? 'Controls the open' : 'Puts pressure down the half-open';
      found.push(reason(50, `${verb} ${FILES[file]}-file with the rook.`, 'Where do your rooks belong?'));
    }
  }
  // Battery: two pieces that move the same way, lined up with a clear path.
  const old = t.attacks(before, from);
  for (const partner of t.attacks(after, to)) {
    const kind = t.kindAt(after, partner);
    if (colorOf(after[partner]) !== us || !t.SLIDERS.includes(kind)) continue;
    const kinds = move.piece + kind;
    const diagonal = fileOf(partner) !== file && rankOf(partner) !== rankOf(to);
    let where = null;
    if (fileOf(partner) === file && !kinds.includes('b') && t.fileState(after, file, us) !== 'closed') where = `${FILES[file]}-file`;
    else if (diagonal && !kinds.includes('r') && !old.includes(partner)) where = 'diagonal';
    if (!where) continue;
    found.push(reason(54, `Creates a battery on the ${where} with the ${spot(after, partner)}.`, 'Can two pieces work on the same line?'));
    break;
  }
  if (move.piece === 'r' && !found.length && ['d1', 'e1', 'd8', 'e8'].includes(move.to)) {
    found.push(reason(38, `Centralises the rook on ${move.to}, ready for the file to open.`, 'Where do your rooks belong?'));
  }
  return found;
}

function pawnMoves(c) {
  const { move, before, after, us, them, to } = c;
  if (move.piece !== 'p') return [];
  if (move.promotion) return [reason(95, `Promotes the pawn to a ${NAMES[move.promotion]}.`, 'Push!')];
  const found = [];
  const rank = relativeRank(to, us);
  if (rank >= 4 && !move.captured && t.isPassed(after, to, us)) {
    found.push(reason(57, `Pushes the passed pawn to ${move.to}. No enemy pawn can stop it.`, 'Passed pawns must be pushed.'));
  }
  if (!move.captured && !t.isEndgame(before)) {
    const opened = [...t.findPieces(after, 'b', us), ...t.findPieces(after, 'q', us)]
      .filter((s) => relativeRank(s, us) === 0 && t.attacks(after, s).length > t.attacks(before, s).length)
      .map((s) => nameAt(after, s));
    const lines = opened.length ? ` and opens a path for the ${join(opened)}` : '';
    if (CENTRE.includes(to)) found.push(reason(49, `Takes space in the centre with the pawn on ${move.to}${lines}.`, 'Who controls the centre?'));
    else if (rank === 3 && 'cf'.includes(move.to[0])) {
      found.push(reason(44, `Challenges the centre from the side with the pawn on ${move.to}${lines}.`, 'Can you hit their centre?'));
    } else if (opened.length) found.push(reason(42, `Opens a path for the ${join(opened)}.`, 'Which piece is locked in?'));
    const king = after.indexOf(us === 'w' ? 'K' : 'k');
    if ('ah'.includes(move.to[0]) && rank === 2 && Math.abs(fileOf(king) - fileOf(to)) <= 1) {
      found.push(reason(36, 'Gives the king an escape square against back-rank mates.', 'Does your king have air?'));
    }
  }
  const hit = t.attacks(after, to).find((s) => after[s] === (them === 'w' ? 'P' : 'p'));
  if (hit !== undefined) {
    found.push(reason(39, `Challenges the pawn on ${squareName(hit)} and tries to open lines.`, 'Is there a useful pawn break?'));
  }
  return found;
}

function activity(c) {
  const { move, before, after, from, to, fen, pv } = c;
  if (!'pk'.includes(move.piece)) {
    const was = t.attacks(before, from).length, now = t.attacks(after, to).length;
    if (now >= was + 3) {
      const text = `Makes the ${NAMES[move.piece]} more active: it now reaches ${now} squares instead of ${was}.`;
      return [reason(28, text, 'Which piece is your worst?')];
    }
  }
  const next = playLine(fen, pv, 3)[2];
  if (next) return [reason(20, `Quietly improves the position and prepares ${next.san} next.`, 'Improve your position slowly.')];
  return [reason(10, 'Keeps the position solid and under control.', 'Keep everything protected.')];
}

/**
 * Reasons for `move` (a chess.js move), most important first. Never empty.
 * Optional: pv (UCI moves, starting with this one), score, and the move played just before.
 */
export function explainMove(move, { pv = [], score = null, previous = null } = {}) {
  if (move.san.endsWith('#')) return [reason(100, 'Checkmate!', 'There is a mate on the board.')];
  const fen = move.before, us = move.color;
  const castling = fen.split(' ')[2];
  const context = {
    move, fen, pv, previous, us,
    them: other(us),
    from: squareIndex(move.from),
    to: squareIndex(move.to),
    before: parsePlacement(fen),
    after: parsePlacement(move.after),
    check: move.san.endsWith('+'),
    inCheck: new Chess(fen).isCheck(),
    canCastle: us === 'w' ? /[KQ]/.test(castling) : /[kq]/.test(castling),
  };
  const mate = score && mateFor(score, us);
  let reasons = [];
  if (mate > 0) reasons.push(reason(99, `Forces checkmate in ${mate}.`, `There is a forced mate in ${mate}. Start with checks.`));
  for (const rule of [captures, tactics, defence, kingMoves, minorPiece, heavyPiece, pawnMoves]) reasons.push(...rule(context));
  if (!move.captured && !mate) {
    const gain = settledGain(fen, pv);
    if (gain >= 2) reasons.push(reason(77, `Wins ${points(gain)} by force in the main line.`, 'There is a combination here.'));
  }
  if (!reasons.length) reasons = activity(context);
  return reasons.sort((a, b) => b.weight - a.weight);
}

/** The strongest reasons as one short paragraph. */
export function summarise(reasons, limit = 2) {
  const strong = reasons.slice(1).filter((r) => r.weight >= 36); // weaker ones only fill space
  return [reasons[0], ...strong].slice(0, limit).map((r) => r.text).join(' ');
}

/** The reason as the end of a sentence: "it wins the knight on f6." */
export const asClause = ({ text }) => (text === 'Checkmate!' ? 'it is checkmate.' : `it ${text[0].toLowerCase()}${text.slice(1)}`);
