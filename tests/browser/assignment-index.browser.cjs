const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { fixture } = require('../helpers/assignment-fixture.cjs');

test('assignment cards filter and open real work, and the creator keeps drafts private', async () => {
  const f = await fixture(),
    { defaults } = await import('../../dist/course-model.mjs');
  const course = {
    ...defaults('Fictional reading'),
    lessons: [
      { id: 'lesson-one', title: 'The opening', date: '2020-10-01' },
      { id: 'lesson-two', title: 'The turning point', date: '2020-10-08' },
      { id: 'lesson-three', title: 'The ending', date: '2034-10-15' },
    ],
  };
  f.db
    .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
    .run(f.classId, JSON.stringify(course), f.users.teacher.id);
  f.db
    .prepare(
      "INSERT INTO lesson_feedback(class_id,lesson_id,draft,published,updated_by,updated_at) VALUES(?,'lesson-one','{}','{}',?,0)",
    )
    .run(f.classId, f.users.teacher.id);
  const now = Date.now(),
    key = 'assignments/' + f.classId + '/index.json';
  const item = (title, type, lessonId, dueAt) => ({
    id: randomUUID(),
    title,
    type,
    lessonId,
    dueAt,
    state: 'active',
    assignedAt: now - 300000,
    revision: 2,
    instructions: 'Read the passage and use evidence.',
    recipients: [],
  });
  const recipient = (learnerId, status, startedAt) => ({
    learnerId,
    status,
    startedAt,
    workspacePages: [],
    attempts: [],
    reviewVersion: 0,
  });
  const review = item('Act 1 reading', 'reading', 'lesson-one', now - 60000);
  const submitted = recipient(f.learnerId, 'submitted', now - 180000);
  submitted.attempts = [
    { id: randomUUID(), submittedAt: now - 120000, pages: [], events: [] },
  ];
  review.recipients = [
    submitted,
    recipient(f.otherLearner, 'assigned', now - 100000),
  ];
  const upcoming = item(
    'Essay outline',
    'written',
    'lesson-two',
    now + 86400000,
  );
  upcoming.recipients = [recipient(f.learnerId, 'assigned', null)];
  const complete = item(
    'Opening response',
    'written',
    'lesson-one',
    now - 120000,
  );
  complete.recipients = [recipient(f.learnerId, 'reviewed', now - 180000)];
  const draft = {
    ...item('Teacher planning draft', 'written', 'lesson-two', null),
    state: 'draft',
  };
  await f.env.WORKSHEETS.put(
    key,
    JSON.stringify({ assignments: [review, upcoming, complete, draft] }),
  );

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
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.route('**/api/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    if (path.startsWith('/api/assignments/classes/')) {
      const result = await f.assignment(
        'teacher',
        path.slice('/api/assignments'.length) + url.search,
        request.postDataJSON() ?? undefined,
      );
      return route.fulfill({
        status: result.status,
        body: await result.text(),
        contentType: 'application/json',
      });
    }
    if (path === '/api/classes')
      return route.fulfill({
        json: {
          userId: f.users.teacher.id,
          classes: [
            {
              id: f.classId,
              name: 'Fictional reading',
              membership: 'owner',
              overviewRevision: 1,
            },
          ],
        },
      });
    if (path.endsWith('/overview'))
      return route.fulfill({ json: { course, revision: 1, serverNow: now } });
    if (path.endsWith('/roster'))
      return route.fulfill({ json: { students: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
  try {
    await page.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/teacher.html?view=classes&class=' +
        f.classId +
        '&tab=assignments',
    );
    const index = page.locator('.assignment-index'),
      cards = index.locator('.assignment-card');
    await cards.nth(3).waitFor();
    assert.equal(await cards.count(), 4);
    assert.equal(
      Math.round((await cards.nth(0).boundingBox()).y),
      Math.round((await cards.nth(1).boundingBox()).y),
    );
    assert.notEqual(
      (await cards.nth(0).boundingBox()).x,
      (await cards.nth(1).boundingBox()).x,
    );
    await index
      .getByRole('button', { name: 'To review (1)', exact: true })
      .click();
    assert.equal(await cards.count(), 1);
    await cards.first().getByText('Overdue', { exact: false }).waitFor();
    await cards
      .first()
      .getByRole('button', { name: '1 In progress', exact: true })
      .click();
    const modal = page.getByRole('dialog', { name: 'Assignment workspace' });
    await modal
      .getByRole('button', { name: 'In progress', exact: true, pressed: true })
      .waitFor();
    assert.equal(await modal.locator('[data-student]').count(), 1);
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await index
      .getByRole('button', { name: 'Upcoming (1)', exact: true })
      .click();
    await cards
      .first()
      .getByRole('button', { name: 'Essay outline', exact: true })
      .waitFor();
    await index
      .getByRole('button', { name: 'Completed (1)', exact: true })
      .click();
    await cards
      .first()
      .getByRole('button', { name: 'Opening response', exact: true })
      .waitFor();
    await index
      .getByRole('button', { name: 'Drafts (1)', exact: true })
      .click();
    await cards.first().getByText('No due date', { exact: true }).waitFor();
    assert.doesNotMatch(await cards.first().innerText(), /Due No due date/i);
    await index.getByRole('button', { name: 'All (4)', exact: true }).click();
    const search = index.getByRole('searchbox', { name: 'Search assignments' });
    await search.fill('turning point');
    assert.equal(await cards.count(), 2);
    await search.fill('');
    await page.screenshot({ path: '/tmp/inkwire-assignment-index.png' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(
      () => (document.documentElement.dataset.lmsTheme = 'dark'),
    );
    const colors = await cards.first().evaluate((el) => ({
      text: getComputedStyle(el.querySelector('button.assignment-title')).color,
      background: getComputedStyle(el).backgroundColor,
    }));
    const luminance = (color) =>
      color
        .match(/\d+/g)
        .slice(0, 3)
        .map((n) => Number(n) / 255)
        .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
        .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
    assert.ok(
      (luminance(colors.text) + 0.05) / (luminance(colors.background) + 0.05) >=
        4.5,
      JSON.stringify(colors),
    );
    await page.evaluate(
      () => (document.documentElement.dataset.lmsTheme = 'light'),
    );

    await index.getByRole('button', { name: 'New assignment' }).click();
    await modal
      .getByRole('heading', { name: 'New assignment', exact: true })
      .waitFor();
    assert.equal(
      await modal.getByLabel('Linked lesson').inputValue(),
      'lesson-one',
    );
    const drawer = await modal.boundingBox();
    assert.equal(Math.round(drawer.x + drawer.width), 1440);
    await modal.getByRole('radio', { name: /Reading Set reading/ }).check();
    await modal.getByLabel('Title', { exact: true }).fill('Finish Act 2');
    await modal
      .getByLabel('Instructions', { exact: true })
      .fill('Read the final scene.');
    await modal.getByLabel('Linked lesson').selectOption('lesson-two');
    assert.equal(
      await modal.locator('#assignment-lesson-hint').isVisible(),
      false,
    );
    await page.screenshot({ path: '/tmp/inkwire-assignment-creator.png' });
    await modal
      .getByRole('button', { name: 'Save draft', exact: true })
      .click();
    await modal.getByText('Draft saved.', { exact: true }).waitFor();
    const saved = (
      await (await f.assignment('teacher', '/classes/' + f.classId)).json()
    ).assignments.find((a) => a.title === 'Finish Act 2');
    assert.equal(saved.type, 'reading');
    assert.equal(saved.lessonId, 'lesson-two');
    assert.equal(saved.state, 'draft');
    assert.equal(saved.counts.total, 0);
    assert.equal(
      (
        await (await f.assignment('parent', '/classes/' + f.classId)).json()
      ).assignments.some((a) => a.id === saved.id),
      false,
    );
    await modal
      .getByRole('button', { name: 'Choose students & assign', exact: true })
      .click();
    await modal
      .getByRole('checkbox', { name: 'Select all students', exact: true })
      .uncheck();
    await modal.locator('[name=learners]').first().check();
    await modal
      .getByRole('button', { name: 'Assign to selected students', exact: true })
      .click();
    await modal.waitFor({ state: 'hidden' });
    await index
      .getByRole('button', { name: 'Finish Act 2', exact: true })
      .waitFor();
    const published = await (
      await f.assignment('teacher', '/classes/' + f.classId + '/' + saved.id)
    ).json();
    assert.equal(published.assignment.state, 'active');
    assert.equal(published.recipients.length, 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
