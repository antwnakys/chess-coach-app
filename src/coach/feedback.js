// Warnings about the opponent's threats, and feedback on moves already played.

import { Chess } from '../../vendor/chess.js';
import { finished, scoreOf } from '../engine.js';
import { turnOf } from '../game.js';
import { mateFor, winChance } from '../score.js';
import { FILES, fileOf, other, parsePlacement, rankOf, squareIndex } from '../squares.js';
import { TACTICAL, asClause, explainMove, join, lineText, pieceName, points, settledGain, spot, toMove } from './explain.js';
import * as t from './tactics.js';

// Loss of winning chances (0..1) that earns each label
const GRADES = [[0.15, 'Blunder'], [0.1, 'Mistake'], [0.05, 'Inaccuracy']];

/** What the side to move must watch out for. `last` is the chess.js move that led here, if known. */
export function findThreats(fen, last = null) {
  if (finished(fen)) return [];
  const us = turnOf(fen), them = other(us);
  const now = parsePlacement(fen);
  const before = last && parsePlacement(last.before);
  const threats = [];
  const covered = new Set();
  const warn = (weight, text) => threats.push({ weight, text });
  const landed = last && squareIndex(last.to);

  if (new Chess(fen).isCheck()) {
    const checkers = t.attackers(now, them, now.indexOf(us === 'w' ? 'K' : 'k'));
    if (checkers.length > 1) warn(100, 'Double check! Only a king move helps.');
    else if (last && checkers[0] !== landed) warn(100, `Discovered check from the ${spot(now, checkers[0])}.`);
    else warn(100, `You are in check from the ${spot(now, checkers[0])}.`);
  } else {
    const mate = t.mateInOne(fen, them);
    if (mate) {
      const target = mate.match(/([a-h][1-8])(?:=[QRBN])?#$/);
      if (target) covered.add(squareIndex(target[1]));
      warn(95, `Mate threat: ${mate} would be checkmate. Deal with it now.`);
    }
  }

  if (last) {
    const fork = t.forkTargets(now, landed);
    if (fork.length) {
      fork.forEach((s) => covered.add(s));
      const targets = join(fork.slice(0, 3).map((s) => `your ${spot(now, s)}`));
      warn(90, `Fork: the ${spot(now, landed)} attacks ${targets} at the same time.`);
    }
    for (const [slider, target] of t.discoveredAttacks(before, now, squareIndex(last.from), landed)) {
      if (t.kindAt(now, target) === 'k' || covered.has(target)) continue;
      covered.add(target);
      warn(85, `Discovered attack: the last move opened the ${spot(now, slider)} against your ${spot(now, target)}.`);
    }
  }

  const known = before ? t.lineTactics(before, them) : [];
  for (const { attacker, front, back, kind } of t.lineTactics(now, them)) {
    if (known.some((k) => k.front === front && k.back === back)) continue;
    const behind = pieceName(t.kindAt(now, back));
    if (kind === 'pin') {
      warn(60, `Pin: the ${spot(now, attacker)} pins your ${spot(now, front)} to your ${behind}.`);
    } else {
      covered.add(front).add(back);
      warn(80, `Skewer: the ${spot(now, attacker)} hits your ${spot(now, front)}, with your ${behind} behind it.`);
    }
  }

  const wasLoose = before ? t.loosePieces(before, us) : new Map();
  for (const [square, { gain, attacker, defended }] of t.loosePieces(now, us)) {
    const old = wasLoose.has(square);
    if (covered.has(square) || (gain < 2 && old)) continue;
    let detail = `is attacked more often than it is defended (${spot(now, attacker)} can take)`;
    if (!defended) detail = `is undefended and attacked by the ${spot(now, attacker)}`;
    else if (t.valueAt(now, square) > t.valueAt(now, attacker)) detail = `is attacked by the less valuable ${spot(now, attacker)}`;
    warn(50 + 3 * gain, `Your ${spot(now, square)}${old ? ' still' : ''} ${detail}.`);
  }
  return threats.sort((a, b) => b.weight - a.weight);
}

function positionalFlaw(move) {
  const us = move.color;
  const before = parsePlacement(move.before), after = parsePlacement(move.after);
  const from = squareIndex(move.from), to = squareIndex(move.to);
  const back = us === 'w' ? 0 : 7;
  const rights = move.before.split(' ')[2];
  const endgame = t.isEndgame(before);
  if (move.piece === 'k' && !/[kq]/.test(move.flags) && (us === 'w' ? /[KQ]/ : /[kq]/).test(rights)) {
    return 'It gives up the right to castle, so the king stays exposed.';
  }
  if (move.piece === 'p') {
    const king = before.indexOf(us === 'w' ? 'K' : 'k');
    const tucked = rankOf(king) === back && ![3, 4].includes(fileOf(king));
    if (!endgame && tucked && Math.abs(fileOf(king) - fileOf(to)) <= 1) return 'It weakens the pawn shield in front of the king.';
    if (move.captured && t.findPieces(after, 'p', us).filter((p) => fileOf(p) === fileOf(to)).length > 1) {
      return `It doubles the pawns on the ${FILES[fileOf(to)]}-file.`;
    }
  }
  if (!endgame && Number(move.before.split(' ')[5]) <= 12) {
    if (move.piece === 'q' && rankOf(from) === back) return 'It brings the queen out early, where smaller pieces can chase it.';
    const sleeping = t.findPieces(before, 'nb', us).filter((s) => rankOf(s) === back).length;
    if (sleeping >= 2 && rankOf(from) !== back) return `It spends time while ${sleeping} minor pieces are still undeveloped.`;
  }
  if (!'pk'.includes(move.piece) && t.attacks(after, to).length + 3 <= t.attacks(before, from).length) {
    return `It makes the ${pieceName(move.piece)} more passive.`;
  }
  return 'It gives the opponent an easier game.';
}

/** The flaw a move introduced, most concrete explanation first. */
function whyBad(move, after, hasBetter) {
  const us = move.color;
  const line = after.lines[0];
  if (line) {
    const reply = toMove(after.fen, line.move);
    const now = parsePlacement(after.fen);
    const mate = mateFor(line.score, us);
    if (mate < 0) return `It allows checkmate in ${-mate}, starting with ${reply.san}.`;
    const target = squareIndex(reply.to);
    if (reply.captured && !reply.flags.includes('e') && t.captureGain(now, squareIndex(reply.from), target) > 0) {
      const piece = spot(now, target);
      if (reply.to === move.to) return `It puts the ${piece} where ${reply.san} simply wins it.`;
      const before = parsePlacement(move.before);
      if (t.loosePieces(before, us).has(target)) return `It ignores the attack on the ${piece}: ${reply.san} wins it.`;
      return t.attacks(before, squareIndex(move.from)).includes(target)
        ? `It stops defending the ${piece}, and ${reply.san} wins it.`
        : `It leaves the ${piece} exposed, and ${reply.san} wins it.`;
    }
    const best = explainMove(reply, { pv: line.pv, score: line.score })[0];
    if (best.weight >= TACTICAL) return `It allows ${reply.san}: ${asClause(best)}`;
    const loss = settledGain(after.fen, line.pv);
    if (loss >= 2) return `It loses ${points(loss)} after ${lineText(after.fen, line.pv, 5)}.`;
  }
  // A missed opportunity explains a bad move better than general advice.
  return hasBetter ? '' : positionalFlaw(move);
}

/**
 * Compares the evaluation before and after a chess.js `move` and explains the difference.
 * Returns { grade, san, text, byMe, isError }.
 */
export function judgeMove(before, move, after, me) {
  const byMe = move.color === me;
  const best = before.lines[0];
  const played = move.from + move.to + (move.promotion ?? '');
  const isBest = best?.move === played;
  const loss = isBest ? 0 : winChance(scoreOf(before), move.color) - winChance(scoreOf(after), move.color);
  const grade = GRADES.find(([limit]) => loss >= limit)?.[1];
  if (!grade) {
    const text = explainMove(move, { pv: isBest ? best.pv : [] })[0].text;
    return { grade: isBest ? 'Best move' : 'Good move', san: move.san, text, byMe, isError: false };
  }
  let better = '';
  if (best) {
    const stronger = toMove(before.fen, best.move);
    const why = explainMove(stronger, { pv: best.pv, score: best.score })[0];
    better = `${stronger.san} was stronger: ${asClause(why)}`;
  }
  const concrete = whyBad(move, after, Boolean(better) && loss >= 0.1);
  const text = [byMe ? '' : 'A chance for you.', concrete, better].filter(Boolean).join(' ');
  return { grade, san: move.san, text, byMe, isError: true };
}

