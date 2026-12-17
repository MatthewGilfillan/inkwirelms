const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixture, users, cid } = require('../helpers/quiz-fixture.cjs');

test('teachers can create all five formats and students can resume and finish a mixed quiz', async () => {
  const f = await fixture(),
    base = process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788',
    errors = [];
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  async function workspace(user) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/**', async (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        path = url.pathname;
      if (path.startsWith('/api/lesson-quizzes/')) {
        const response = await f.request(
          user,
          request.method() === 'POST' ? request.postDataJSON() : undefined,
          path.split('/').at(-1),
        );
        return route.fulfill({
          status: response.status,
          json: await response.json(),
        });
      }
      if (path.startsWith('/api/lesson-feedback/')) {
        const response = await f.timeline(
          user,
          path.endsWith('/timeline') ? 'timeline' : 'overview' + url.search,
        );
        return route.fulfill({
          status: response.status,
          json: await response.json(),
        });
      }
      if (path === '/api/classes')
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
      if (path.endsWith('/roster'))
        return route.fulfill({ json: { students: [] } });
      if (path === '/api/enrollment/mine')
        return route.fulfill({
          json: {
            learner: { id: 'a' },
            classes: [{ id: cid, name: 'Fictional literature' }],
          },
        });
      return route.fulfill({
        status: 404,
        json: { message: 'Fixture route unavailable' },
      });
    });
    return page;
  }
  try {
    const teacher = await workspace(users.t);
    await teacher.goto(base + '/teacher.html?view=classes');
    await teacher.getByRole('tab', { name: 'Timeline', exact: true }).click();
    await teacher
      .getByRole('button', { name: 'Set up quiz', exact: true })
      .first()
      .click();
    const questions = teacher.locator('.quiz-edit-question');
    const add = async (type, prompt) => {
      if (
        await questions.first().locator('[data-question-prompt]').inputValue()
      )
        await teacher.locator('[data-add-question]').click();
      const card = questions.last();
      await card.locator('[data-question-type]').selectOption(type);
      await card.locator('[data-question-prompt]').fill(prompt);
      return card;
    };
    const tf = await add('true_false', 'The narrator tells the story.');
    await tf.locator('[data-question-correct]').selectOption({ label: 'True' });
    const multi = await add('multiple_select', 'Which are verbs?');
    await multi.locator('[data-question-options]').fill('Run\nBlue\nRead');
    await multi.getByRole('checkbox', { name: 'Run', exact: true }).check();
    await multi.getByRole('checkbox', { name: 'Read', exact: true }).check();
    const fill = await add('fill_blank', 'A storyteller is a ___.');
    await fill
      .locator('[data-blank-answers]')
      .fill('narrator\nnarrating voice');
    const reorder = await add('reorder', 'Arrange the reading steps.');
    await reorder.locator('[data-order-items]').fill('Read\nAnnotate\nDiscuss');
    const match = await add('match', 'Match the story terms.');
    await match.locator('[data-match-left]').nth(0).fill('Writer');
    await match.locator('[data-match-right]').nth(0).fill('Author');
    await match.locator('[data-match-left]').nth(1).fill('Storyteller');
    await match.locator('[data-match-right]').nth(1).fill('Narrator');
    await match.getByRole('button', { name: 'Add pair' }).click();
    await match
      .locator('[data-match-left]')
      .nth(2)
      .fill('Where the story takes place');
    await match.locator('[data-match-right]').nth(2).fill('Setting');
    await teacher.locator('[data-save-draft]').click();
    await teacher
      .getByText(
        'Draft saved privately. Students cannot see it until you assign it.',
        { exact: true },
      )
      .waitFor();
    assert.equal(
      f.db.prepare('SELECT COUNT(*) AS n FROM lesson_quizzes').get().n,
      0,
    );
    await teacher.locator('[data-mode=review]').click();
    await teacher
      .locator('.quiz-review-card')
      .filter({ hasText: 'Match the story terms.' })
      .getByText(/Writer → Author/)
      .waitFor();
    await teacher.locator('[data-assign]').click();
    await teacher
      .getByText('Quiz assigned to this lesson.', { exact: true })
      .waitFor();

    const student = await workspace(users.sa);
    await student.goto(base + '/student.html');
    await student.locator('[data-member-course]').first().click();
    await student
      .getByRole('button', { name: 'Take quiz', exact: true })
      .click();
    await student
      .getByRole('button', { name: 'Start quiz', exact: true })
      .click();
    const submit = async () => {
      await student
        .getByRole('button', { name: 'Submit answer', exact: true })
        .click();
      await student.locator('.quiz-answer-feedback.is-correct').waitFor();
    };
    await student.locator('[data-answer="0"]').click();
    await submit();
    await student.locator('[data-next]').click();
    await student.locator('[data-answer="2"]').click();
    await student.locator('[data-answer="0"]').click();
    assert.equal(
      await student.locator('[data-answer][aria-pressed=true]').count(),
      2,
    );
    await submit();
    await student
      .getByRole('button', { name: 'Close pre-lesson quiz', exact: true })
      .click();
    await student
      .getByRole('button', { name: 'Continue quiz', exact: true })
      .click();
    await student
      .getByRole('textbox', { name: 'Your answer' })
      .fill('  NARRATING VOICE  ');
    await submit();
    await student.locator('[data-next]').click();
    const items = student.locator('.quiz-order-answer li > span');
    await items.first().waitFor();
    const desired = ['Read', 'Annotate', 'Discuss'];
    for (const [position, item] of desired.entries()) {
      while ((await items.allTextContents()).indexOf(item) > position)
        await student
          .getByRole('button', { name: `Move ${item} up`, exact: true })
          .press('Enter');
    }
    assert.deepEqual(await items.allTextContents(), desired);
    await submit();
    await student.locator('[data-next]').click();
    await student
      .getByRole('combobox', { name: 'Writer', exact: true })
      .selectOption('Author');
    await student
      .getByRole('combobox', { name: 'Storyteller', exact: true })
      .selectOption('Author');
    assert.equal(
      await student
        .getByRole('button', { name: 'Submit answer', exact: true })
        .isEnabled(),
      false,
    );
    await student
      .getByRole('combobox', { name: 'Storyteller', exact: true })
      .selectOption('Narrator');
    await student
      .getByRole('combobox', {
        name: 'Where the story takes place',
        exact: true,
      })
      .selectOption('Setting');
    await submit();
    await student.locator('[data-next]').click();
    assert.equal(
      await student.locator('.quiz-game-score').innerText(),
      '5 / 5',
    );
    await student.locator('[data-finish-player]').click();
    await student
      .locator('.quiz-attempt-review')
      .getByText(/Storyteller → Narrator/)
      .waitFor();
    assert.equal(
      f.db.prepare('SELECT score FROM quiz_attempts').get().score,
      5,
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
