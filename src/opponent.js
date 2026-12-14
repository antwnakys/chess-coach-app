// Stockfish as the opponent, in its own worker so the coach always thinks at full strength.

export const LEVELS = [
  { name: 'Beginner', skill: 0, go: 'depth 1' },
  { name: 'Casual', skill: 3, go: 'depth 4' },
  { name: 'Club player', skill: 8, go: 'depth 8' },
  { name: 'Strong', skill: 14, go: 'depth 12' },
  { name: 'Full strength', skill: 20, go: 'movetime 1000' },
];

export class Opponent {
  constructor({ open, onFail }) {
    this.worker = open();
    this.answer = null;
    this.stale = 0; // answers still to come for searches we no longer want
    this.worker.onmessage = ({ data }) => {
      const move = String(data).match(/^bestmove (\S+)/)?.[1];
      if (!move) return;
      if (this.stale) this.stale--;
      else {
        const answer = this.answer;
        this.answer = null;
        answer?.(move);
      }
    };
    this.worker.onerror = (event) => onFail(event.message || 'it could not be started');
    this.worker.postMessage('uci');
    this.worker.postMessage('setoption name Hash value 16');
  }

  /** Calls `answer` with a move in UCI notation, unless cancelled first. */
  think(fen, level, answer) {
    this.cancel();
    this.answer = answer;
    const { skill, go } = LEVELS[level];
    for (const line of [`setoption name Skill Level value ${skill}`, `position fen ${fen}`, `go ${go}`]) this.worker.postMessage(line);
  }

  cancel() {
    if (!this.answer) return;
    this.answer = null;
    this.stale++;
    this.worker.postMessage('stop');
  }
}
