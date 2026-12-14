// Draws the panel. It only displays things; see panel.js for the logic.

import { formatScore } from './score.js';
import { colorOf, fileOf, squareIndex } from './squares.js';

export const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';

function svg(tag, attributes) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function arrow(from, to, opacity) {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  const ux = dx / length, uy = dy / length;
  const neck = [to[0] - ux * 0.38, to[1] - uy * 0.38];
  const point = (along, side) => `${neck[0] + ux * along - uy * side},${neck[1] + uy * along + ux * side}`;
  const tail = (side) => `${from[0] - uy * side},${from[1] + ux * side}`;
  const points = [tail(0.08), point(0, 0.08), point(0, 0.22), `${to[0]},${to[1]}`, point(0, -0.22), point(0, -0.08), tail(-0.08)];
  return svg('polygon', { points: points.join(' '), fill: '#3f9460', opacity });
}

/** view: { placement, unsure, lastMove: {from, to} | null, arrows: UCI moves, whiteBottom } */
export function drawBoard({ placement, unsure, lastMove, arrows, whiteBottom }) {
  const place = (square) => {
    const shown = whiteBottom ? square : 63 - square;
    return [fileOf(shown), shown >> 3];
  };
  const centre = (name) => place(squareIndex(name)).map((v) => v + 0.5);
  const parts = [];
  for (let square = 0; square < 64; square++) {
    const [x, y] = place(square);
    parts.push(svg('rect', { x, y, width: 1.005, height: 1.005, fill: (x + y) % 2 ? '#7c8f9c' : '#d9dee2' }));
    if (lastMove && [squareIndex(lastMove.from), squareIndex(lastMove.to)].includes(square)) {
      parts.push(svg('rect', { x, y, width: 1, height: 1, fill: '#ecc654', opacity: 0.5 }));
    }
    const piece = placement[square];
    if (piece) parts.push(svg('image', { x, y, width: 1, height: 1, href: `pieces/${colorOf(piece)}${piece.toUpperCase()}.svg` }));
  }
  for (const square of unsure) {
    const [x, y] = place(square);
    parts.push(svg('rect', { x: x + 0.04, y: y + 0.04, width: 0.92, height: 0.92, fill: 'none', stroke: '#e5533d', 'stroke-width': 0.08 }));
  }
  arrows.forEach((move, i) => parts.push(arrow(centre(move.slice(0, 2)), centre(move.slice(2, 4)), i ? 0.45 : 0.85)));
  $('board').replaceChildren(...parts);
}

/**
 * Draws the board as cut from the picture, with the grid that is used to read it and, if there is a
 * `reading`, the piece seen on each square. A quarter square around the board shows whether the box fits.
 */
export function drawGrid(canvas, image, box, { reading = null, whiteBottom = true } = {}) {
  const context = canvas.getContext('2d');
  const square = canvas.width / 8.5, edge = square / 4;
  const w = box.width / 8, h = box.height / 8;
  context.fillStyle = '#15181a';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, box.x - w / 4, box.y - h / 4, 8.5 * w, 8.5 * h, 0, 0, canvas.width, canvas.height);

  context.strokeStyle = '#ff2fd0';
  context.lineWidth = 2;
  context.beginPath();
  for (let i = 0; i <= 8; i++) {
    const at = edge + i * square;
    context.moveTo(at, edge);
    context.lineTo(at, edge + 8 * square);
    context.moveTo(edge, at);
    context.lineTo(edge + 8 * square, at);
  }
  context.stroke();
  if (!reading) return;

  context.font = `700 ${Math.round(square * 0.3)}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (let index = 0; index < 64; index++) {
    const piece = reading.placement[index], unsure = reading.unsure.includes(index);
    if (!piece && !unsure) continue;
    const shown = whiteBottom ? index : 63 - index;
    const x = edge + fileOf(shown) * square, y = edge + (shown >> 3) * square;
    context.fillStyle = unsure ? '#d63a22' : piece && colorOf(piece) === 'w' ? '#ffffff' : '#101314';
    context.fillRect(x + 2, y + square * 0.64, square * 0.36, square * 0.34);
    context.fillStyle = unsure || (piece && colorOf(piece) === 'b') ? '#ffffff' : '#101314';
    context.fillText(piece ? piece.toUpperCase() : '?', x + 2 + square * 0.18, y + square * 0.82);
  }
}

/** Fills a card. Text goes in as text, never as HTML. */
export function fillCard(card, { title, body, small, tone = '' }) {
  card.className = `card ${tone}`;
  const add = (tag, text) => {
    if (!text) return [];
    const node = document.createElement(tag);
    node.textContent = text;
    return [node];
  };
  card.replaceChildren(...add('h3', title), ...add('p', body), ...add('small', small));
  card.hidden = false;
}

export function newCard(content) {
  const card = document.createElement('article');
  fillCard(card, content);
  return card;
}

/** `share` is White's part of the bar from 0 to 1; a null score clears the display. */
export function showScore(score, share, verdict) {
  const text = score ? formatScore(score) : '–';
  $('score').textContent = text;
  $('verdict').textContent = verdict;
  if (!score) return;
  $('eval').firstElementChild.style.height = `${Math.min(98, Math.max(2, share * 100))}%`;
  $('eval').setAttribute('aria-label', `Evaluation ${text}`);
  $('eval').title = text;
}

export const choose = (name, value) => {
  document.querySelector(`input[name="${name}"][value="${value}"]`).checked = true;
};
export const chosen = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
