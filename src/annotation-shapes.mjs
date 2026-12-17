// Shared geometry for notebook ink, classroom slides and individual whiteboards.
// Shapes are ordinary strokes, so old notebooks and their CRDT history stay valid.
export const shapeTools = ['rectangle', 'ellipse', 'line', 'arrow'];
export function shapePoints(kind, start, end, constrain = false) {
  if (!shapeTools.includes(kind)) throw Error('Choose a drawing shape.');
  let [x, y] = start,
    [u, v] = end;
  if (![x, y, u, v].every(Number.isFinite))
    throw Error('Invalid shape coordinates.');
  if (constrain && ['rectangle', 'ellipse'].includes(kind)) {
    const d = Math.min(Math.abs(u - x), Math.abs(v - y));
    u = x + Math.sign(u - x || 1) * d;
    v = y + Math.sign(v - y || 1) * d;
  }
  if (kind === 'line')
    return [
      [x, y],
      [u, v],
    ];
  if (kind === 'rectangle')
    return [
      [x, y],
      [u, y],
      [u, v],
      [x, v],
      [x, y],
    ];
  if (kind === 'ellipse') {
    const cx = (x + u) / 2,
      cy = (y + v) / 2,
      rx = Math.abs(u - x) / 2,
      ry = Math.abs(v - y) / 2;
    return Array.from({ length: 65 }, (_, i) => {
      const t = (i * Math.PI) / 32;
      return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
    });
  }
  const angle = Math.atan2(v - y, u - x),
    length = Math.min(18, Math.hypot(u - x, v - y) * 0.3),
    wing = (a) => [u - length * Math.cos(a), v - length * Math.sin(a)];
  return [[x, y], [u, v], wing(angle - 0.5), [u, v], wing(angle + 0.5)];
}
export function setInkPath(line, mark) {
  const color = mark.color || '#17314e';
  for (const [name, value] of Object.entries({
    points: mark.points.map((p) => p.join(',')).join(' '),
    stroke: color,
    'stroke-width': mark.size || 2,
    fill: 'none',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    opacity: mark.highlight ? '.32' : '1',
  }))
    line.setAttribute(name, String(value));
}
