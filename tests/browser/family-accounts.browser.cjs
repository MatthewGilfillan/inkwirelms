const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const { chromium } = require('playwright'),
  { fixture, ORIGIN, PASSWORD } = require('../support/account-fixture.cjs');

test('parent signup, student username and recovery work through the real account API and browser cookies', async () => {
  const f = await fixture(),
    browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
        ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
        : {}),
    });
  const context = await browser.newContext({
      viewport: { width: 1280, height: 960 },
    }),
    page = await context.newPage(),
    errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await context.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== ORIGIN) return route.abort();
    if (
      url.pathname.startsWith('/api/') ||
      /^\/(account|parent|student|teacher)(\.html)?$/.test(url.pathname)
    ) {
      const headers = new Headers(req.headers());
      headers.set('cf-connecting-ip', '192.0.2.61');
      const response = await f.worker.fetch(
        new Request(req.url(), {
          method: req.method(),
          headers,
          ...(req.method() !== 'GET' ? { body: req.postDataBuffer() } : {}),
        }),
        f.env,
      );
      const out = Object.fromEntries(response.headers);
      if (response.headers.getSetCookie().length)
        out['set-cookie'] = response.headers.getSetCookie().join('\n');
      return route.fulfill({
        status: response.status,
        headers: out,
        body: Buffer.from(await response.arrayBuffer()),
      });
    }
    try {
      const name = url.pathname === '/' ? '/index.html' : url.pathname,
        file = path.resolve('dist', '.' + name);
      if (!file.startsWith(path.resolve('dist') + path.sep))
        return route.abort();
      const contentType =
        {
          '.js': 'text/javascript',
          '.mjs': 'text/javascript',
          '.css': 'text/css',
          '.svg': 'image/svg+xml',
          '.png': 'image/png',
          '.woff2': 'font/woff2',
          '.html': 'text/html',
        }[path.extname(file)] || 'application/octet-stream';
      await route.fulfill({ body: await fs.readFile(file), contentType });
    } catch {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  try {
    await page.goto(ORIGIN + '/account?mode=signup');
    await page
      .locator('form[data-action=signup] fieldset:not([disabled])')
      .waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: 'Continue with Google', exact: true })
        .count(),
      0,
      'Unconfigured providers are not advertised',
    );
    await page
      .getByLabel('Account type', { exact: true })
      .selectOption('parent');
    await page
      .getByLabel('Email', { exact: true })
      .fill('parent-browser@example.invalid');
    await page.getByLabel('Set a password', { exact: true }).fill(PASSWORD);
    await page
      .locator('form[data-action=signup]')
      .getByRole('button', { name: 'Create account' })
      .click();
    await page.getByRole('heading', { name: 'Check your email.' }).waitFor();
    const activation = f.mail.at(-1).text.match(/https:\/\/\S+/)[0];
    await page.goto(activation);
    await page
      .getByRole('button', { name: 'Activate account', exact: true })
      .click();
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    await page
      .getByLabel('Email', { exact: true })
      .fill('parent-browser@example.invalid');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page
      .locator('form[data-action=signin]')
      .getByRole('button', { name: 'Sign in', exact: true })
      .click();
    await page.waitForURL(ORIGIN + '/parent');
    await page
      .getByRole('link', { name: 'Children’s sign-in', exact: true })
      .click();
    await page
      .getByRole('button', { name: '+ Add a child', exact: true })
      .click();
    await page
      .getByLabel('First name or display name', { exact: true })
      .fill('Sam');
    await page.locator('#family-username').fill('sam-browser');
    await page.getByLabel('Student password', { exact: true }).fill(PASSWORD);
    await page
      .getByRole('checkbox', {
        name: 'I am this child’s parent or authorized guardian.',
      })
      .check();
    await page
      .getByRole('button', { name: 'Create student login', exact: true })
      .click();
    await page
      .locator('[data-family-status]')
      .filter({ hasText: 'Saved.' })
      .waitFor();
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM learners').get().n, 1);
    assert.equal(
      await page.locator('#family-password').count(),
      0,
      'Password is discarded after saving',
    );
    await page.screenshot({
      path: '/tmp/inkwire-family-account-review.png',
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.goto(ORIGIN + '/account?mode=student');
    await page
      .locator('form[data-action=student-signin] fieldset:not([disabled])')
      .waitFor();
    assert.equal(await page.locator('input[type=email]').count(), 0);
    await page
      .getByLabel('Student username', { exact: true })
      .fill('SAM-BROWSER');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page
      .locator('form[data-action=student-signin]')
      .getByRole('button', { name: 'Sign in', exact: true })
      .click();
    await page.waitForURL(ORIGIN + '/student');
    await page.goto(ORIGIN + '/account?manage=1');
    await page
      .getByRole('heading', { name: 'Your account', exact: true })
      .waitFor();
    assert.doesNotMatch(
      await page.locator('[data-account-root]').innerText(),
      /@students\.inkwire|Email verified/,
    );
    assert.equal(
      await page.getByRole('button', { name: '+ Add a child' }).count(),
      0,
    );
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page
      .getByRole('button', { name: 'Email sign-in', exact: true })
      .click();
    await page
      .getByLabel('Email', { exact: true })
      .fill('parent-browser@example.invalid');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page
      .locator('form[data-action=signin]')
      .getByRole('button', { name: 'Sign in', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Reset password', exact: true })
      .waitFor();
    await page
      .getByRole('button', { name: 'Reset password', exact: true })
      .click();
    await page
      .getByLabel('New password', { exact: true })
      .fill('new words across a quiet mountain');
    await page
      .getByRole('button', { name: 'Save new password', exact: true })
      .click();
    await page
      .locator('[data-family-status]')
      .filter({ hasText: 'Saved.' })
      .waitFor();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page
      .getByRole('button', { name: 'Student username', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Forgot password?', exact: true })
      .click();
    await page
      .getByRole('heading', { name: 'Ask your parent for help' })
      .waitFor();
    assert.equal(await page.locator('input[type=email]').count(), 0);
    await page
      .getByRole('button', { name: 'Back to sign in', exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: '/tmp/inkwire-student-signin-mobile.png',
      fullPage: true,
    });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      'No horizontal overflow on mobile',
    );
    assert.equal(
      await page.evaluate(() => localStorage.length + sessionStorage.length),
      0,
      'No credentials stored in browser storage',
    );
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({
      path: '/tmp/inkwire-account-browser-failure.png',
      fullPage: true,
    });
    console.error({
      errors,
      url: page.url(),
      message: await page
        .locator('[data-account-root]')
        .innerText()
        .catch(() => ''),
    });
    throw error;
  } finally {
    await browser.close();
    f.db.close();
  }
});
