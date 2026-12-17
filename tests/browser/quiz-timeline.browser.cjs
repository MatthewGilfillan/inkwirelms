const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixture, users, cid } = require('../helpers/quiz-fixture.cjs');
test('real quiz submissions flow into teacher, student and parent timelines with immutable first scores and replay results', async () => {
  const f = await fixture(),
    errors = [];
  let failAnswer = true;
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  async function pageFor(user) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 1000 },
    });
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/**', async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        p = url.pathname;
      if (p.startsWith('/api/lesson-quizzes/')) {
        if (
          req.method() === 'POST' &&
          req.postDataJSON().action === 'answer' &&
          failAnswer
        ) {
          failAnswer = false;
          return route.fulfill({
            status: 503,
            json: { message: 'Temporary test connection failure' },
          });
        }
        const response = await f.request(
          user,
          req.method() === 'POST' ? req.postDataJSON() : undefined,
          p.split('/').at(-1),
        );
        return route.fulfill({
          status: response.status,
          json: await response.json(),
        });
      }
      if (p.startsWith('/api/lesson-feedback/')) {
        const response = await f.timeline(
          user,
          p.endsWith('/timeline') ? 'timeline' : 'overview' + url.search,
        );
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
                name: 'Fictional literature',
                membership: 'owner',
                overviewRevision: 1,
              },
            ],
          },
        });
      if (p.endsWith('/roster'))
        return route.fulfill({
          json: {
            students: [
              {
                id: 'a',
                name: 'Alice',
                connected: true,
                parents: [{ id: 'pa', name: 'Alice parent' }],
              },
              { id: 'b', name: 'Bob', connected: true, parents: [] },
            ],
          },
        });
      if (p === '/api/enrollment/mine')
        return route.fulfill({
          json:
            user.requestedRole === 'student'
              ? {
                  learner: { id: 'a' },
                  classes: [{ id: cid, name: 'Fictional literature' }],
                }
              : {
                  children: [
                    {
                      id: 'a',
                      name: 'Alice',
                      classes: [{ id: cid, name: 'Fictional literature' }],
                    },
                  ],
                },
        });
      return route.fulfill({ status: 404, json: { message: 'Not found' } });
    });
    return page;
  }
  try {
    const teacher = await pageFor(users.t);
    await teacher.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/teacher.html?view=classes',
    );
    await teacher.getByRole('tab', { name: 'Timeline', exact: true }).click();
    await teacher
      .getByRole('button', { name: 'Set up quiz', exact: true })
      .first()
      .click();
    await teacher.locator('#quiz-title').fill('Chapter one reading check');
    const q1 = teacher.locator('.quiz-edit-question').first();
    await q1.locator('[data-question-prompt]').fill('Who tells the story?');
    await q1
      .locator('[data-question-options]')
      .fill('The narrator\nThe editor');
    await q1
      .locator('[data-question-explanation]')
      .fill('Look at the opening voice.');
    await q1.locator('[data-question-correct]').selectOption('0');
    await teacher
      .getByRole('button', { name: 'Add question', exact: true })
      .click();
    const q2 = teacher.locator('.quiz-edit-question').nth(1);
    await q2
      .locator('[data-question-prompt]')
      .fill('Which detail supports your answer?');
    await q2.locator('[data-question-options]').fill('A quotation\nA guess');
    await q2.locator('[data-question-correct]').selectOption('0');
    await teacher
      .getByRole('button', { name: 'Save & assign quiz', exact: true })
      .click();
    await teacher
      .getByText('Quiz assigned to this lesson.', { exact: true })
      .waitFor();
    await teacher
      .getByRole('button', { name: 'Close pre-lesson quiz', exact: true })
      .click();
    await teacher
      .locator('[data-timeline-lesson="legacy-1"] summary')
      .filter({ hasText: 'Student assessments' })
      .click();
    await teacher
      .locator(
        '[data-timeline-lesson="legacy-1"] [data-assessed-student="a"] summary',
      )
      .filter({ hasText: 'Quiz & notes' })
      .click();
    await teacher
      .locator('[data-timeline-lesson="legacy-1"] [data-assessed-student="a"]')
      .getByText('Not submitted', { exact: true })
      .waitFor();
    const student = await pageFor(users.sa);
    await student.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/student.html',
    );
    await student.locator('[data-member-course]').first().click();
    await student
      .getByRole('button', { name: 'Take quiz', exact: true })
      .click();
    await student
      .getByRole('button', { name: 'Start quiz', exact: true })
      .click();
    await student.locator('[data-answer="1"]').click();
    await student.locator('[data-submit-answer]').click();
    await student
      .locator('[data-game-error]')
      .getByText('Temporary test connection failure', { exact: true })
      .waitFor();
    assert.equal(
      await student.locator('[data-answer="1"]').getAttribute('aria-pressed'),
      'true',
    );
    await student.locator('[data-submit-answer]').click();
    await student
      .locator('.quiz-feedback-word')
      .getByText('Incorrect', { exact: false })
      .waitFor();
    assert.match(
      await student.locator('.quiz-answer-feedback').innerText(),
      /Correct answer: The narrator/,
    );
    assert.equal(await student.locator('[data-answer="0"]').isEnabled(), false);
    await student.locator('.quiz-answer-feedback').screenshot({
      path: '/tmp/inkwire-quiz-feedback-incorrect.png',
      animations: 'disabled',
    });
    await student
      .getByRole('button', { name: 'Close pre-lesson quiz', exact: true })
      .click();
    await student
      .getByRole('button', { name: 'Continue quiz', exact: true })
      .click();
    await student.getByText('Question 2 of 2', { exact: true }).waitFor();
    await student.locator('[data-answer="1"]').click();
    await student.locator('[data-submit-answer]').click();
    await student
      .locator('.quiz-feedback-word')
      .getByText('Incorrect', { exact: false })
      .waitFor();
    assert.equal(
      f.db.prepare('SELECT score FROM quiz_attempts').get().score,
      0,
    );
    await student.locator('[data-next]').click();
    await student.locator('[data-finish-player]').click();
    await student
      .getByText(
        'Quiz complete. Your first score is saved on the course timeline.',
        { exact: true },
      )
      .waitFor();
    assert.match(
      await student.locator('.quiz-result-panel').innerText(),
      /0\/2.*0%/s,
    );
    await student
      .getByRole('button', { name: 'Practise flashcards', exact: true })
      .click();
    await student.locator('[data-flip]').click();
    await student.locator('[data-card-again]').click();
    await student.locator('[data-flip]').click();
    await student.locator('[data-card-known]').click();
    await student
      .getByRole('button', { name: 'Practise again', exact: true })
      .click();
    assert.equal(await student.locator('[data-flip]').count(), 1);
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_attempts').get().n,
      1,
    );
    await student
      .getByRole('button', { name: 'Close pre-lesson quiz', exact: true })
      .click();
    await student
      .locator('[data-lesson-quiz-summary="legacy-1"] .quiz-score strong')
      .getByText('0/2', { exact: false })
      .waitFor();
    const parent = await pageFor(users.pa);
    await parent.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/parent.html',
    );
    await parent.locator('[data-member-course]').first().click();
    await parent.locator('.quiz-score strong').waitFor();
    assert.match(
      await parent.locator('dialog.member-course').innerText(),
      /0\/2/,
    );
    assert.ok(
      !(await parent.locator('dialog.member-course').innerText()).includes(
        'Bob',
      ),
    );
    assert.equal(await parent.locator('[data-open-quiz]').count(), 0);
    await student
      .getByRole('button', { name: 'Review / retry quiz', exact: true })
      .click();
    await student
      .getByRole('button', { name: 'Replay quiz', exact: true })
      .click();
    await student.locator('[data-answer="0"]').click();
    await student.locator('[data-submit-answer]').click();
    await student
      .locator('.quiz-feedback-word')
      .getByText('Correct', { exact: false })
      .waitFor();
    await student.screenshot({
      path: '/tmp/inkwire-quiz-feedback-correct.png',
      animations: 'disabled',
    });
    await student.locator('[data-next]').click();
    await student.locator('[data-answer="0"]').click();
    await student.locator('[data-submit-answer]').click();
    await student.locator('[data-next]').click();
    await student.locator('[data-finish-player]').click();
    await student
      .getByText(
        'Quiz complete. Your first score is saved on the course timeline.',
        { exact: true },
      )
      .waitFor();
    assert.match(
      await student
        .locator('.quiz-result-panel .quiz-score strong')
        .innerText(),
      /0\/2/,
    );
    await student
      .getByRole('button', { name: 'Close pre-lesson quiz', exact: true })
      .click();
    await student
      .getByText(
        'First score · 1 replay · Latest: 2/2 (100%) · Best: 2/2 (100%)',
        { exact: true },
      )
      .waitFor();
    const report = {
      summary:
        '**Lesson overview**\nWe explored the narrator and supported our ideas with evidence.',
      homework: 'Read chapter two.',
      publishedAt: Date.now(),
      students: {
        a: {
          name: 'Alice',
          attendance: 'present',
          ratings: { attitude: 5, prepared: 4, effort: 4, learning: 5 },
        },
        b: {
          name: 'Bob',
          attendance: 'absent',
          ratings: {
            attitude: null,
            prepared: null,
            effort: null,
            learning: null,
          },
        },
      },
    };
    f.db
      .prepare(
        'INSERT INTO lesson_feedback(class_id,lesson_id,draft,published,updated_by,updated_at) VALUES(?,?,?,?,?,0)',
      )
      .run(cid, 'legacy-1', '{}', JSON.stringify(report), 't');
    await teacher
      .getByRole('button', { name: 'Refresh timeline', exact: true })
      .click();
    await teacher
      .locator('[data-timeline-lesson="legacy-1"] summary')
      .filter({ hasText: 'Student assessments' })
      .click();
    const alice = teacher.locator(
      '[data-timeline-lesson="legacy-1"] [data-assessed-student="a"]',
    );
    await alice.locator('summary').filter({ hasText: 'Quiz & notes' }).click();
    await alice
      .getByText(
        'First score · 1 replay · Latest: 2/2 (100%) · Best: 2/2 (100%)',
        { exact: true },
      )
      .waitFor();
    assert.equal(await alice.locator('td .timeline-rating').count(), 4);
    const bob = teacher.locator(
      '[data-timeline-lesson="legacy-1"] [data-assessed-student="b"]',
    );
    await bob.locator('summary').filter({ hasText: 'Quiz & notes' }).click();
    assert.match(await bob.innerText(), /Not submitted/);
    assert.equal(await bob.locator('td .timeline-rating-empty').count(), 4);
    assert.equal(
      await teacher
        .locator(
          '[data-lesson-quiz-summary="legacy-1"] [data-assessed-student]',
        )
        .count(),
      0,
      'scores appear once in the assessment table after publication',
    );
    await alice.scrollIntoViewIfNeeded();
    await teacher.screenshot({ path: '/tmp/inkwire-timeline-quiz-scores.png' });
    await teacher.setViewportSize({ width: 390, height: 844 });
    await alice.scrollIntoViewIfNeeded();
    assert.equal(
      await teacher.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await teacher.screenshot({ path: '/tmp/inkwire-timeline-quiz-mobile.png' });
    await teacher
      .getByRole('button', { name: 'View / edit quiz', exact: true })
      .click();
    assert.equal(
      await teacher
        .getByRole('button', { name: 'Save & assign quiz', exact: true })
        .isEnabled(),
      false,
    );
    assert.match(await teacher.locator('.quiz-notice').innerText(), /locked/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
