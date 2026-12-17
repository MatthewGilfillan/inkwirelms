const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixture, users, cid } = require('../helpers/quiz-fixture.cjs');
test('Google Forms → review → private draft → editor → game and flashcards preview → assignment', async () => {
  const f = await fixture(),
    errors = [];
  let reads = 0,
    formFail = false;
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1100 },
  });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient(opts) {
            window.__scope = opts.scope;
            return {
              requestAccessToken() {
                opts.callback({
                  access_token: 'test-only-never-persist',
                  scope: opts.scope,
                });
              },
            };
          },
          hasGrantedAllScopes() {
            return true;
          },
        },
      },
    };
  });
  await page.route('https://forms.googleapis.com/**', async (route) => {
    reads++;
    assert.equal(route.request().method(), 'GET');
    assert.ok(!route.request().url().includes('responses'));
    if (formFail)
      return route.fulfill({ status: 403, json: { error: 'access denied' } });
    return route.fulfill({
      json: {
        info: { title: 'Poetry · language & meaning' },
        items: [
          {
            title: 'Which term describes language that appeals to the senses?',
            questionItem: {
              question: {
                choiceQuestion: {
                  type: 'RADIO',
                  options: [
                    { value: 'Imagery' },
                    { value: 'Irony' },
                    { value: 'Alliteration' },
                    { value: 'Enjambment' },
                  ],
                },
                grading: {
                  pointValue: 1,
                  correctAnswers: { answers: [{ value: 'Imagery' }] },
                  whenRight: { text: 'Imagery creates a sensory impression.' },
                },
              },
            },
          },
          {
            title:
              'Which term describes a contrast between expectation and reality?',
            questionItem: {
              question: {
                choiceQuestion: {
                  type: 'DROP_DOWN',
                  options: [{ value: 'Imagery' }, { value: 'Irony' }],
                },
              },
            },
          },
          {
            title: 'Write a paragraph',
            questionItem: { question: { textQuestion: { paragraph: true } } },
          },
        ],
      },
    });
  });
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      p = new URL(req.url()).pathname;
    if (p === '/api/drive-config')
      return route.fulfill({ json: { clientId: 'test-client' } });
    if (p.startsWith('/api/course-resources/'))
      return route.fulfill({ json: { available: false, resources: [] } });
    if (p.startsWith('/api/lesson-quizzes/')) {
      const response = await f.request(
        users.t,
        req.method() === 'POST' ? req.postDataJSON() : undefined,
        p.split('/').at(-1),
      );
      return route.fulfill({
        status: response.status,
        json: await response.json(),
      });
    }
    if (p.startsWith('/api/lesson-feedback/')) {
      const response = await f.timeline();
      return route.fulfill({
        status: response.status,
        json: await response.json(),
      });
    }
    if (p === '/api/classes')
      return route.fulfill({
        json: {
          classes: [
            {
              id: cid,
              name: 'Poetry workshop',
              membership: 'owner',
              overviewRevision: 1,
            },
          ],
        },
      });
    if (p.endsWith('/roster')) return route.fulfill({ json: { students: [] } });
    return route.fulfill({ status: 404, json: { message: 'Not found' } });
  });
  try {
    await page.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/teacher.html?view=classes',
    );
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
    await page
      .getByRole('button', { name: 'Set up quiz', exact: true })
      .first()
      .click();
    async function fillsWindow() {
      assert.equal(
        await page.locator('.quiz-studio-dialog').evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.x === 0 &&
            r.y === 0 &&
            Math.abs(r.width - innerWidth) < 1 &&
            Math.abs(r.height - innerHeight) < 1
          );
        }),
        true,
        'teacher quiz editor fills the viewport',
      );
    }
    await fillsWindow();
    await page.setViewportSize({ width: 1512, height: 860 });
    await fillsWindow();
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.locator('[data-source=forms]').click();
    await page.locator('[data-forms-link]').fill('https://forms.gle/short');
    await page.locator('[data-forms-connect]').click();
    await page
      .locator('[data-forms-status]')
      .getByText(/owner or editor/)
      .waitFor();
    assert.equal(reads, 0);
    await page
      .locator('[data-forms-link]')
      .fill('https://docs.google.com/forms/d/fixture/edit');
    formFail = true;
    await page.locator('[data-forms-connect]').click();
    await page
      .locator('[data-forms-status]')
      .getByText(/could not read/)
      .waitFor();
    formFail = false;
    await page.locator('[data-forms-connect]').click();
    await page
      .getByText(
        '2 importable of 3 question items. Unsupported items are listed below.',
        { exact: true },
      )
      .waitFor();
    assert.equal(
      await page.locator('[data-forms-question]:disabled').count(),
      1,
    );
    assert.equal(
      await page.evaluate(() => window.__scope),
      'https://www.googleapis.com/auth/forms.body.readonly',
    );
    await page.locator('[data-forms-use]').click();
    assert.equal(await page.locator('[data-question-prompt]').count(), 2);
    assert.equal(
      await page.locator('[data-question-correct]').nth(1).inputValue(),
      '-1',
    );
    await page.locator('[data-save-draft]').click();
    await page
      .getByText(
        'Draft saved privately. Students cannot see it until you assign it.',
        { exact: true },
      )
      .waitFor();
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM lesson_quizzes').get().n,
      0,
    );
    await page
      .getByRole('button', { name: 'Close pre-lesson quiz', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Review AI draft', exact: true })
      .click();
    await page.locator('[data-assign]').click();
    await page
      .locator('[data-quiz-error]')
      .getByText(/correct answer/)
      .waitFor();
    await page.locator('[data-question-correct]').nth(1).selectOption('1');
    await page.locator('[data-mode=review]').click();
    assert.equal(await page.locator('.is-correct').count(), 2);
    await page.locator('[data-show-answers]').uncheck();
    assert.equal(await page.locator('.is-correct').count(), 0);
    await page.locator('[data-mode=edit]').click();
    await page.screenshot({ path: '/tmp/inkwire-quiz-studio-desktop.png' });
    await page.locator('[data-mode=play]').click();
    const soundtrack = await page
      .locator('audio[data-quiz-music]')
      .elementHandle();
    assert.equal(
      await soundtrack.evaluate((el) => el.paused),
      true,
      'music waits for the user',
    );
    await page.locator('[data-music]').click();
    await page.waitForFunction(
      () =>
        document.querySelector('audio[data-quiz-music]')?.currentTime > 0.05,
    );
    assert.equal(
      await page.locator('[data-music]').getAttribute('aria-pressed'),
      'true',
    );
    const audioInfo = await soundtrack.evaluate((el) => ({
      loop: el.loop,
      volume: el.volume,
      duration: el.duration,
      src: el.currentSrc,
    }));
    assert.equal(audioInfo.loop, true);
    assert.equal(audioInfo.volume, 0.2);
    assert.ok(audioInfo.duration > 22 && audioInfo.duration < 24);
    assert.match(audioInfo.src, /quiz-lofi-chill\.mp3$/);
    await page.locator('[data-music-volume]').focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    assert.equal(await soundtrack.evaluate((el) => el.volume), 0.05);
    assert.equal(
      await page.locator('[data-music-volume-value]').innerText(),
      '5%',
    );
    await page.locator('[data-music]').click();
    assert.equal(await soundtrack.evaluate((el) => el.paused), true);
    await page.locator('[data-sounds]').click();
    await page.locator('[data-motion]').click();
    await page.locator('[data-pace]').selectOption('30');
    await page.screenshot({ path: '/tmp/inkwire-quiz-game-desktop.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page
        .locator('dialog.lesson-quiz')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await page.locator('[data-quiz-play]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/inkwire-quiz-game-mobile.png' });
    await fillsWindow();
    assert.equal(
      await page
        .locator('.quiz-studio-dialog .teacher-close')
        .evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom < innerHeight;
        }),
      true,
      'close stays reachable while scrolling',
    );
    await page.locator('[data-answer="0"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-submit-answer]').click();
    await page.locator('[data-next]').click();
    await page.locator('[data-answer="1"]').click();
    await page.locator('[data-submit-answer]').click();
    await page.locator('[data-next]').click();
    await page.getByText('Preview complete', { exact: true }).waitFor();
    assert.equal(await page.locator('.quiz-game-score').innerText(), '2 / 2');
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_attempts').get().n,
      0,
    );
    await page.locator('[data-mode=flashcards]').click();
    assert.equal(await soundtrack.evaluate((el) => el.paused), true);
    assert.equal(await page.locator('audio[data-quiz-music]').count(), 0);
    await page.locator('[data-flip]').click();
    assert.match(await page.locator('[data-flip]').innerText(), /Imagery/);
    await page.locator('[data-card-again]').click();
    await page.locator('[data-flip]').click();
    await page.locator('[data-card-known]').click();
    await page
      .getByRole('button', { name: 'Practise again', exact: true })
      .click();
    await page.locator('[data-flip]').click();
    assert.match(await page.locator('[data-flip]').innerText(), /Imagery/);
    await page.locator('[data-mode=edit]').click();
    await page.screenshot({ path: '/tmp/inkwire-quiz-studio-mobile.png' });
    assert.equal(
      await page
        .locator('dialog.lesson-quiz')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await page.locator('[data-assign]').click();
    await page
      .getByText('Quiz assigned to this lesson.', { exact: true })
      .waitFor();
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM lesson_quizzes').get().n,
      1,
    );
    assert.equal(f.db.prepare('SELECT count(*) n FROM quiz_drafts').get().n, 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
