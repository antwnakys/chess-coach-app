// Play Stockfish with a coach, or review a finished game. Everything runs on the device.

import { explainMove, lineText, summarise, toMove } from './coach/explain.js';
import { findThreats, judgeMove } from './coach/feedback.js';
import { Engine, isReliable, scoreOf } from './engine.js';
import { turnOf } from './game.js';
import { LEVELS, Opponent } from './opponent.js';
import { readGame } from './pgn.js';
import { describeScore, formatScore, winChance } from './score.js';
import { colorOf, parsePlacement, squareIndex, squareName } from './squares.js';
import { $, choose, chosen, drawBoard, fillCard, newCard, showScore } from './ui.js';
import { Chess, DEFAULT_POSITION } from '../vendor/chess.js';

const TONES = { Blunder: 'danger', Mistake: 'danger', Inaccuracy: 'warning', 'Best move': 'good', 'Good move': 'good' };
const SVG = 'http://www.w3.org/2000/svg';
const STORE = 'chess-coach';

const settings = { level: 1, coaching: 'hint', turnBoard: true };
const FRIEND = 'friend'; // the opponent choice for two people on this phone
// Both views are a list of chess.js moves and how many of them are on the board.
const play = { me: 'w', friend: false, start: DEFAULT_POSITION, moves: [], ply: 0 };
const review = { me: 'w', start: DEFAULT_POSITION, moves: [], ply: 0, pgn: '', title: '', grades: [] };
let view = 'play';
let picked = null; // square name of the piece that was tapped
let revealed = false; // the user asked for the moves in this position
let engineProblem = '';
const cache = new Map(); // FEN -> analysis

const openEngine = () => new Worker('vendor/stockfish/stockfish.js');
const onFail = (message) => {
  engineProblem = `The engine stopped working (${message}). Close the app and open it again.`;
  render();
};
const engine = new Engine({ open: openEngine, onUpdate: onAnalysis, onFail });
engine.moveTime = 1000;
const opponent = new Opponent({ open: openEngine, onFail });

const current = () => (view === 'play' ? play : review);
const fenOf = (game, ply = game.ply) => (ply ? game.moves[ply - 1].after : game.start);
const lastMove = () => current().moves[current().ply - 1] ?? null;
const sideName = (color) => (color === 'w' ? 'White' : 'Black');
const withFriend = () => view === 'play' && play.friend;
/** The side that is coached: with a friend, whoever is to move. */
const coached = () => (withFriend() ? turnOf(fenOf(play)) : current().me);
const myTurn = () => play.friend || turnOf(fenOf(play)) === play.me;
const whiteAtBottom = () => (withFriend() && settings.turnBoard ? coached() : current().me) === 'w';

/** The played game as one chess.js object, so repetitions and the 50-move rule count. */
function playedGame() {
  const chess = new Chess(play.start);
  for (const move of play.moves) chess.move(move.san);
  return chess;
}

// ----- storage -------------------------------------------------------------------------------

function save() {
  const state = { settings, view, play: { me: play.me, friend: play.friend, moves: play.moves.map((m) => m.san) }, review: { me: review.me, ply: review.ply, pgn: review.pgn } };
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
  } catch {
    // Private browsing can refuse storage; the app works without it.
  }
}

function restore() {
  try {
    const state = JSON.parse(localStorage.getItem(STORE));
    if (!state) return;
    if (LEVELS[state.settings.level]) Object.assign(settings, state.settings);
    const chess = new Chess();
    for (const san of state.play.moves) chess.move(san);
    Object.assign(play, { me: state.play.me, friend: Boolean(state.play.friend), moves: chess.history({ verbose: true }), ply: state.play.moves.length });
    if (state.review.pgn) {
      openReview(state.review.pgn, state.review.me);
      review.ply = Math.min(state.review.ply, review.moves.length);
    }
    view = state.view;
  } catch (error) {
    console.warn('Could not restore the last session', error);
  }
}

// ----- drawing -------------------------------------------------------------------------------

function mark(name, attributes) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  $('board').append(node);
}

function showBoard() {
  const game = current(), fen = fenOf(game), analysis = cache.get(fen);
  const whiteBottom = whiteAtBottom();
  drawBoard({
    placement: parsePlacement(fen),
    unsure: [],
    lastMove: lastMove(),
    arrows: analysis && showsMoves() ? analysis.lines.slice(0, 2).map((line) => line.move) : [],
    whiteBottom,
  });
  if (!picked) return;
  const place = (square) => {
    const shown = whiteBottom ? squareIndex(square) : 63 - squareIndex(square);
    return [shown & 7, shown >> 3];
  };
  const [x, y] = place(picked);
  mark('rect', { x, y, width: 1, height: 1, fill: '#5eaa78', opacity: 0.45 });
  for (const to of new Set(new Chess(fen).moves({ square: picked, verbose: true }).map((m) => m.to))) {
    const [tx, ty] = place(to);
    mark('circle', { cx: tx + 0.5, cy: ty + 0.5, r: 0.16, fill: '#1d5b38', opacity: 0.75 });
  }
}

/** Whether the suggested moves may be seen now, rather than a hint or nothing. */
const showsMoves = () => view === 'review' || (myTurn() && (revealed || settings.coaching === 'show'));

function showIdeas() {
  const fen = fenOf(current()), analysis = cache.get(fen);
  const lines = analysis?.lines ?? [];
  const wanted = view === 'review' ? review.moves.length > 0 : myTurn() && (settings.coaching !== 'after' || revealed);
  $('hint').disabled = !lines.length || !myTurn() || revealed || settings.coaching === 'show';
  $('hint').textContent = settings.coaching === 'hint' ? 'Show moves' : 'Hint';
  $('ideas-title').hidden = !lines.length || !wanted;
  $('ideas').replaceChildren();
  if (!lines.length || !wanted) return;
  $('ideas-title').textContent = withFriend() ? `Ideas for ${sideName(coached())}` : turnOf(fen) === current().me ? 'Ideas for you' : 'Ideas for your opponent';
  const ideas = lines.map((line) => {
    const move = toMove(fen, line.move);
    return { line, move, reasons: explainMove(move, { pv: line.pv, score: line.score, previous: lastMove() }) };
  });
  if (!showsMoves()) {
    $('ideas').append(newCard({ title: 'Find the move', body: ideas[0].reasons[0].hint }));
    return;
  }
  for (const { line, move, reasons } of ideas) {
    $('ideas').append(newCard({ title: `${move.san}   ${formatScore(line.score)}`, body: summarise(reasons), small: lineText(fen, line.pv) }));
  }
}

/** The evaluation in words, naming the side that is ahead instead of "you". */
function describeForBoth(score) {
  const leader = winChance(score, 'w') >= 0.5 ? 'w' : 'b', name = sideName(leader);
  return describeScore(score, leader).replace('You are', `${name} is`).replace('You have', `${name} has`).replace('you won', `${name} won`);
}

function showEvaluation() {
  const analysis = cache.get(fenOf(current()));
  if (!analysis) return showScore(null, 0.5, '');
  const score = scoreOf(analysis);
  const drawn = !analysis.lines.length && score.mate === undefined;
  showScore(score, winChance(score, 'w'), drawn ? 'Drawn position' : withFriend() ? describeForBoth(score) : describeScore(score, current().me));
}

function judge(move, me) {
  const before = cache.get(move.before), after = cache.get(move.after);
  return isReliable(before) && isReliable(after) ? judgeMove(before, move, after, me) : null;
}

function showFeedback() {
  const game = current();
  $('mine').hidden = $('theirs').hidden = true;
  // While playing, the opponent answers at once, so keep the comment on my move before that.
  for (const move of game.moves.slice(Math.max(0, game.ply - (view === 'play' && !play.friend ? 2 : 1)), game.ply)) {
    const verdict = judge(move, withFriend() ? move.color : game.me);
    if (!verdict) continue;
    const { grade, san, text, byMe, isError } = verdict;
    if (byMe) fillCard($('mine'), { title: `${withFriend() ? `${sideName(move.color)}'s` : 'Your move'} ${san}: ${grade.toLowerCase()}`, body: text, tone: TONES[grade] });
    else if (isError) fillCard($('theirs'), { title: `Opponent's ${san}: ${grade.toLowerCase()}`, body: text, tone: 'good' });
  }
}

function showThreats() {
  const game = current(), fen = fenOf(game);
  const threats = game.ply && turnOf(fen) === coached() ? findThreats(fen, lastMove()) : [];
  $('threats').hidden = !threats.length;
  if (!threats.length) return;
  const body = threats.slice(0, 3).map((threat) => threat.text).join('\n');
  fillCard($('threats'), { title: withFriend() ? `Watch out, ${sideName(coached())}` : 'Watch out', body, tone: threats[0].weight >= 59 ? 'danger' : 'warning' });
}

/** Builds the move list once per game; gradeMoves() colours it as results arrive. */
function buildMoveList() {
  const parts = [];
  const first = review.moves[0]?.color === 'b' ? 1 : 0;
  review.moves.forEach((move, i) => {
    if (move.color === 'w' || !i) {
      const number = document.createElement('span');
      number.textContent = `${Number(review.start.split(' ')[5]) + ((i + first) >> 1)}.${move.color === 'b' ? '..' : ''}`;
      parts.push(number);
    }
    const button = document.createElement('button');
    button.textContent = move.san;
    button.dataset.ply = i + 1;
    parts.push(button);
  });
  $('moves').replaceChildren(...parts);
}

function gradeMoves() {
  const buttons = $('moves').querySelectorAll('button');
  review.moves.forEach((move, i) => {
    if (!review.grades[i]) {
      review.grades[i] = judge(move, review.me);
      if (review.grades[i]?.isError) {
        buttons[i].textContent = `${move.san} ${{ Blunder: '??', Mistake: '?', Inaccuracy: '?!' }[review.grades[i].grade]}`;
        buttons[i].className = TONES[review.grades[i].grade];
      }
    }
    buttons[i].setAttribute('aria-current', String(i + 1 === review.ply));
  });
}

function showStatus() {
  let text;
  if (engineProblem) text = engineProblem;
  else if (view === 'review') {
    const checked = review.grades.filter(Boolean);
    const count = (grade, one, many) => {
      const n = checked.filter((g) => g.byMe && g.grade === grade).length;
      return `${n} ${n === 1 ? one : many}`;
    };
    if (!review.moves.length) text = 'Load a finished game to go through it.';
    else if (checked.length < review.moves.length) text = `Checking the game: ${checked.length} of ${review.moves.length} moves.`;
    else text = `${review.title}. You: ${count('Blunder', 'blunder', 'blunders')}, ${count('Mistake', 'mistake', 'mistakes')}, ${count('Inaccuracy', 'inaccuracy', 'inaccuracies')}.`;
  } else {
    const chess = playedGame();
    if (chess.isCheckmate() && play.friend) text = `Checkmate. ${sideName(chess.turn() === 'w' ? 'b' : 'w')} won!`;
    else if (chess.isCheckmate()) text = myTurn() ? 'Checkmate. Your opponent won.' : 'Checkmate. You won!';
    else if (chess.isStalemate()) text = 'Stalemate. The game is drawn.';
    else if (chess.isThreefoldRepetition()) text = 'Drawn: the same position came up three times.';
    else if (chess.isGameOver()) text = 'The game is drawn.';
    else if (!myTurn()) text = `${LEVELS[settings.level].name} is thinking…`;
    else if (play.friend) text = `${sideName(chess.turn())} to move${chess.isCheck() ? ', in check' : ''}.`;
    else text = chess.isCheck() ? 'You are in check.' : 'Your move. Tap a piece, then a square.';
  }
  if ($('status').textContent !== text) $('status').textContent = text;
}

function render() {
  $('play-controls').hidden = view !== 'play';
  $('review-controls').hidden = view !== 'review';
  $('moves').hidden = view !== 'review' || !review.moves.length;
  $('eval').classList.toggle('flipped', !whiteAtBottom());
  $('undo').disabled = !play.moves.some((move) => play.friend || move.color === play.me);
  $('first').disabled = $('back').disabled = !review.ply;
  $('last').disabled = $('forward').disabled = review.ply === review.moves.length;
  showBoard();
  showEvaluation();
  showThreats();
  showFeedback();
  showIdeas();
  if (view === 'review') gradeMoves();
  showStatus();
}

// ----- engine --------------------------------------------------------------------------------

function onAnalysis(result) {
  const known = cache.get(result.fen);
  if (known && !result.final && result.depth < known.depth) return;
  cache.set(result.fen, result);
  render();
}

function requestAnalysis() {
  const game = current();
  const fen = fenOf(game);
  const nearby = game.moves.slice(Math.max(0, game.ply - 2), game.ply).flatMap((move) => [move.before, move.after]);
  // A review also checks every other position, so mistakes can be marked in the move list.
  const rest = view === 'review' ? game.moves.flatMap((move) => [move.before, move.after]) : [];
  const also = [...new Set([...nearby, ...rest])].filter((position) => position !== fen && !isReliable(cache.get(position)));
  engine.analyse(fen, also);
}

/** Call after the position on the board changed. */
function changed() {
  picked = null;
  revealed = false;
  render();
  requestAnalysis();
  save();
  $('moves').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  if (view !== 'play' || myTurn() || playedGame().isGameOver()) return opponent.cancel();
  opponent.think(fenOf(play), settings.level, (uci) => makeMove(uci));
}

// ----- playing -------------------------------------------------------------------------------

function makeMove(uci) {
  play.moves = [...play.moves, toMove(fenOf(play), uci)];
  play.ply = play.moves.length;
  changed();
}

function askPromotion() {
  const dialog = $('promotion');
  $('promotion-choices').replaceChildren(
    ...['q', 'r', 'b', 'n'].map((kind) => {
      const button = document.createElement('button');
      const image = new Image();
      button.value = kind;
      image.src = `pieces/${coached()}${kind.toUpperCase()}.svg`;
      image.alt = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[kind];
      button.append(image);
      return button;
    }),
  );
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
}

async function tap(square) {
  if (view !== 'play' || !myTurn() || playedGame().isGameOver()) return;
  const fen = fenOf(play);
  const move = picked && new Chess(fen).moves({ square: picked, verbose: true }).find((m) => m.to === square);
  if (move) {
    const kind = move.promotion ? await askPromotion() : '';
    if (move.promotion && !kind) return;
    makeMove(move.from + move.to + kind);
    return;
  }
  const mine = colorOf(parsePlacement(fen)[squareIndex(square)]) === coached();
  picked = mine && square !== picked ? square : null;
  showBoard();
}

$('board').addEventListener('click', (event) => {
  const area = $('board').getBoundingClientRect();
  const cell = (at, size) => Math.min(7, Math.max(0, Math.floor((at / size) * 8)));
  const shown = cell(event.clientY - area.top, area.height) * 8 + cell(event.clientX - area.left, area.width);
  tap(squareName(whiteAtBottom() ? shown : 63 - shown));
});

$('level').add(new Option('A friend, on this phone', FRIEND));
LEVELS.forEach(({ name }, i) => $('level').add(new Option(`Stockfish: ${name}`, i)));
const showTurnBoard = () => ($('turn-board-row').hidden = $('level').value !== FRIEND);
$('level').addEventListener('change', showTurnBoard);
$('new-game').addEventListener('click', () => {
  $('level').value = play.friend ? FRIEND : settings.level;
  $('turn-board').checked = settings.turnBoard;
  showTurnBoard();
  $('coaching').value = settings.coaching;
  choose('side', play.me);
  $('setup').returnValue = '';
  $('setup').showModal();
});
$('setup').addEventListener('close', () => {
  if ($('setup').returnValue !== 'start') return;
  const friend = $('level').value === FRIEND;
  if (!friend) settings.level = Number($('level').value);
  Object.assign(settings, { coaching: $('coaching').value, turnBoard: $('turn-board').checked });
  Object.assign(play, { me: chosen('side'), friend, moves: [], ply: 0 });
  opponent.cancel();
  changed();
});
$('undo').addEventListener('click', () => {
  opponent.cancel();
  const mine = play.moves.findLastIndex((move) => play.friend || move.color === play.me);
  play.moves = play.moves.slice(0, mine);
  play.ply = play.moves.length;
  changed();
});
$('hint').addEventListener('click', () => {
  revealed = true;
  render();
});

// ----- reviewing -----------------------------------------------------------------------------

function openReview(pgn, me) {
  const game = readGame(pgn);
  Object.assign(review, { me, pgn, start: game.start, moves: game.moves, ply: 0, grades: [], title: `${game.white} – ${game.black} ${game.result}`.trim() });
  buildMoveList();
}

function goTo(ply) {
  review.ply = Math.min(review.moves.length, Math.max(0, ply));
  changed();
}

$('load').addEventListener('click', () => {
  $('import-error').hidden = true;
  $('import').showModal();
});
$('import-game').addEventListener('click', () => {
  try {
    openReview($('pgn').value, chosen('played'));
    $('import').close();
    $('pgn').value = '';
    changed();
  } catch (error) {
    $('import-error').textContent = error.message;
    $('import-error').hidden = false;
  }
});
$('first').addEventListener('click', () => goTo(0));
$('back').addEventListener('click', () => goTo(review.ply - 1));
$('forward').addEventListener('click', () => goTo(review.ply + 1));
$('last').addEventListener('click', () => goTo(review.moves.length));
$('moves').addEventListener('click', ({ target }) => target.dataset.ply && goTo(Number(target.dataset.ply)));
addEventListener('keydown', ({ key }) => {
  if (view !== 'review' || document.querySelector('dialog[open]')) return;
  if (key === 'ArrowLeft') goTo(review.ply - 1);
  if (key === 'ArrowRight') goTo(review.ply + 1);
});

for (const input of document.getElementsByName('view')) {
  input.addEventListener('change', () => {
    view = input.value;
    changed();
  });
}

restore();
choose('view', view);
changed();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((error) => console.warn('Offline use is not available', error));
