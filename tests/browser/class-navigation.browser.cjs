const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

test('class navigation restores notebook context and stays visible down the Timeline', async () => {
  const { defaults, generateLessons } =
    await import('../../dist/course-model.mjs');
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  const classes = [
    { id: first, name: 'First class', membership: 'owner' },
    { id: second, name: 'Second class', membership: 'owner' },
  ];
  const course = {
    ...defaults('Fictional literature'),
    weeks: 1,
    startDate: '2026-11-02',
  };
  course.lessons = generateLessons(course);
  const now = Date.parse('2026-11-23T14:00:00Z');
  const timeline = {
    ...course,
    lessons: generateLessons({
      ...course,
      weeks: 10,
      startDate: '2026-12-01',
    }).map((lesson, index) => ({
      ...lesson,
      id: 'lesson-' + index,
      number: index + 1,
      startsAt: now + (index + 1) * 604800000,
      endsAt: now + (index + 1) * 604800000 + 3600000,
    })),
  };
  let userId = 'teacher-a',
    visibleClasses = classes;
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
    }),
    errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(8000);
  const base = process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788';
  await page.route(
    (url) => ['/teacher', '/notebooks'].includes(url.pathname),
    (route) =>
      route.fulfill({
        path: path.resolve(
          'dist',
          new URL(route.request().url()).pathname.slice(1) + '.html',
        ),
      }),
  );
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/classes')
      return route.fulfill({ json: { userId, classes: visibleClasses } });
    if (pathname === '/api/notebooks')
      return route.fulfill({
        json: {
          userId,
          role: 'teacher',
          classes: visibleClasses,
          notebooks: visibleClasses.map((c) => ({
            id: c.id + '.teacher',
            classId: c.id,
            className: c.name,
            learnerId: 'teacher',
            learnerName: 'Teacher notebook',
            teacherBook: true,
          })),
        },
      });
    if (pathname.startsWith('/api/notebooks/'))
      return route.fulfill({
        json: {
          userId,
          sections: [{ id: 'notes', title: 'Notes' }],
          pages: [],
        },
      });
    if (pathname.endsWith('/overview'))
      return route.fulfill({ json: { course, revision: 1, serverNow: now } });
    if (pathname.endsWith('/timeline'))
      return route.fulfill({
        json: { teacher: true, serverNow: now, course: timeline },
      });
    if (pathname.endsWith('/roster'))
      return route.fulfill({ json: { students: [] } });
    if (pathname.startsWith('/api/assignments/'))
      return route.fulfill({ json: { assignments: [], lessons: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
  const select = page.locator('#selected-class');
  async function expectClass(id, tab) {
    await page.waitForFunction(
      ({ id, tab }) =>
        document.querySelector('#selected-class')?.value === id &&
        document
          .querySelector('#class-tab-' + tab)
          ?.getAttribute('aria-selected') === 'true' &&
        !document.querySelector('#class-workspace')?.hidden,
      { id, tab },
    );
  }
  try {
    await page.goto(base + '/teacher?view=classes');
    await expectClass(first, 'dashboard');
    await select.selectOption(second);
    await page.getByRole('tab', { name: 'Students', exact: true }).click();
    await expectClass(second, 'students');

    await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
    await page.getByRole('button', { name: 'Classes', exact: true }).click();
    await expectClass(second, 'students');

    await page.getByRole('tab', { name: 'Notebooks', exact: true }).click();
    await page.waitForURL(
      (url) =>
        url.pathname === '/notebooks' &&
        url.searchParams.get('returnTab') === 'students',
    );
    const back = page
      .locator('.notebook-rail')
      .getByRole('link', { name: 'Back to class' });
    await back.waitFor();
    assert.equal(
      await back.getAttribute('href'),
      '/teacher?view=classes&class=' + second + '&tab=students',
    );
    await page.waitForFunction(
      () =>
        document.querySelector('#selected-book')?.textContent ===
        'Teacher notebook · Second class',
    );
    await page.locator('#notebook-chooser').click();
    await page.locator('#class-filter').selectOption(first);
    await page.waitForFunction(
      () =>
        document.querySelector('#selected-book')?.textContent ===
        'Teacher notebook · First class',
    );
    assert.equal(
      await back.getAttribute('href'),
      '/teacher?view=classes&class=' + second + '&tab=students',
    );
    await back.click();
    await expectClass(second, 'students');

    await page.goto(base + '/notebooks');
    await page.getByRole('link', { name: 'Classes', exact: true }).click();
    await expectClass(second, 'students');

    userId = 'teacher-b';
    await page.goto(base + '/teacher?view=classes');
    await expectClass(first, 'dashboard');
    userId = 'teacher-a';
    await page.goto(base + '/teacher?view=classes');
    await expectClass(second, 'students');
    await page.goto(
      base + '/teacher?view=classes&class=' + first + '&tab=timeline',
    );
    await expectClass(first, 'timeline');
    await page
      .locator('.timeline-lesson')
      .nth(9)
      .waitFor({ state: 'attached' });
    const sidebar = page.locator('.class-workspace-sidebar');
    await page.evaluate(() =>
      window.scrollTo({ top: 760, behavior: 'instant' }),
    );
    const pinned = await sidebar.boundingBox(),
      header = await page.locator('.workspace-header').boundingBox();
    assert.ok(pinned.y >= header.y + header.height);
    await page.evaluate(() =>
      window.scrollTo({ top: 1450, behavior: 'instant' }),
    );
    assert.ok(
      Math.abs((await sidebar.boundingBox()).y - pinned.y) < 2,
      'the sidebar stays in place as later lessons scroll by',
    );
    await page.setViewportSize({ width: 1440, height: 490 });
    assert.ok(
      await sidebar.evaluate((el) => el.scrollHeight > el.clientHeight),
      'the full menu is reachable in a short desktop window',
    );
    await sidebar.getByText('Class settings', { exact: true }).click();
    await sidebar
      .getByRole('button', { name: 'Class colours', exact: true })
      .waitFor();
    await page.waitForFunction(
      () =>
        document.querySelector('.class-settings-panel').getBoundingClientRect()
          .bottom < innerHeight,
    );

    await select.selectOption(second);
    await expectClass(second, 'dashboard');
    visibleClasses = [classes[0]];
    await page.goto(base + '/teacher?view=classes');
    await expectClass(first, 'dashboard');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
