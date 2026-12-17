const { openPlanner } = require('../helpers/browser-actions.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const first = '11111111-1111-4111-8111-111111111111',
  second = '22222222-2222-4222-8222-222222222222';
test('the class dashboard shows the selected class and links to homework and lesson plans while preserving planner drafts', async () => {
  const { defaults, generateLessons } =
    await import('../../dist/course-model.mjs');
  const { projectCalendar } = await import('../../dist/calendar-model.mjs');
  const course = {
    ...defaults('Literature & essays'),
    weeks: 2,
    startDate: '2026-11-03',
  };
  course.lessons = generateLessons(course);
  course.lessons[1].goal = '';
  const suggestedGoal =
    'Support an interpretation with a detail from the text.';
  const classes = [
    {
      id: first,
      name: 'Literature & essays',
      membership: 'owner',
      course,
      revision: 1,
    },
    {
      id: second,
      name: 'Summer literature',
      membership: 'teacher',
      course: { ...course, title: 'Summer literature', lessons: [] },
      revision: 1,
    },
  ];
  const students = [
    {
      id: 'a',
      name: 'Alice Example',
      connected: true,
      parents: [{ id: 'p', name: 'Parent Example' }],
      courses: [{ id: first, name: 'Literature & essays' }],
      attendance: { present: 3, absent: 1, recorded: 4, rate: 75 },
    },
    {
      id: 'b',
      name: 'Ben Example',
      connected: false,
      parents: [],
      demoParent: true,
      attendance: { recorded: 0, rate: null },
    },
  ];
  const now = Date.UTC(2026, 10, 2, 6);
  const reading = {
    id: 'reading',
    state: 'active',
    type: 'reading',
    title: 'Reading reflection',
    className: classes[0].name,
    dueAt: now,
    counts: {
      total: 2,
      submitted: 2,
      reviewed: 1,
      outstanding: 0,
      unmarked: 1,
    },
  };
  const alreadyReviewed = {
    ...reading,
    id: 'closed',
    title: 'Finished reading',
    counts: { ...reading.counts, reviewed: 2, unmarked: 0 },
  };
  const privateDraft = {
    ...reading,
    id: 'draft',
    title: 'Private draft',
    state: 'draft',
  };
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    }),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()),
      p = url.pathname;
    if (p === '/api/classes') return route.fulfill({ json: { classes } });
    if (p === '/api/enrollment/learners')
      return route.fulfill({ json: { learners: [] } });
    if (p.endsWith('/roster'))
      return route.fulfill({
        json: { students: p.includes(first) ? students : [] },
      });
    if (p === '/api/classes/calendar')
      return route.fulfill({
        json: projectCalendar(
          classes,
          url.searchParams.get('from'),
          url.searchParams.get('to'),
          url.searchParams.get('timeZone'),
        ),
      });
    if (p.endsWith('/timeline'))
      return route.fulfill({
        json: {
          teacher: true,
          serverNow: Date.now(),
          className: 'Literature & essays',
          course: {
            ...course,
            lessons: course.lessons.map((l, i) => ({
              ...l,
              id: 'legacy-' + (i + 1),
              number: i + 1,
              endsAt: Date.now() + 86400000,
              report: null,
              ...(i === 1
                ? { goal: suggestedGoal, goalFromTranscript: true }
                : {}),
            })),
          },
        },
      });
    if (p.endsWith('/overview'))
      return route.fulfill({
        json: {
          course: classes.find((c) => p.includes(c.id)).course,
          revision: 1,
          serverNow: now,
        },
      });
    if (p === '/api/assignments/classes/' + first)
      return route.fulfill({
        json: { assignments: [reading, alreadyReviewed, privateDraft] },
      });
    if (p === '/api/assignments/classes/' + second)
      return route.fulfill({ json: { assignments: [] } });
    if (p === '/api/assignments/classes/' + first + '/reading')
      return route.fulfill({
        json: {
          assignment: reading,
          recipients: [
            {
              learnerId: 'a',
              name: 'Alice Example',
              status: 'submitted',
              attempts: [],
            },
          ],
        },
      });
    if (p.endsWith('/planning-assistant'))
      return route.fulfill({ json: { available: false } });
    return route.fulfill({ status: 404, json: {} });
  });
  try {
    await page.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/teacher.html?view=classes',
    );
    await page
      .getByRole('tab', { name: 'Class dashboard', exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole('tab', { name: 'Class dashboard', exact: true })
        .getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      await page.getByRole('tab').first().innerText(),
      'Class dashboard',
    );
    const menu = page.getByRole('tablist', { name: 'Class workspace' });
    const settings = page.locator('#selected-class-settings');
    const gear = settings.locator('summary');
    const colours = settings.getByRole('button', {
      name: 'Class colours',
      exact: true,
    });
    const dashboard = page.locator('#class-panel-dashboard');
    const overview = page.locator('#class-panel-overview');
    assert.equal(await menu.getAttribute('aria-orientation'), 'vertical');
    assert.equal(
      await menu.getByRole('tab').nth(1).innerText(),
      'Course overview',
    );
    assert.equal(await overview.isVisible(), false);
    const menuRect = await menu.boundingBox(),
      dashboardRect = await dashboard.boundingBox();
    assert.ok(
      menuRect.x + menuRect.width < dashboardRect.x,
      'The desktop menu sits to the left of the content',
    );
    const gearRect = await gear.boundingBox();
    assert.ok(
      gearRect.y >= menuRect.y + menuRect.height,
      'Class settings sits below the sidebar tabs',
    );
    assert.equal(await gear.locator('svg').count(), 1);
    assert.equal(await colours.isVisible(), false);
    await gear.press('Enter');
    assert.equal(await colours.isVisible(), true);
    assert.equal(
      await settings
        .getByRole('button', { name: 'Create teacher invite' })
        .isVisible(),
      true,
    );
    await colours.press('Escape');
    assert.equal(await colours.isVisible(), false);
    assert.equal(
      await gear.evaluate((element) => document.activeElement === element),
      true,
    );
    const next = dashboard.getByRole('region', { name: 'Next class' });
    await next.getByText(course.lessons[0].title, { exact: true }).waitFor();
    await next.getByText(/Tomorrow,/).waitFor();
    const attendance = dashboard.getByRole('region', {
      name: 'Students and attendance',
    });
    await attendance.getByText('75%', { exact: true }).waitFor();
    assert.match(await attendance.innerText(), /3\/4/);
    await attendance.getByText('Not recorded yet', { exact: true }).waitFor();
    const homework = dashboard.getByRole('region', {
      name: 'Homework to check',
    });
    const markHomework = homework.getByRole('button', {
      name: /Reading reflection.*1 submission to check/,
    });
    await markHomework.waitFor();
    assert.equal(await homework.getByRole('listitem').count(), 1);
    await page
      .locator('#class-workspace')
      .screenshot({ path: '/tmp/inkwire-class-dashboard.png' });
    await markHomework.click();
    await page
      .getByRole('dialog', { name: 'Assignment workspace' })
      .getByRole('heading', { name: 'Reading reflection' })
      .waitFor();
    await page
      .getByRole('dialog', { name: 'Assignment workspace' })
      .getByRole('button', { name: 'Close', exact: true })
      .click();
    await page
      .getByRole('tab', { name: 'Class dashboard', exact: true })
      .click();
    await dashboard
      .getByRole('button', { name: 'Add student', exact: true })
      .click();
    const addStudent = page.getByRole('dialog', {
      name: 'Add a student',
      exact: true,
    });
    await addStudent.waitFor();
    await addStudent
      .getByRole('button', { name: 'Close', exact: true })
      .click();
    await page
      .getByRole('tab', { name: 'Class dashboard', exact: true })
      .click();
    await next.getByRole('button', { name: 'Open lesson plan' }).click();
    await page.locator('#course-form').waitFor({ state: 'visible' });
    assert.equal(
      await page
        .getByRole('tab', { name: 'Course overview', exact: true })
        .getAttribute('aria-selected'),
      'true',
    );
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
    const transcriptGoals = page.locator(
      '.timeline-lesson[data-lesson-id="legacy-2"] .timeline-goals',
    );
    await transcriptGoals.getByText(suggestedGoal, { exact: true }).waitFor();
    await transcriptGoals
      .getByRole('button', { name: 'Edit learning goals' })
      .click();
    const goalField = page.locator('#lesson-1-goal');
    await goalField.waitFor();
    assert.equal(
      await goalField.evaluate((el) => el === document.activeElement),
      true,
    );
    assert.equal(await goalField.inputValue(), suggestedGoal);
    await page.getByRole('tab', { name: 'Students', exact: true }).click();
    await page.getByRole('rowheader', { name: 'Alice Example' }).waitFor();
    assert.match(await page.locator('.student-table').innerText(), /75%/);
    assert.match(
      await page.locator('.student-table').innerText(),
      /3 \/ 4 recorded lessons/,
    );
    assert.match(
      await page.locator('[data-student-row="b"]').innerText(),
      /Not recorded yet/,
    );
    assert.match(
      await page.locator('[data-student-row="b"]').innerText(),
      /Not linked/,
    );
    assert.match(
      await page.locator('[data-student-row="a"]').innerText(),
      /Not tracked yet/,
    );
    await page.locator('#student-search').fill('ben');
    assert.equal(await page.locator('tbody tr').count(), 1);
    await page.locator('#student-search').fill('');
    await page.screenshot({
      path: '/tmp/inkwire-students-tab.png',
      fullPage: true,
    });
    await page
      .getByRole('tab', { name: 'Course overview', exact: true })
      .click();
    await openPlanner(page);
    await page.locator('#course-title').fill('My unsaved course draft');
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
    await page.locator('.timeline-lesson').first().waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await page.locator('#class-panel-timeline').isVisible(), true);
    await page.screenshot({
      path: '/tmp/inkwire-timeline-tab.png',
      fullPage: true,
    });
    await page
      .getByRole('tab', { name: 'Course overview', exact: true })
      .click();
    assert.equal(
      await page.locator('#course-title').inputValue(),
      'My unsaved course draft',
    );
    page.once('dialog', (d) => d.dismiss());
    await page.locator('#selected-class').selectOption(second);
    assert.equal(await page.locator('#selected-class').inputValue(), first);
    page.once('dialog', (d) => d.accept());
    await page.locator('#selected-class').selectOption(second);
    await page.getByRole('tab', { name: 'Students', exact: true }).click();
    await page.getByText('No students yet.', { exact: false }).waitFor();
    await gear.click();
    assert.equal(await colours.isVisible(), true);
    assert.equal(
      await settings
        .getByRole('button', { name: 'Create teacher invite' })
        .count(),
      0,
    );
    assert.equal(
      await settings.getByRole('button', { name: 'Delete class' }).count(),
      0,
    );
    await page
      .getByRole('tab', { name: 'Class dashboard', exact: true })
      .click();
    assert.equal(await colours.isVisible(), false);
    await dashboard
      .getByText('No upcoming class scheduled', { exact: true })
      .waitFor();
    await dashboard
      .getByText('No students enrolled yet.', { exact: true })
      .waitFor();
    await dashboard
      .getByText('No submissions waiting for review.', { exact: true })
      .waitFor();
    await page.locator('#selected-class').selectOption(first);
    await openPlanner(page);
    assert.equal(
      await page.locator('#course-title').inputValue(),
      'Literature & essays',
    );
    await page.getByRole('tab', { name: 'Calendar', exact: true }).click();
    await page
      .locator('#class-panel-calendar [data-cal=month]')
      .fill('2026-11');
    await page
      .locator('#class-panel-calendar .calendar-event')
      .first()
      .waitFor();
    assert.equal(
      await page.locator('#class-panel-calendar .calendar-event').count(),
      2,
    );
    assert.ok(
      !(await page.locator('#class-panel-calendar').innerText()).includes(
        'Summer literature',
      ),
    );
    await page.locator('#class-panel-calendar .calendar-event').first().click();
    assert.equal(
      await page
        .getByRole('tab', { name: 'Course overview', exact: true })
        .getAttribute('aria-selected'),
      'true',
    );
    await page.getByRole('tab', { name: 'Students', exact: true }).click();
    await page.locator('#class-panel-students').waitFor({ state: 'visible' });
    await page.locator('.student-table-scroll').waitFor({ state: 'visible' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page.locator('#selected-roster[aria-busy=false]').waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector('.student-table-scroll');
      return el && el.clientWidth > 0 && el.scrollWidth > el.clientWidth;
    });
    await page.screenshot({
      path: '/tmp/inkwire-students-tab-mobile.png',
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    const studentTab = page.getByRole('tab', { name: 'Students', exact: true });
    const dashboardTab = page.getByRole('tab', {
      name: 'Class dashboard',
      exact: true,
    });
    await studentTab.focus();
    await page.keyboard.press('ArrowUp');
    assert.equal(
      await menu
        .getByRole('tab', { name: 'Course overview', exact: true })
        .evaluate((el) => document.activeElement === el),
      true,
    );
    await page.keyboard.press('ArrowUp');
    assert.equal(
      await dashboardTab.evaluate((el) => document.activeElement === el),
      true,
    );
    assert.equal(await studentTab.getAttribute('aria-selected'), 'true');
    await page.keyboard.press('Enter');
    assert.equal(await dashboardTab.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.deepEqual(
      await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
        return ids.filter((id, i) => ids.indexOf(id) !== i);
      }),
      [],
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
