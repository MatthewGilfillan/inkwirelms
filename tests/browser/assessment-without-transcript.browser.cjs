const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  http = require('node:http'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const { chromium } = require('playwright');
test('teacher records and publishes during-class observations without opening the transcript tool', async () => {
  const now = Date.parse('2026-11-12T10:30:00Z'),
    roster = [
      { id: 'a', name: 'Alice' },
      { id: 'b', name: 'Bob' },
    ],
    actions = [];
  let revision = 0,
    draft = null,
    published = null;
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/teacher-session.css"><link rel="stylesheet" href="/course-planner.css"></head><body><button id="open">Assess students</button><script type="module">import {createLessonFeedback} from '/lesson-feedback.js';const feedback=createLessonFeedback();document.querySelector('#open').onclick=e=>feedback.open('class','lesson',e.target);</script></body></html>`;
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === '/test.html') {
        res.setHeader('Content-Type', 'text/html');
        return res.end(html);
      }
      const file = path.resolve(
        'dist',
        '.' + new URL(req.url, 'http://local').pathname,
      );
      if (!file.startsWith(path.resolve('dist') + path.sep)) throw Error();
      res.setHeader(
        'Content-Type',
        file.endsWith('.js') || file.endsWith('.mjs')
          ? 'text/javascript'
          : file.endsWith('.css')
            ? 'text/css'
            : 'text/html',
      );
      res.end(await fs.readFile(file));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  const page = await browser.newPage({
      viewport: { width: 1280, height: 1000 },
    }),
    errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(6000);
  await page.clock.install({ time: now });
  await page.route('**/api/lesson-feedback/**', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      actions.push(body);
      assert.equal(body.fileData, undefined);
      assert.equal(body.filename, undefined);
      assert.ok(['save', 'publish-assessment'].includes(body.action));
      draft = body.draft;
      revision++;
      if (body.action === 'publish-assessment')
        published = {
          summary: '',
          homework: null,
          students: Object.fromEntries(
            draft.assessments.map((a) => [
              a.learnerId,
              {
                attendance: a.attendance,
                ratings: a.ratings,
                homeworkStatus: a.homeworkStatus,
                parentComment: a.parentNote,
                quote: null,
              },
            ]),
          ),
        };
    }
    await route.fulfill({
      json: {
        revision,
        draft,
        published,
        busy: false,
        roster,
        lesson: {
          title: 'A lesson in progress',
          homework: 'Read chapter two.',
        },
        startsAt: now - 30 * 60000,
        endsAt: now + 30 * 60000,
        serverNow: now,
        timeZone: 'Asia/Bangkok',
        courseRevision: 1,
        aiAvailable: false,
        nextQuizLesson: null,
      },
    });
  });
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/test.html');
    await page.locator('#open').click();
    await page.locator('[data-feedback-student=a]').waitFor();
    assert.equal(await page.locator('[data-feedback-save]').isEnabled(), true);
    assert.equal(
      await page.locator('[data-feedback-mode="transcript"]').isVisible(),
      false,
    );
    await page
      .locator('[data-feedback-student=a] [data-homework-status]')
      .selectOption('completed');
    await page
      .locator('[data-feedback-student=a]')
      .getByRole('radio', {
        name: 'Prepared for class: 4 out of 5',
        exact: true,
      })
      .check();
    await page
      .locator('[data-feedback-student=b] [data-attendance]')
      .selectOption('absent');
    await page.locator('[data-feedback-save]').click();
    await page
      .getByText(
        'Assessment draft saved. Students and parents cannot see this draft.',
        { exact: true },
      )
      .waitFor();
    assert.equal(actions[0].action, 'save');
    await page.locator('[data-feedback-publish-assessment]').click();
    await page
      .getByText('Published to the connected student and parent dashboards.', {
        exact: true,
      })
      .waitFor();
    assert.equal(actions[1].action, 'publish-assessment');
    assert.equal(actions[1].draft.assessments[0].ratings.learning, null);
    assert.equal(actions[1].draft.assessments[0].homeworkStatus, 'completed');
    assert.match(
      await page.locator('[data-feedback-preview]').innerText(),
      /Homework: Completed/,
    );
    assert.equal(
      await page
        .locator('[data-feedback-preview] .feedback-metric')
        .getByText('Not assessed', { exact: true })
        .count(),
      3,
    );
    assert.equal(await page.getByRole('tablist').count(), 0);
    assert.equal(await page.locator('#feedback-transcript').isVisible(), false);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page
        .locator('.lesson-feedback')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await page
      .locator('.lesson-feedback')
      .screenshot({ path: '/tmp/inkwire-assessment-no-transcript.png' });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
