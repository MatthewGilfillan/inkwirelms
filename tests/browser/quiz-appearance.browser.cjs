const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const {
  fixture,
  users,
  definition,
  cid,
} = require('../helpers/quiz-fixture.cjs');
// Real workspace styles, components and API handlers; no live learner data.
const styles = [
  ...readFileSync('dist/teacher.html', 'utf8').matchAll(
    /<link rel="stylesheet"[^>]*>/g,
  ),
]
  .map((m) => m[0])
  .join('');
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
test('quiz designs are independent of workspace theme, persist for students and keep all text readable', async () => {
  const f = await fixture(),
    errors = [];
  f.course.classPalette = { id: 'rosewater' };
  f.db
    .prepare('UPDATE course_overviews SET content=? WHERE class_id=?')
    .run(JSON.stringify(f.course), cid);
  await f.assign();
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  async function setup(user) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    page.setDefaultTimeout(10000);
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
    await page.evaluate(async (id) => {
      const { createLessonQuiz } = await import('/lesson-quiz.js');
      window.testQuiz = createLessonQuiz();
      await window.testQuiz.open(id, 'legacy-1');
    }, cid);
    await page.waitForFunction(
      () => document.querySelector('link[data-quiz-styles]')?.sheet,
    );
    return page;
  }
  try {
    const teacher = await setup(users.t);
    for (const workspace of ['light', 'dark']) {
      await teacher.evaluate(
        (t) => (document.documentElement.dataset.lmsTheme = t),
        workspace,
      );
      await teacher.locator('[data-mode=edit]').click();
      await readable(teacher, workspace + ' editor');
      await teacher.locator('[data-mode=review]').click();
      await readable(teacher, workspace + ' question review');
      await teacher.locator('.quiz-appearance-settings>summary').click();
      await teacher.locator('[data-palette=tidal-flame]').click();
      for (const appearance of ['light', 'dark']) {
        await teacher
          .locator('[data-appearance-mode][value=' + appearance + ']')
          .check();
        await readable(teacher, workspace + '/' + appearance + ' settings');
        await teacher.locator('[data-mode=play]').click();
        await readable(teacher, workspace + '/' + appearance + ' game');
        assert.equal(
          await teacher.locator('.quiz-game').getAttribute('data-quiz-surface'),
          appearance,
        );
        await teacher.locator('[data-answer="1"]').click();
        await teacher.locator('[data-submit-answer]').click();
        await teacher.locator('.quiz-answer-feedback').waitFor();
        await readable(teacher, workspace + '/' + appearance + ' feedback');
        if (workspace === 'dark' && appearance === 'dark')
          await teacher
            .locator('.quiz-game')
            .screenshot({ path: '/tmp/inkwire-quiz-tidal-dark.png' });
        await teacher.locator('[data-mode=flashcards]').click();
        await readable(teacher, workspace + '/' + appearance + ' flashcard');
        await teacher.locator('[data-card-next]').click();
        assert.match(
          await teacher.locator('.flashcards .quiz-toolbar').innerText(),
          /Card 2 of 2/,
        );
        await teacher.locator('[data-card-previous]').click();
        await teacher.locator('[data-reveal-card]').click();
        assert.equal(
          await teacher.locator('[data-card-known]').isEnabled(),
          true,
        );
        await readable(
          teacher,
          workspace + '/' + appearance + ' flashcard answer',
        );
        await teacher.locator('[data-card-known]').click();
        await teacher.locator('[data-reveal-card]').click();
        await teacher.locator('[data-card-again]').click();
        await readable(
          teacher,
          workspace + '/' + appearance + ' flashcard complete',
        );
      }
      await teacher.locator('.quiz-appearance-settings>summary').click();
    }
    await teacher.locator('[data-save-draft]').click();
    await teacher
      .getByText(
        'Draft saved privately. Students cannot see it until you assign it.',
        { exact: true },
      )
      .waitFor();
    assert.deepEqual(
      JSON.parse(
        f.db.prepare('SELECT appearance FROM lesson_quizzes').get().appearance,
      ),
      { palette: 'class', mode: 'light' },
      'draft leaves assigned design unchanged',
    );
    await teacher
      .getByRole('button', { name: 'Close pre-lesson quiz' })
      .click();
    await teacher
      .locator('[data-palette=class]')
      .waitFor({ state: 'detached' });
    await teacher.evaluate(
      async (id) => window.testQuiz.open(id, 'legacy-1'),
      cid,
    );
    assert.equal(
      await teacher.locator('[data-appearance-mode][value=dark]').isChecked(),
      true,
    );
    assert.equal(
      await teacher
        .locator('[data-palette=tidal-flame]')
        .getAttribute('aria-pressed'),
      'true',
    );
    await teacher.locator('[data-assign]').click();
    await teacher
      .getByText('Quiz assigned to this lesson.', { exact: true })
      .waitFor();
    const student = await setup(users.sa);
    await student.evaluate(
      () => (document.documentElement.dataset.lmsTheme = 'light'),
    );
    await readable(student, 'student landing');
    await student.locator('[data-start-quiz]').click();
    assert.equal(
      await student.locator('.quiz-game').getAttribute('data-quiz-surface'),
      'dark',
    );
    await readable(student, 'student dark activity in light workspace');
    await student.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await student
        .locator('.lesson-quiz')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await readable(student, 'student mobile');
    await teacher.locator('.quiz-appearance-settings>summary').click();
    await teacher.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await teacher
        .locator('.lesson-quiz')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await readable(teacher, 'teacher mobile settings');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
