const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixture, users, cid, origin } = require('../helpers/quiz-fixture.cjs');
test('Mac Forms import uses an external browser and returns questions to the unchanged quiz editor', async () => {
  const f = await fixture(),
    { handleGoogleFormsImports } =
      await import('../../cloudflare/google-forms-imports.mjs');
  f.env.GOOGLE_DRIVE_CLIENT_ID = 'test-client';
  const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
        ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
        : {}),
    }),
    context = await browser.newContext(),
    page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.webkit = {
      messageHandlers: {
        googleFormsImport: {
          postMessage(url) {
            window.__externalImportURL = url;
          },
        },
      },
    };
  });
  let reads = 0;
  await context.route('**/api/**', async (route) => {
    const req = route.request(),
      p = new URL(req.url()).pathname;
    if (p === '/api/drive-config')
      return route.fulfill({ json: { clientId: 'test-client' } });
    if (p.startsWith('/api/google-forms-imports/')) {
      const result = await handleGoogleFormsImports(
        new Request(origin + p, {
          method: req.method(),
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          ...(req.method() === 'POST' ? { body: req.postData() } : {}),
        }),
        f.env,
        ['describe', 'complete'].includes(p.split('/').at(-1)) ? null : users.t,
        {
          readJSON: (r) => r.json(),
          fetcher: async (url, options) => {
            reads++;
            assert.equal(
              options.headers.Authorization,
              'Bearer browser-only-token',
            );
            return Response.json({
              info: { title: 'Returned from Google' },
              items: [
                {
                  title: 'Which answer is supported?',
                  questionItem: {
                    question: {
                      choiceQuestion: {
                        type: 'RADIO',
                        options: [
                          { value: 'A quotation' },
                          { value: 'A guess' },
                        ],
                      },
                      grading: {
                        correctAnswers: { answers: [{ value: 'A quotation' }] },
                      },
                    },
                  },
                },
              ],
            });
          },
        },
      );
      return route.fulfill({
        status: result.status,
        json: await result.json(),
      });
    }
    if (p.startsWith('/api/course-resources/'))
      return route.fulfill({ json: { available: false, resources: [] } });
    if (p.startsWith('/api/lesson-quizzes/')) {
      const r = await f.request(
        users.t,
        req.method() === 'POST' ? req.postDataJSON() : undefined,
      );
      return route.fulfill({ status: r.status, json: await r.json() });
    }
    if (p.startsWith('/api/lesson-feedback/')) {
      const r = await f.timeline();
      return route.fulfill({ status: r.status, json: await r.json() });
    }
    if (p === '/api/classes')
      return route.fulfill({
        json: {
          classes: [
            {
              id: cid,
              name: 'Reading workshop',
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
    await page.goto('http://127.0.0.1:8788/teacher.html?view=classes');
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
    await page
      .getByRole('button', { name: 'Set up quiz', exact: true })
      .first()
      .click();
    await page.locator('[data-source=forms]').click();
    await page
      .locator('[data-forms-link]')
      .fill('https://docs.google.com/forms/d/test-form/edit');
    await page.locator('[data-forms-connect]').click();
    await page.waitForFunction(() => window.__externalImportURL);
    const url = await page.evaluate(() => window.__externalImportURL);
    assert.ok(url.startsWith(origin + '/google-forms-connect#ticket='));
    const connect = await context.newPage();
    connect.on('pageerror', (e) => errors.push(e.message));
    await connect.addInitScript(() => {
      window.google = {
        accounts: {
          oauth2: {
            hasGrantedAllScopes() {
              return true;
            },
            initTokenClient(opts) {
              window.__scope = opts.scope;
              return {
                requestAccessToken() {
                  opts.callback({
                    access_token: 'browser-only-token',
                    scope: opts.scope,
                  });
                },
              };
            },
          },
        },
      };
    });
    await connect.goto(
      'http://127.0.0.1:8788/google-forms-connect.html' + new URL(url).hash,
    );
    await connect
      .getByRole('button', { name: 'Connect Google & read form' })
      .click();
    await connect.getByText(/Questions sent to Ink Wire/).waitFor();
    assert.equal(new URL(connect.url()).hash, '');
    await page
      .getByText(
        '1 importable of 1 question items. Unsupported items are listed below.',
        { exact: true },
      )
      .waitFor();
    assert.equal(reads, 1);
    assert.equal(
      await page.evaluate(() => Boolean(window.google)),
      false,
      'the embedded app never starts Google OAuth',
    );
    await page.locator('[data-forms-use]').click();
    assert.equal(
      await page.locator('#quiz-title').inputValue(),
      'Returned from Google',
    );
    assert.equal(
      await page.locator('[data-question-prompt]').inputValue(),
      'Which answer is supported?',
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM google_forms_imports').get().n,
      0,
    );
    assert.equal(
      f.db.prepare('SELECT count(*) n FROM lesson_quizzes').get().n,
      0,
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
