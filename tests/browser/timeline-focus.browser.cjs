const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { chromium } = require('playwright');
const { fixture, origin } = require('../helpers/assignment-fixture.cjs');
test('timeline shows every lesson, opens at last taught, and preserves class identity and semantic status', async () => {
  const f = await fixture(),
    { handleLessonFeedback } =
      await import('../../cloudflare/lesson-feedback.mjs'),
    { defaults, generateLessons } = await import('../../dist/course-model.mjs');
  const course = {
    ...defaults('Reading'),
    weeks: 2,
    lessonsPerWeek: 2,
    startDate: '2020-01-03',
    classPalette: { id: 'ocean' },
    billingMode: 'packs',
  };
  course.lessons = generateLessons(course);
  course.lessons.forEach((l, i) =>
    Object.assign(l, {
      id: 'focus-' + i,
      date: ['2020-01-03', '2020-01-04', '2035-01-05', '2035-01-06'][i],
    }),
  );
  f.db
    .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
    .run(f.classId, JSON.stringify(course), 'teacher');
  await f.env.WORKSHEETS.put(
    `lesson-sessions/${f.classId}/focus-1.json`,
    JSON.stringify({
      phase: 'ended',
      revision: 2,
      startedAt: 100,
      endedAt: 200,
    }),
  );
  const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
        ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
        : {}),
    }),
    page = await browser.newPage({ viewport: { width: 1440, height: 1100 } }),
    errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url()),
        response = url.pathname.startsWith('/api/lesson-feedback/')
          ? await handleLessonFeedback(
              new Request(origin + url.pathname + url.search),
              f.env,
              f.users.teacher,
              {
                json: (v, s = 200) => Response.json(v, { status: s }),
                fail: (message, s = 400) =>
                  Response.json({ message }, { status: s }),
              },
            )
          : Response.json({ assignments: [], pages: [] });
      await route.fulfill({
        status: response.status,
        body: await response.text(),
      });
    });
    await page.route('**/timeline-focus-test.html', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8"><script src="/lms-theme.js"></script><link rel="stylesheet" href="/accounts.css"><link rel="stylesheet" href="/teacher-session.css"><link rel="stylesheet" href="/lms-skin.css"><link rel="stylesheet" href="/lms-theme.css"><link rel="stylesheet" href="/workspace-finish.css"><link rel="stylesheet" href="/timeline.css"><link rel="stylesheet" href="/class-theme.css"><body data-lms-skin data-account-page><main id="class-workspace"><div id="timeline"></div></main><script type="module">import {createMemberCourse} from '/member-course.js';createMemberCourse({teacher:true,root:document.querySelector('#timeline')}).open('${f.classId}');</script>`,
      }),
    );
    await page.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://localhost:8788') +
        '/timeline-focus-test.html',
    );
    await page.getByText('Last taught lesson', { exact: true }).waitFor();
    assert.equal(await page.locator('.timeline-lesson:visible').count(), 4);
    assert.equal(
      await page
        .getByRole('button', { name: 'Show all lessons', exact: true })
        .count(),
      0,
    );
    assert.equal(
      await page
        .locator(
          '[data-timeline-kind]:visible,[data-timeline-person]:visible,#teacher-timeline-title:visible,.timeline-description,.timeline-schedule',
        )
        .count(),
      0,
      'the selected class and Timeline tab already identify this view',
    );
    assert.equal(
      await page
        .getByRole('button', { name: 'Refresh timeline', exact: true })
        .count(),
      1,
    );
    assert.ok(
      await page
        .locator('.timeline-title h3[title^="Time zone:"]')
        .first()
        .getAttribute('title'),
      'time zone stays available on lesson times',
    );
    const taught = page.locator('[data-lesson-id="focus-1"]'),
      upcoming = page.locator('[data-lesson-id="focus-2"]');
    assert.equal(await taught.getAttribute('data-timeline-tone'), 'past');
    assert.equal(await upcoming.getAttribute('data-timeline-tone'), 'upcoming');
    assert.equal(
      await taught.getByText('Class billing', { exact: true }).count(),
      0,
    );
    await page.waitForFunction(
      () =>
        Math.abs(
          document
            .querySelector('[data-lesson-id="focus-1"]')
            .getBoundingClientRect().top - 16,
        ) < 2,
    );
    assert.equal(
      await taught.evaluate((el) =>
        getComputedStyle(el).getPropertyValue('--class-accent').trim(),
      ),
      '#2366a1',
    );
    assert.notEqual(
      await taught
        .locator('[data-lesson-status]')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      await upcoming
        .locator('[data-lesson-status]')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await page
      .getByRole('button', { name: 'Refresh timeline', exact: true })
      .click();
    await page
      .getByText('Loading course timeline…', { exact: true })
      .waitFor({ state: 'hidden' });
    assert.ok(
      (await taught.evaluate((el) => el.getBoundingClientRect().top)) > 100,
      'refresh must not jump back to last taught',
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    const colour = await taught
      .locator('.timeline-number')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(colour, 'rgb(35, 102, 161)');
    await page.evaluate(
      () => (document.documentElement.dataset.lmsTheme = 'dark'),
    );
    await page.waitForTimeout(350);
    assert.notEqual(
      await taught
        .locator('.timeline-number')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      colour,
    );
    assert.notEqual(
      await taught
        .locator('.timeline-goals')
        .evaluate((el) => getComputedStyle(el).borderLeftColor),
      'rgb(129, 189, 170)',
      'Dark learning-goal accent uses the class palette',
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
