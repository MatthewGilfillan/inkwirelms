export const BOARD_WIDTH = 1280,
  BOARD_HEIGHT = 720;
export function cleanBoardMarks(value) {
  if (!Array.isArray(value) || value.length > 300)
    throw Error('Use up to 300 annotations per page.');
  const ids = new Set();
  const marks = value.map((m) => {
    if (
      !m ||
      !/^[-a-zA-Z0-9]{1,64}$/.test(m.id || '') ||
      ids.has(m.id) ||
      !/^#[a-f0-9]{6}$/i.test(m.color || '')
    )
      throw Error('Invalid annotation.');
    ids.add(m.id);
    const point = (p) =>
      Array.isArray(p) &&
      p.length === 2 &&
      p.every(Number.isFinite) &&
      p[0] >= 0 &&
      p[0] <= BOARD_WIDTH &&
      p[1] >= 0 &&
      p[1] <= BOARD_HEIGHT;
    if (m.kind === 'text') {
      if (
        !point([m.x, m.y]) ||
        typeof m.text !== 'string' ||
        m.text.length > 2000 ||
        !Number.isFinite(m.size) ||
        m.size < 12 ||
        m.size > 72
      )
        throw Error('Invalid annotation text.');
      return {
        id: m.id,
        kind: 'text',
        x: m.x,
        y: m.y,
        text: m.text,
        size: m.size,
        color: m.color,
      };
    }
    if (
      m.kind !== 'stroke' ||
      !Array.isArray(m.points) ||
      m.points.length < 2 ||
      m.points.length > 1500 ||
      !m.points.every(point) ||
      !Number.isFinite(m.size) ||
      m.size < 0.5 ||
      m.size > 30 ||
      typeof m.highlight !== 'boolean'
    )
      throw Error('Invalid annotation stroke.');
    return {
      id: m.id,
      kind: 'stroke',
      points: m.points.map((p) => [...p]),
      color: m.color,
      size: m.size,
      highlight: m.highlight,
    };
  });
  if (JSON.stringify(marks).length > 96000)
    throw Error('This whiteboard is full. Collect it and start another.');
  return marks;
}
export function timerRemaining(timer, now = Date.now()) {
  if (!timer) return 0;
  return Math.max(
    0,
    timer.running ? timer.endsAt - now : timer.remainingMs || 0,
  );
}
export function timerLabel(timer, now = Date.now()) {
  const s = Math.ceil(timerRemaining(timer, now) / 1000);
  return (
    String(Math.floor(s / 60)).padStart(2, '0') +
    ':' +
    String(s % 60).padStart(2, '0')
  );
}
export function changeTimer(timer, action, seconds, now = Date.now()) {
  const duration = Number(seconds);
  if (
    ['start', 'extend'].includes(action) &&
    (!Number.isInteger(duration) || duration < 1 || duration > 7200)
  )
    throw Error('Choose between 1 second and 120 minutes.');
  if (action === 'start')
    return {
      running: true,
      endsAt: now + duration * 1000,
      remainingMs: duration * 1000,
    };
  if (action === 'pause')
    return {
      running: false,
      endsAt: null,
      remainingMs: timerRemaining(timer, now),
    };
  if (action === 'resume') {
    const remainingMs = timerRemaining(timer, now);
    return { running: remainingMs > 0, endsAt: now + remainingMs, remainingMs };
  }
  if (action === 'extend') {
    const remainingMs = Math.min(
      7200000,
      timerRemaining(timer, now) + duration * 1000,
    );
    return { running: true, endsAt: now + remainingMs, remainingMs };
  }
  if (action === 'reset') return null;
  throw Error('Choose a timer action.');
}
// This is the ONLY presentation payload allowed to leave the teacher view.
export function sharedSlide({
  image,
  title,
  page,
  count,
  marks,
  blank = false,
}) {
  if (
    typeof image !== 'string' ||
    !/^data:image\/(png|jpeg);base64,[a-z0-9+/=]+$/i.test(image) ||
    image.length > 2500000
  )
    throw Error('Invalid slide image.');
  return {
    image,
    title: String(title || 'Lesson').slice(0, 120),
    page: Number(page) || 0,
    count: Number(count) || 1,
    marks: cleanBoardMarks(marks || []),
    blank: !!blank,
  };
}
