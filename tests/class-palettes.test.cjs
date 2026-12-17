const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { fixture, origin } = require('./helpers/assignment-fixture.cjs');
const helpers = {
  json: (v, s = 200) => Response.json(v, { status: s }),
  fail: (message, s = 400) => Response.json({ message }, { status: s }),
  readJSON: (r) => r.json(),
};
test('class palettes persist through course edits, validate colours and derive distinct cover colours', async () => {
  const { classPalette, cleanClassPalette, paletteFromPixels } =
      await import('../dist/class-palettes.mjs'),
    { defaults, generateLessons, validateCourse } =
      await import('../dist/course-model.mjs');
  const course = { ...defaults('Reading'), classPalette: { id: 'rose' } };
  course.lessons = generateLessons(course);
  assert.deepEqual(validateCourse(course).classPalette, { id: 'rose' });
  assert.throws(() =>
    cleanClassPalette({ id: 'cover', colors: ['red', 'url(evil)', '#ffffff'] }),
  );
  assert.deepEqual(
    paletteFromPixels(
      Uint8ClampedArray.from([
        225, 64, 64, 255, 225, 64, 64, 255, 64, 128, 225, 255, 255, 255, 255,
        255, 0, 0, 0, 0,
      ]),
    ).colors.slice(0, 2),
    ['#e04040', '#4080e0'],
  );
  assert.deepEqual(
    classPalette({ id: 'ocean' }),
    classPalette({ id: 'ocean' }, 'other class'),
  );
  assert.notEqual(
    classPalette(null, 'first').accent,
    classPalette(null, 'second').accent,
  );
});
test('class palette updates are scoped to teachers and revisions preserve the rest of the unit plan', async () => {
  const f = await fixture();
  try {
    const { handleClasses } = await import('../cloudflare/classes.mjs'),
      { defaults, generateLessons } = await import('../dist/course-model.mjs');
    const course = { ...defaults('Reading'), weeks: 1 };
    course.lessons = generateLessons(course);
    f.db
      .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
      .run(f.classId, JSON.stringify(course), 'teacher');
    const call = (who, body, headers = {}) =>
      handleClasses(
        new Request(origin + '/api/classes/' + f.classId + '/palette', {
          method: body ? 'POST' : 'GET',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            ...headers,
          },
          ...(body
            ? { body: JSON.stringify({ expectedUserId: who, ...body }) }
            : {}),
        }),
        f.env,
        f.users[who],
        helpers,
      );
    assert.equal((await call('student')).status, 403);
    assert.equal((await call('otherTeacher')).status, 404);
    assert.equal(
      (
        await call(
          'teacher',
          { revision: 1, classPalette: { id: 'mint' } },
          { Origin: 'https://evil.invalid' },
        )
      ).status,
      403,
    );
    const saved = await call('teacher', {
      revision: 1,
      classPalette: { id: 'periwinkle' },
    });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).revision, 2);
    assert.equal(
      (await call('teacher', { revision: 1, classPalette: { id: 'rose' } }))
        .status,
      409,
    );
    assert.deepEqual(
      JSON.parse(
        f.db
          .prepare('SELECT content FROM course_overviews WHERE class_id=?')
          .get(f.classId).content,
      ).lessons,
      course.lessons,
    );
    const list = await (
      await handleClasses(
        new Request(origin + '/api/classes'),
        f.env,
        f.users.teacher,
        helpers,
      )
    ).json();
    assert.equal(list.classes[0].classPalette.id, 'periwinkle');
  } finally {
    f.db.close();
  }
});
test('calendar joins use the same weekly and lesson-specific Zoom details as the timeline and exclude cancelled lessons', async () => {
  const f = await fixture();
  try {
    const { handleCalendar } = await import('../cloudflare/calendar.mjs'),
      { defaults, generateLessons } = await import('../dist/course-model.mjs');
    const course = {
      ...defaults('Reading'),
      weeks: 2,
      startDate: '2026-11-20',
      classPalette: { id: 'ocean' },
    };
    course.lessons = generateLessons(course);
    course.lessons[0].id = 'friday';
    course.lessons[0].date = '2026-11-20';
    course.lessons[1].id = 'saturday';
    course.lessons[1].date = '2026-11-21';
    f.db
      .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
      .run(f.classId, JSON.stringify(course), 'teacher');
    f.env.ZOOM_ENABLED = 'true';
    f.db
      .prepare(
        'INSERT INTO zoom_weekly_meetings(class_id,weekday,meeting_id,join_url,passcode,updated_by,updated_at) VALUES(?,?,?,?,?,?,0)',
      )
      .run(
        f.classId,
        5,
        '12345678901',
        'https://zoom.us/j/12345678901',
        'friday-pass',
        'teacher',
      );
    f.db
      .prepare(
        'INSERT INTO zoom_lessons(class_id,lesson_id,meeting_id,join_url,passcode,updated_by,updated_at) VALUES(?,?,?,?,?,?,0)',
      )
      .run(
        f.classId,
        'saturday',
        '98765432100',
        'https://zoom.us/j/98765432100',
        'lesson-pass',
        'teacher',
      );
    const calendar = async () =>
      (
        await handleCalendar(
          new Request(
            origin +
              '/api/classes/calendar?from=2026-11-01&to=2026-12-01&timeZone=Asia/Bangkok',
          ),
          f.env,
          f.users.teacher,
          helpers,
        )
      ).json();
    let value = await calendar();
    assert.deepEqual(
      value.events.map((e) => e.zoom.meetingId),
      ['12345678901', '98765432100'],
    );
    assert.equal(value.events[0].classPalette.id, 'ocean');
    course.lessons[0].status = 'cancelled';
    f.db
      .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
      .run(JSON.stringify(course), f.classId);
    value = await calendar();
    assert.equal(value.events[0].zoom, undefined);
    const foreign = await handleCalendar(
      new Request(
        origin + '/api/classes/calendar?from=2026-11-01&to=2026-12-01',
      ),
      f.env,
      f.users.otherTeacher,
      helpers,
    );
    assert.equal((await foreign.json()).events.length, 0);
  } finally {
    f.db.close();
  }
});
test('calendar exposes school marks only on the teacher’s linked classes and keeps saved palettes in both views', async () => {
  const f = await fixture();
  try {
    const { handleCalendar } = await import('../cloudflare/calendar.mjs'),
      { defaults, generateLessons } = await import('../dist/course-model.mjs'),
      { calendarMonthHTML } = await import('../dist/calendar-view.js'),
      { classPaletteStyle } = await import('../dist/class-palettes.mjs');
    f.env.ORGANISATIONS_ENABLED = 'true';
    const org = crypto.randomUUID(),
      course = {
        ...defaults('Reading'),
        weeks: 1,
        startDate: '2026-11-20',
        classPalette: { id: 'rose' },
      };
    course.lessons = generateLessons(course);
    f.db
      .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
      .run(f.classId, JSON.stringify(course), 'teacher');
    f.db
      .prepare('INSERT INTO organisations VALUES(?,?,0)')
      .run(org, 'Pilot School');
    f.db
      .prepare(
        'INSERT INTO organisation_branding(organisation_id,enabled,display_name,icon,revision) VALUES(?,1,?,?,3)',
      )
      .run(org, 'Pilot School', Buffer.from([1]));
    f.db
      .prepare('INSERT INTO organisation_classes VALUES(?,?,?,0)')
      .run(f.classId, org, 'teacher');
    const read = async (who) =>
      (
        await handleCalendar(
          new Request(
            origin + '/api/classes/calendar?from=2026-11-01&to=2026-12-01',
          ),
          f.env,
          f.users[who],
          helpers,
        )
      ).json();
    const result = await read('teacher'),
      event = result.events[0];
    assert.equal(event.organisation.name, 'Pilot School');
    assert.equal(
      event.organisation.iconUrl,
      `/api/organisation-branding/${org}/icon?v=3`,
    );
    assert.equal(event.classPalette.id, 'rose');
    for (const mode of ['month', 'agenda']) {
      const html = calendarMonthHTML({
        month: '2026-11',
        events: result.events,
        mode,
        zone: 'Asia/Bangkok',
      });
      assert.match(html, /data-calendar-palette=".*rose/);
      assert.ok(
        !html.includes('style="'),
        'calendar colours are applied through CSSOM under strict CSP',
      );
      assert.ok(html.includes(event.organisation.iconUrl));
      assert.match(html, /alt="Pilot School"/);
    }
    assert.equal((await read('otherTeacher')).events.length, 0);
    f.db.prepare('UPDATE organisation_branding SET enabled=0').run();
    assert.equal((await read('teacher')).events[0].organisation, null);
  } finally {
    f.db.close();
  }
});
test('family overview, class list and notebook receive a saved palette without private course notes', async () => {
  const f = await fixture();
  try {
    const { handleLessonFeedback } =
        await import('../cloudflare/lesson-feedback.mjs'),
      { handleEnrollment } = await import('../cloudflare/enrollment.mjs'),
      { defaults, generateLessons } = await import('../dist/course-model.mjs');
    const course = {
      ...defaults('Reading'),
      weeks: 1,
      classPalette: { id: 'cover', colors: ['#5c4688', '#c2b4dd', '#f4f0fb'] },
      teacherNotes: 'PRIVATE PLANNING',
    };
    course.lessons = generateLessons(course);
    f.db
      .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
      .run(f.classId, JSON.stringify(course), 'teacher');
    const overview = await (
      await handleLessonFeedback(
        new Request(
          origin + '/api/lesson-feedback/classes/' + f.classId + '/overview',
        ),
        f.env,
        f.users.student,
        helpers,
      )
    ).json();
    const notebook = await (await f.call('student', f.base)).json();
    const list = await (
      await handleEnrollment(
        new Request(origin + '/api/enrollment/mine'),
        f.env,
        f.users.student,
        helpers,
      )
    ).json();
    for (const value of [overview.course, notebook, list.classes[0]]) {
      assert.deepEqual(value.classPalette, course.classPalette);
      assert.ok(!JSON.stringify(value).includes('PRIVATE PLANNING'));
    }
    assert.equal((await f.call('otherTeacher', f.base)).status, 404);
  } finally {
    f.db.close();
  }
});
test('paired class themes keep readable text, distinct accents and saved legacy palettes', async () => {
  const { classPalettes, classPalette, cleanClassPalette } =
      await import('../dist/class-palettes.mjs'),
    { colourContrast } = await import('../dist/brand-palettes.mjs');
  const palettes = [
    ...classPalettes.map((p) => ({ id: p.id })),
    ...['#ffffff', '#000000', '#ff0000', '#ffff00', '#00ff00', '#0000ff'].map(
      (c) => ({ id: 'cover', colors: [c, c, c] }),
    ),
    null,
  ];
  for (const value of palettes) {
    const p = classPalette(value, 'class-test');
    for (const [ink, paper, min] of [
      [p.ink, p.surface, 7],
      [p.ink, p.calendar, 4.5],
      [p.onAccent, p.accent, 4.5],
      [p.secondaryInk, p.secondarySurface, 7],
      [p.darkInk, p.dark, 7],
      [p.darkInk, p.darkCalendar, 4.5],
      [p.darkOnAccent, p.darkAccent, 4.5],
      [p.darkSecondaryInk, p.darkSecondarySurface, 7],
    ])
      assert.ok(
        colourContrast(ink, paper) >= min,
        `${p.name}: ${ink} on ${paper}`,
      );
  }
  for (const id of ['mint', 'periwinkle', 'ocean', 'rose'])
    assert.deepEqual(cleanClassPalette({ id }), { id });
  const forest = classPalette({ id: 'forest-linen' }),
    rose = classPalette({ id: 'rosewater' });
  assert.notEqual(forest.dark, rose.dark);
  assert.notEqual(forest.accent, forest.secondary);
  assert.notEqual(rose.calendar, forest.calendar);
});
