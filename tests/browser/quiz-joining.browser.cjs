const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs');
const qrcode = require('qrcode-generator');
const { fixture, users, cid, origin } = require('../helpers/quiz-fixture.cjs');
const styles = [
  ...readFileSync('dist/teacher.html', 'utf8').matchAll(
    /<link rel="stylesheet"[^>]*>/g,
  ),
]
  .map((m) => m[0])
  .join('');
const artifact = 'artifacts/quiz-join-20261120';
mkdirSync(artifact, { recursive: true });
const csp =
  "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

async function readable(page, selector, label) {
  await page.locator(selector).evaluate(async (root) => {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    await Promise.all(
      root
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => {})),
    );
  });
  const failures = await page.locator(selector).evaluate((root) => {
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
            el.matches('input')),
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

test('quiz codes and QR links work through sign-in and resume one student attempt on a second device', async () => {
  const f = await fixture(),
    errors = [],
    violations = [];
  const { handleQuizJoin } = await import('../../cloudflare/quiz-joining.mjs');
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
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.exposeFunction('reportCSP', (value) => violations.push(value));
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) =>
        window.reportCSP({
          directive: e.violatedDirective,
          blocked: e.blockedURI,
        }),
      );
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (value) => {
            window.copiedText = value;
          },
        },
      });
    });
    await page.route('**/__quiz_harness', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head>${styles}</head><body data-lms-skin></body></html>`,
      }),
    );
    await page.route('**/play.html*', (r) =>
      r.fulfill({
        contentType: 'text/html',
        headers: { 'Content-Security-Policy': csp },
        body: readFileSync('dist/play.html', 'utf8'),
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
      if (p === '/api/quiz-join') {
        const res = await handleQuizJoin(
          new Request(origin + p, {
            method: 'POST',
            headers: { Origin: origin, 'Content-Type': 'application/json' },
            body: req.postData(),
          }),
          f.env,
          user,
          f.helpers,
        );
        return route.fulfill({ status: res.status, json: await res.json() });
      }
      if (p === '/api/account')
        return route.fulfill({
          status: user ? 200 : 401,
          json: user
            ? { ...user, role: user.requestedRole }
            : { message: 'Sign in.' },
        });
      if (p.startsWith('/api/course-resources/'))
        return route.fulfill({ json: { available: false, resources: [] } });
      if (p === '/api/drive-config')
        return route.fulfill({ json: { clientId: null } });
      return route.fulfill({ json: {} });
    });
    return page;
  }
  async function open(page, code) {
    await page.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/play.html' +
        (code ? '#code=' + code : ''),
    );
  }
  try {
    await f.assign();
    const teacher = await setup(users.t);
    await teacher.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/__quiz_harness',
    );
    await teacher.evaluate(async (id) => {
      const { createLessonQuiz } = await import('/lesson-quiz.js');
      window.testQuiz = createLessonQuiz();
      await window.testQuiz.open(id, 'legacy-1');
    }, cid);
    await teacher
      .getByRole('button', { name: 'Share quiz', exact: true })
      .click();
    await teacher.getByText('Scan to join', { exact: true }).waitFor();
    const code = (
      await teacher.getByLabel('Game code', { exact: true }).inputValue()
    ).replace(/ /g, '');
    const link =
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
      '/play#code=' +
      code;
    await teacher
      .getByRole('button', { name: 'Copy link', exact: true })
      .click();
    assert.equal(await teacher.evaluate(() => window.copiedText), link);
    await teacher
      .getByRole('button', { name: 'Copy code', exact: true })
      .click();
    assert.equal(await teacher.evaluate(() => window.copiedText), code);
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    const count = qr.getModuleCount();
    const pixels = await teacher
      .locator('.quiz-share-qr canvas')
      .evaluate((canvas, count) => {
        const ctx = canvas.getContext('2d');
        return Array.from({ length: count }, (_, r) =>
          Array.from(
            { length: count },
            (_, c) =>
              ctx.getImageData((c + 4) * 8 + 4, (r + 4) * 8 + 4, 1, 1).data[0] <
              128,
          ),
        );
      }, count);
    assert.deepEqual(
      pixels,
      Array.from({ length: count }, (_, r) =>
        Array.from({ length: count }, (_, c) => qr.isDark(r, c)),
      ),
      'QR encodes the exact share URL',
    );
    for (const mode of ['light', 'dark']) {
      await teacher.evaluate(
        (t) => (document.documentElement.dataset.lmsTheme = t),
        mode,
      );
      await readable(teacher, '.quiz-share-dialog', mode + ' sharing');
      await teacher
        .locator('.quiz-share-dialog')
        .screenshot({ path: `${artifact}/share-${mode}.png` });
    }
    await teacher.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await teacher
        .locator('.quiz-share-dialog')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await teacher
      .locator('.quiz-share-dialog')
      .screenshot({ path: `${artifact}/share-mobile.png` });
    const anonymous = await setup(null);
    await open(anonymous, code);
    await anonymous
      .getByRole('heading', { name: 'Use your student account' })
      .waitFor();
    assert.equal(
      await anonymous
        .getByRole('link', { name: 'Sign in', exact: true })
        .getAttribute('href'),
      '/account#join=quiz.' + code,
    );
    assert.equal(
      await anonymous
        .getByRole('link', { name: 'Use student username', exact: true })
        .getAttribute('href'),
      '/account?mode=student#join=quiz.' + code,
    );
    for (const mode of ['light', 'dark']) {
      await anonymous.evaluate(
        (t) => (document.documentElement.dataset.lmsTheme = t),
        mode,
      );
      await readable(anonymous, '#quiz-join-root', mode + ' sign-in');
    }
    await anonymous.getByRole('button', { name: 'Enter another code' }).click();
    await anonymous.getByLabel('Game code').fill('invalid');
    await anonymous.getByRole('button', { name: 'Join quiz' }).click();
    await anonymous
      .getByRole('alert')
      .getByText('Enter the eight-character code from your teacher.', {
        exact: true,
      })
      .waitFor();
    await anonymous
      .getByLabel('Game code')
      .fill(code.toLowerCase().slice(0, 4) + ' - ' + code.slice(4));
    await anonymous.getByRole('button', { name: 'Join quiz' }).click();
    await anonymous
      .getByRole('heading', { name: 'Use your student account' })
      .waitFor();
    await anonymous.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await anonymous.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await anonymous.screenshot({ path: `${artifact}/join-signin-mobile.png` });

    const alice = await setup(users.sa);
    await open(alice, code);
    await alice.locator('[data-start-quiz]').click();
    await alice.locator('[data-answer="1"]').click();
    await alice.locator('[data-submit-answer]').click();
    await alice.locator('[data-next]').waitFor();
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_attempts').get().n,
      1,
    );
    const secondDevice = await setup(users.sa);
    await open(secondDevice, code);
    await secondDevice
      .locator('.quiz-game-question')
      .getByText('Which detail supports your answer?', { exact: true })
      .waitFor();
    await secondDevice.locator('[data-previous]').click();
    await secondDevice
      .locator('.lesson-quiz')
      .getByText('Look at the opening voice.', { exact: true })
      .waitFor();
    assert.equal(
      await secondDevice.locator('[data-start-quiz]').count(),
      0,
      'active attempt resumes without another start',
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_attempts').get().n,
      1,
    );
    await secondDevice.locator('[data-next]').click();
    await secondDevice.locator('[data-answer="0"]').click();
    await secondDevice.locator('[data-submit-answer]').click();
    await secondDevice.locator('[data-next]').click();
    await secondDevice.locator('[data-finish-player]').click();
    // The fixture has an optional reflection; leave it blank and finish.
    if (await secondDevice.locator('[data-save-reflection]').count())
      await secondDevice.locator('[data-save-reflection]').click();
    await secondDevice.locator('.quiz-result-panel').waitFor();
    assert.match(
      await secondDevice.locator('.quiz-result-panel').innerText(),
      /50%/,
    );
    await secondDevice
      .getByRole('button', { name: 'Close pre-lesson quiz' })
      .click();
    await secondDevice
      .getByRole('button', { name: 'Open quiz', exact: true })
      .click();
    await secondDevice.locator('.quiz-result-panel').waitFor();
    assert.match(
      await secondDevice.locator('.quiz-result-panel').innerText(),
      /50%/,
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_attempts').get().n,
      1,
    );
    await secondDevice
      .getByRole('button', { name: 'Close pre-lesson quiz' })
      .click();

    await teacher.getByRole('button', { name: 'Replace code' }).click();
    await teacher
      .getByText('New code ready. The old link no longer works.', {
        exact: true,
      })
      .waitFor();
    const replacement = (
      await teacher.getByLabel('Game code', { exact: true }).inputValue()
    ).replace(/ /g, '');
    assert.notEqual(replacement, code);
    await secondDevice
      .getByRole('button', { name: 'Open quiz', exact: true })
      .click();
    await secondDevice
      .getByRole('alert')
      .getByText(/This code is unavailable/)
      .waitFor();
    await open(secondDevice, replacement);
    await secondDevice.locator('.quiz-result-panel').waitFor();
    await teacher.getByRole('button', { name: 'Turn off link' }).click();
    await teacher.getByText('Link turned off.', { exact: true }).waitFor();
    await secondDevice
      .getByRole('button', { name: 'Close pre-lesson quiz' })
      .click();
    await secondDevice
      .getByRole('button', { name: 'Open quiz', exact: true })
      .click();
    await secondDevice
      .getByRole('alert')
      .getByText(/This code is unavailable/)
      .waitFor();
    await secondDevice.reload();
    await secondDevice
      .getByRole('alert')
      .getByText(/This code is unavailable/)
      .waitFor();
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM quiz_attempts').get().n,
      1,
      'disabling a link preserves work',
    );
    const wrongRole = await setup(users.t);
    await open(wrongRole, code);
    await wrongRole
      .getByRole('heading', { name: 'Use a student account' })
      .waitFor();
    assert.deepEqual(errors, []);
    assert.deepEqual(
      violations,
      [],
      'public join page keeps the production CSP',
    );
  } catch (error) {
    const pages = browser.contexts().flatMap((context) => context.pages());
    for (const [index, page] of pages.entries())
      writeFileSync(
        `${artifact}/failure-${index}.txt`,
        await page.locator('body').innerText(),
      );
    throw error;
  } finally {
    await browser.close();
    f.db.close();
  }
});
