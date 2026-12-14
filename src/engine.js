// Talks UCI to the bundled Stockfish, which runs in a Web Worker.
//
// An analysis is { fen, lines: [{ move, pv, score }], depth, final }. Moves are in UCI notation
// and scores are from White's side.

import { Chess, validateFen } from '../vendor/chess.js';
import { DRAW } from './score.js';
import { turnOf } from './game.js';

const GOOD_DEPTH = 12; // a search cut short is still worth reusing from this depth
const REPORT_EVERY = 400; // milliseconds between partial results

export const isReliable = (analysis) => Boolean(analysis) && (analysis.final || analysis.depth >= GOOD_DEPTH);

export function parseInfo(line, turn) {
  const match = line.match(/^info .*?\bdepth (\d+) .*?\bmultipv (\d+) .*?\bscore (cp|mate) (-?\d+)(?! (?:lower|upper)bound)\b.* pv (.+)$/);
  if (!match) return null;
  const [, depth, index, kind, raw, moves] = match;
  const value = Number(raw) * (turn === 'w' ? 1 : -1);
  const pv = moves.trim().split(' ');
  return { depth: Number(depth), index: Number(index), line: { move: pv[0], pv, score: { [kind]: value } } };
}

/** Stockfish can crash on impossible positions: it needs one king each and no pawns on the first or last rank. */
export const isPlayable = (fen) => validateFen(fen).ok;

/** The result of a finished game, or null if play goes on. */
export function finished(fen) {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { mate: 0, winner: turnOf(fen) === 'w' ? 'b' : 'w' };
  return chess.isStalemate() || chess.isInsufficientMaterial() ? DRAW : null;
}

export const scoreOf = (analysis) => analysis.lines[0]?.score ?? analysis.result ?? DRAW;

export class Engine {
  /** `open` returns a Worker. `onUpdate(analysis)` and `onFail(message)` report back. */
  constructor({ open, onUpdate, onFail, lines = 3 }) {
    this.onUpdate = onUpdate;
    this.onFail = onFail;
    this.moveTime = 1500;
    this.depth = 0; // 0 means no depth limit
    this.queue = [];
    this.search = null; // the running search
    this.ready = false;
    this.worker = open();
    this.worker.onmessage = (event) => this.hear(String(event.data));
    this.worker.onerror = (event) => {
      this.ready = false;
      this.onFail(event.message || 'it could not be started');
    };
    this.say('uci');
    this.say(`setoption name MultiPV value ${lines}`);
    this.say('setoption name Hash value 32');
    this.say('isready');
  }

  say(command) {
    this.worker.postMessage(command);
  }

  /** Analyses `fen` first, then takes a shorter look at the positions in `also`. */
  analyse(fen, also = []) {
    const jobs = [{ fen, time: this.moveTime }, ...also.map((extra) => ({ fen: extra, time: this.moveTime / 2 }))];
    this.queue = jobs.filter((job) => isPlayable(job.fen));
    if (this.search) this.abandon();
    else this.next();
  }

  cancel() {
    this.queue = [];
    if (this.search) this.abandon();
  }

  abandon() {
    if (!this.search.dropped) this.say('stop');
    this.search.dropped = true;
  }

  next() {
    if (!this.ready || this.search) return;
    const job = this.queue.shift();
    if (!job) return;
    const result = finished(job.fen);
    if (result) {
      this.onUpdate({ fen: job.fen, lines: [], result, depth: 0, final: true });
      this.next();
      return;
    }
    this.search = { fen: job.fen, lines: [], depth: 0, dropped: false, reported: performance.now() };
    this.say(`position fen ${job.fen}`);
    this.say(`go movetime ${Math.round(job.time)}${this.depth ? ` depth ${this.depth}` : ''}`);
  }

  report(final) {
    const { fen, lines, depth } = this.search;
    const complete = lines.filter(Boolean);
    if (complete.length) this.onUpdate({ fen, lines: complete, depth, final });
  }

  hear(text) {
    if (text === 'readyok') {
      this.ready = true;
      this.next();
      return;
    }
    if (!this.search) return;
    if (text.startsWith('bestmove')) {
      if (!this.search.dropped) this.report(true);
      this.search = null;
      this.next();
      return;
    }
    if (this.search.dropped) return;
    const info = parseInfo(text, turnOf(this.search.fen));
    if (!info) return;
    this.search.lines[info.index - 1] = info.line;
    if (info.index === 1) this.search.depth = info.depth;
    if (performance.now() - this.search.reported > REPORT_EVERY) {
      this.search.reported = performance.now();
      this.report(false);
    }
  }

  close() {
    this.worker.terminate();
  }
}
