export function cleanSmallWhiteboard(a = {}) {
  if (
    Object.keys(a).some(
      (k) =>
        ![
          'classId',
          'sessionId',
          'title',
          'x',
          'y',
          'width',
          'height',
        ].includes(k),
    ) ||
    ![a.classId, a.sessionId].every((id) => /^[a-f0-9-]{36}$/.test(id || '')) ||
    typeof a.title !== 'string' ||
    !a.title.trim() ||
    a.title.length > 120
  )
    throw Error('Invalid small whiteboard.');
  for (const [key, min, max] of [
    ['x', 0, 10000],
    ['y', 0, 200000],
    ['width', 320, 1800],
    ['height', 340, 1800],
  ])
    if (!Number.isFinite(a[key]) || a[key] < min || a[key] > max)
      throw Error('Invalid whiteboard position.');
  return { ...a };
}
