const { test } = require('node:test'),
  assert = require('node:assert/strict');
test('timeline focus chooses confirmed teaching history and next session, keeping a running lesson visible', async () => {
  const { focusedTimeline, timelineState } =
    await import('../dist/timeline-model.mjs');
  const now = 1000,
    lessons = [
      { endsAt: 100, session: { phase: 'ended', endedAt: 100 } },
      { endsAt: 500 },
      { startsAt: 800, endsAt: 1200, session: { phase: 'running' } },
      { startsAt: 1500, endsAt: 2000 },
      { startsAt: 2500, endsAt: 3000 },
    ];
  assert.deepEqual(focusedTimeline(lessons, now).indices, [0, 2, 3]);
  assert.equal(timelineState(lessons[1], now).label, 'Past lesson');
  assert.equal(timelineState(lessons[1], now).tone, 'past');
  assert.equal(timelineState(lessons[0], now).label, 'Taught');
  assert.equal(timelineState(lessons[3], now).tone, 'upcoming');
});
test('legacy timelines focus on latest past and next upcoming without claiming a lesson was taught', async () => {
  const { focusedTimeline, timelineState } =
    await import('../dist/timeline-model.mjs');
  const lessons = [
    { endsAt: 100 },
    { endsAt: 500 },
    { startsAt: 1500, endsAt: 2000 },
    { startsAt: 1100, endsAt: 1200, status: 'cancelled' },
  ];
  assert.deepEqual(focusedTimeline(lessons, 1000).indices, [1, 2]);
  assert.equal(timelineState(lessons[1], 1000).detail, 'Ready for feedback');
  assert.equal(timelineState(lessons[1], 1000).label, 'Past lesson');
  assert.equal(timelineState(lessons[3], 1000).label, 'Cancelled');
});
test('focus handles courses wholly in the future or past and unscheduled courses', async () => {
  const { focusedTimeline } = await import('../dist/timeline-model.mjs');
  assert.deepEqual(
    focusedTimeline([{ startsAt: 200 }, { startsAt: 300 }], 100).indices,
    [0],
  );
  assert.deepEqual(
    focusedTimeline([{ endsAt: 100 }, { endsAt: 200 }], 1000).indices,
    [1],
  );
  assert.deepEqual(focusedTimeline([{}], 100).indices, [0]);
  assert.deepEqual(focusedTimeline([], 100).indices, []);
});

test('lesson headings use the scheduled time range in the class time zone', async () => {
  const { timelineLessonDateTime } = await import('../dist/lesson-labels.mjs');
  const course = {
    timeZone: 'Asia/Bangkok',
    startTime: '14:45',
    lessonMinutes: 60,
  };
  assert.equal(
    timelineLessonDateTime(course, { date: '2026-11-21' }),
    'Saturday November 21, 2026 - 14:45-15:45',
  );
  assert.equal(
    timelineLessonDateTime(course, {
      date: '2026-11-21',
      startTime: '23:45',
      lessonMinutes: 30,
    }),
    'Saturday November 21, 2026 - 23:45-00:15 (next day)',
  );
  assert.equal(
    timelineLessonDateTime(
      { timeZone: 'America/New_York', startTime: '01:45', lessonMinutes: 30 },
      { date: '2026-03-08' },
    ),
    'Sunday March 8, 2026 - 01:45-03:15',
  );
  assert.equal(timelineLessonDateTime(course, { date: '' }), 'Date to be set');
});
