const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { readFileSync, mkdirSync } = require('node:fs');
const { fixture, users, cid } = require('../helpers/quiz-fixture.cjs');
const styles = [
  ...readFileSync('dist/teacher.html', 'utf8').matchAll(
    /<link rel="stylesheet"[^>]*>/g,
  ),
]
  .map((m) => m[0])
  .join('');
const artifact = 'artifacts/quiz-polls-20261119';
mkdirSync(artifact, { recursive: true });

async function readable(page, label) {
  const failures = await page.locator('.lesson-quiz').evaluate((root) => {
    const parse = (s) => (s.match(/[\d.]+/g) || []).map(Number),
      over = (a, b) => {
        const alpha = a[3] ?? 1;
        return a
          .slice(0, 3)
          .map((v, i) => v * alpha + b[i] * (1 - alpha))
          .concat(1);
      },
      lum = (a) =>
        a
          .slice(0, 3)
          .map((v) => {
            v /= 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          })
          .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    return [...root.querySelectorAll('*')]
      .filter(
        (el) =>
          el.getClientRects().length &&
          getComputedStyle(el).visibility === 'visible' &&
          ([...el.childNodes].some(
            (n) => n.nodeType === 3 && n.textContent.trim(),
          ) ||
            el.matches(
              'input:not([type=checkbox],[type=radio],[type=range]),textarea,select',
            )),
      )
      .filter((el) => !el.matches('option,svg *,style'))
      .flatMap((el) => {
        let bg = [255, 255, 255, 1];
        const parents = [];
        for (let e = el; e; e = e.parentElement) parents.unshift(e);
        for (const e of parents) {
          const c = parse(getComputedStyle(e).backgroundColor);
          if (c.length) bg = over(c, bg);
        }
        const style = getComputedStyle(el),
          fg = over(parse(style.color), bg),
          ratio =
            (Math.max(lum(bg), lum(fg)) + 0.05) /
            (Math.min(lum(bg), lum(fg)) + 0.05);
        return ratio < 4.49
          ? [
              {
                text: (el.innerText || el.value || el.tagName).slice(0, 70),
                selector: el.className,
                fg: style.color,
                bg,
                ratio,
              },
            ]
          : [];
      });
  });
  assert.deepEqual(failures, [], label + ' text contrast');
}

test('teachers author polls, students vote, and shared totals remain separate from quiz scores', async () => {
  const f = await fixture(),
    errors = [];
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  async function setup(user, lesson = 'legacy-1') {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/__quiz_harness', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head>${styles}<style>*{animation:none!important;transition:none!important}</style></head><body data-lms-skin></body></html>`,
      }),
    );
    await page.route('**/api/**', async (route) => {
      const req = route.request(),
        p = new URL(req.url()).pathname;
      if (p.startsWith('/api/lesson-quizzes/')) {
        const res = await f.request(
          user,
          req.method() === 'POST' ? req.postDataJSON() : undefined,
          p.split('/').at(-1),
        );
        return route.fulfill({ status: res.status, json: await res.json() });
      }
      if (p.startsWith('/api/course-resources/'))
        return route.fulfill({ json: { available: false, resources: [] } });
      if (p === '/api/drive-config')
        return route.fulfill({ json: { clientId: null } });
      return route.fulfill({ json: {} });
    });
    await page.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/__quiz_harness',
    );
    await page.evaluate(
      async ({ id, lesson }) => {
        const { createLessonQuiz } = await import('/lesson-quiz.js');
        window.testQuiz = createLessonQuiz();
        await window.testQuiz.open(id, lesson);
      },
      { id: cid, lesson },
    );
    await page.waitForFunction(
      () => document.querySelector('link[data-quiz-styles]')?.sheet,
    );
    return page;
  }
  async function refresh(page) {
    await page.bringToFront();
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
  }
  async function reopen(page, lesson = 'legacy-1') {
    await page.getByRole('button', { name: 'Close pre-lesson quiz' }).click();
    await page.locator('.lesson-quiz').waitFor({ state: 'hidden' });
    await page.evaluate(
      async ({ id, lesson }) => window.testQuiz.open(id, lesson),
      { id: cid, lesson },
    );
  }
  try {
    const teacher = await setup(users.t);
    await teacher.locator('#quiz-title').fill('Reading together');
    await teacher
      .locator('[data-question-prompt]')
      .fill('Who tells the story?');
    await teacher
      .locator('[data-question-options]')
      .fill('The narrator\nThe editor');
    await teacher.locator('[data-question-correct]').selectOption('0');
    await teacher.locator('#quiz-reflection-prompt').fill('');
    await teacher.locator('[data-add-poll]').click();
    const poll = teacher.locator('.quiz-edit-question').last();
    assert.equal(
      await poll.locator('[data-question-type]').inputValue(),
      'poll',
    );
    assert.equal(await poll.locator('[data-question-correct]').count(), 0);
    await poll
      .locator('[data-question-prompt]')
      .fill('Which character would you like to discuss next?');
    await poll
      .locator('[data-question-options]')
      .fill('Opal\nGloria\nMiss Franny\nThe preacher\nOtis\nSweetie Pie');
    await poll.locator('[data-move="-1"]').click();
    assert.match(
      await teacher.locator('[data-question-count]').innerText(),
      /1 question · 1 point · 1 poll · not graded/,
    );
    for (const mode of ['light', 'dark']) {
      await teacher.evaluate(
        (t) => (document.documentElement.dataset.lmsTheme = t),
        mode,
      );
      await readable(teacher, mode + ' poll editor');
    }
    await teacher.locator('[data-save-draft]').click();
    await teacher
      .getByText(
        'Draft saved privately. Students cannot see it until you assign it.',
        { exact: true },
      )
      .waitFor();
    assert.equal(
      (await (await f.request(users.sa)).json()).quiz,
      null,
      'draft is private',
    );
    await reopen(teacher);
    await teacher.locator('[data-mode=edit]').click();
    assert.equal(
      await teacher.locator('[data-question-type]').first().inputValue(),
      'poll',
    );
    assert.equal(
      await teacher.locator('[data-question-options]').first().inputValue(),
      'Opal\nGloria\nMiss Franny\nThe preacher\nOtis\nSweetie Pie',
    );
    await teacher.locator('[data-assign]').click();
    await teacher
      .getByText('Quiz assigned to this lesson.', { exact: true })
      .waitFor();
    await teacher.locator('[data-mode=flashcards]').click();
    assert.match(
      await teacher.locator('.flashcards .quiz-toolbar').innerText(),
      /Card 1 of 1/,
    );
    await teacher.locator('[data-mode=play]').click();
    await teacher.locator('[data-answer="5"]').click();
    await teacher.locator('[data-submit-answer]').click();
    await teacher.locator('.quiz-answer-feedback.is-poll').waitFor();
    assert.doesNotMatch(
      await teacher.locator('.quiz-answer-feedback').innerText(),
      /Correct|Incorrect/,
    );
    assert.match(
      await teacher.locator('[data-poll-results]').innerText(),
      /preview does not collect votes/,
    );
    assert.equal(
      f.db.prepare('SELECT count(*) AS n FROM quiz_attempts').get().n,
      0,
    );
    await teacher.locator('[data-mode=results]').click();
    assert.match(
      await teacher.locator('[data-poll-chart]').innerText(),
      /0 responses/,
    );

    const alice = await setup(users.sa),
      bob = await setup(users.sb);
    await alice.locator('[data-start-quiz]').click();
    await alice.locator('[data-answer="5"]').waitFor();
    assert.equal(await alice.locator('[data-answer]').count(), 6);
    await readable(alice, 'student six-choice poll');
    await alice.locator('[data-answer="1"]').click();
    await alice.locator('[data-submit-answer]').click();
    await alice.locator('.quiz-answer-feedback.is-poll').waitFor();
    await alice
      .getByText(
        'Response saved. Your teacher has not shared the class results yet.',
        { exact: true },
      )
      .waitFor();
    await refresh(teacher);
    await teacher
      .locator('[data-poll-chart]')
      .getByText('1 response', { exact: true })
      .waitFor();
    await teacher.locator('[data-share-poll="0"]').click();
    await teacher
      .getByRole('button', { name: 'Hide results', exact: true })
      .waitFor();
    await refresh(alice);
    await alice
      .locator('[data-poll-results]')
      .getByText('1 response', { exact: true })
      .waitFor();
    assert.match(
      await alice.locator('.quiz-poll-row').nth(1).innerText(),
      /1\s+\(100%\)/,
    );
    assert.equal(
      (await (await f.request(users.sb)).json()).polls[0].counts,
      undefined,
      'non-voters cannot see totals',
    );
    await bob.locator('[data-start-quiz]').click();
    await bob.locator('[data-answer="0"]').click();
    await bob.locator('[data-submit-answer]').click();
    await bob
      .locator('[data-poll-results]')
      .getByText('2 responses', { exact: true })
      .waitFor();
    await refresh(teacher);
    await teacher
      .locator('[data-poll-chart]')
      .getByText('2 responses', { exact: true })
      .waitFor();
    for (const mode of ['light', 'dark']) {
      await teacher.evaluate(
        (t) => (document.documentElement.dataset.lmsTheme = t),
        mode,
      );
      await readable(teacher, mode + ' teacher poll totals');
      await teacher
        .locator('[data-poll-result="0"]')
        .screenshot({ path: `${artifact}/poll-results-${mode}.png` });
    }
    await alice.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await alice
        .locator('.lesson-quiz')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await readable(alice, 'student mobile poll');
    await teacher.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await teacher
        .locator('.lesson-quiz')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await readable(teacher, 'teacher mobile results');
    await teacher.locator('[data-share-poll="0"]').click();
    await teacher
      .getByRole('button', { name: 'Show results to class', exact: true })
      .waitFor();
    await refresh(alice);
    await alice
      .getByText(
        'Response saved. Your teacher has not shared the class results yet.',
        { exact: true },
      )
      .waitFor();
    assert.equal(
      await alice.locator('.quiz-poll-chart').count(),
      0,
      'hiding results removes counts',
    );
    await alice.setViewportSize({ width: 1440, height: 1000 });
    await alice.locator('[data-next]').click();
    await alice.locator('[data-answer="0"]').click();
    await alice.locator('[data-submit-answer]').click();
    await alice.locator('[data-next]').click();
    assert.equal(await alice.locator('.quiz-game-score').innerText(), '1 / 1');
    await alice.locator('[data-finish-player]').click();
    assert.match(await alice.locator('.quiz-result-panel').innerText(), /100%/);
    const saved = await (await f.request(users.sa)).json();
    assert.equal(saved.result.first.total, 1);
    assert.equal(saved.result.first.itemCount, 2);

    const pure = {
      title: 'Our next reading discussion',
      reflectionPrompt: '',
      questions: [
        {
          type: 'poll',
          prompt: 'What should we explore together?',
          options: [
            'Character choices',
            'Setting and mood',
            'A surprising moment',
          ],
        },
      ],
    };
    assert.equal(
      (
        await f.request(
          users.t,
          { action: 'save', revision: 0, quiz: pure },
          'legacy-2',
        )
      ).status,
      200,
    );
    await reopen(teacher, 'legacy-2');
    assert.equal(
      await teacher.locator('[data-mode=flashcards]').isDisabled(),
      true,
    );
    await reopen(alice, 'legacy-2');
    await alice
      .getByRole('button', { name: 'Start poll', exact: true })
      .click();
    await alice.locator('[data-answer="2"]').click();
    await alice.locator('[data-submit-answer]').click();
    await alice.locator('[data-next]').click();
    assert.equal(
      await alice.locator('.quiz-game-score').innerText(),
      'Not graded',
    );
    await alice.locator('[data-finish-player]').click();
    assert.doesNotMatch(
      await alice.locator('.quiz-result-panel').innerText(),
      /0%|0\s*\/|Replay|Best score/,
    );
    assert.equal(
      await alice
        .locator('[data-start-quiz],[data-student-flashcards]')
        .count(),
      0,
    );
    await reopen(alice, 'legacy-2');
    assert.equal(await alice.locator('[data-start-quiz]').count(), 0);
    await alice.setViewportSize({ width: 390, height: 844 });
    await readable(alice, 'completed ungraded poll');
    await alice
      .locator('.quiz-result-panel')
      .screenshot({ path: `${artifact}/poll-only-complete.png` });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
