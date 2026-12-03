// A deployment opts in per LMS class. The notebook retains its normal session and API checks.
export function notebookFrameAncestors(env, url, pagePath, role) {
  if (role !== 'teacher' || !env.LIVE_CLASSROOM_ORIGIN || pagePath === '/assignment-page') return "'self'";
  if (pagePath !== '/board-embed' && url.searchParams.get('liveCanvas') !== '1') return "'self'";
  try {
    const origin = new URL(env.LIVE_CLASSROOM_ORIGIN);
    const classes = typeof env.LIVE_CLASSROOM_CLASSES === 'string' ? JSON.parse(env.LIVE_CLASSROOM_CLASSES) : env.LIVE_CLASSROOM_CLASSES;
    if (origin.protocol === 'https:' && origin.origin === env.LIVE_CLASSROOM_ORIGIN && classes && Object.hasOwn(classes, url.searchParams.get('classId'))) return "'self' " + origin.origin;
  } catch {}
  return "'self'";
}
