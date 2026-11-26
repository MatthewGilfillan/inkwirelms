// Only configured class/lesson pairs have a corresponding room in LIVE.
export function withLiveLaunch(env, meeting, classId, lessonId) {
  if (!meeting?.joinURL || !meeting.meetingId || meeting.state === 'ended' || !env.LIVE_CLASSROOM_ORIGIN) return meeting;
  try {
    const origin = new URL(env.LIVE_CLASSROOM_ORIGIN);
    if (origin.protocol !== 'https:' || origin.username || origin.password) return meeting;
    const mappings = typeof env.LIVE_CLASSROOM_CLASSES === 'string'
      ? JSON.parse(env.LIVE_CLASSROOM_CLASSES) : env.LIVE_CLASSROOM_CLASSES;
    const room = mappings?.[classId];
    const liveLesson = room?.lessons?.[lessonId];
    if (!/^[a-f0-9-]{36}$/.test(room?.classId || '') || typeof liveLesson !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(liveLesson)) return meeting;
    const url = new URL('/teaching-canvas.html', origin.origin);
    url.searchParams.set('classId', room.classId);
    url.searchParams.set('lessonId', liveLesson);
    if (lessonId !== liveLesson) url.searchParams.set('lmsLessonId', lessonId);
    return {...meeting, liveTeachingURL: url.href};
  } catch {
    return meeting;
  }
}
