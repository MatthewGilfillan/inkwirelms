const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto'),
  http = require('node:http'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const { chromium } = require('playwright');
const { fixture, origin } = require('../helpers/assignment-fixture.cjs');
test('Story Mountain keeps five stage columns, a stationary centered summit, and movable responses', async () => {
  const f = await fixture(),
    { handleClassBoards } = await import('../../cloudflare/class-boards.mjs');
  let who = 'student';
  const prefix = '/api/class-boards/classes/' + f.classId;
  async function api(role, suffix = '', body) {
    const response = await handleClassBoards(
        new Request(origin + prefix + suffix, {
          method: body ? 'POST' : 'GET',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          ...(body
            ? {
                body: JSON.stringify({
                  expectedUserId: f.users[role].id,
                  requestId: randomUUID(),
                  ...body,
                }),
              }
            : {}),
        }),
        f.env,
        f.users[role],
      ),
      value = await response.json();
    assert.ok(response.ok, JSON.stringify(value));
    return value;
  }
  const { id } = await api('teacher', '', {
      action: 'create',
      template: 'story-mountain',
      title: 'The missing lantern',
    }),
    { board } = await api('teacher', '/' + id);
  await api('teacher', '/' + id, {
    action: 'settings',
    ...board,
    published: true,
    open: true,
    exitQuestion: '',
    settingsVersion: board.settingsVersion,
  });
  for (const stage of [
    'exposition',
    'rising',
    'climax',
    'falling',
    'resolution',
  ])
    await api('student', '/' + id, {
      action: 'post',
      stage,
      title: stage + ' event',
      text: 'An event from our fictional story.',
      reasoning: 'Explain how the event fits this plot stage.',
    });
  for (let i = 0; i < 8; i++)
    await api('student', '/' + id, {
      action: 'post',
      stage: 'rising',
      title: 'Challenge ' + i,
      text: 'Another challenge increases the tension.',
    });
  const server = http.createServer(async (req, res) => {
    try {
      const file = path.resolve(
        'dist',
        '.' + new URL(req.url, 'http://local').pathname,
      );
      if (!file.startsWith(path.resolve('dist') + path.sep))
        throw Error('Path');
      res.setHeader(
        'Content-Type',
        file.endsWith('.js')
          ? 'text/javascript'
          : file.endsWith('.css')
            ? 'text/css'
            : file.endsWith('.png')
              ? 'image/png'
              : 'text/html',
      );
      res.end(await fs.readFile(file));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port,
    browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
        ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
        : {}),
    }),
    page = await browser.newPage({ viewport: { width: 1600, height: 1050 } }),
    errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      response = await handleClassBoards(
        new Request(origin + url.pathname + url.search, {
          method: req.method(),
          headers: {
            ...Object.fromEntries(
              Object.entries(req.headers()).filter(
                ([k]) =>
                  !['origin', 'host', 'content-length'].includes(
                    k.toLowerCase(),
                  ),
              ),
            ),
            Origin: origin,
          },
          ...(req.method() === 'POST' ? { body: req.postDataBuffer() } : {}),
        }),
        f.env,
        f.users[who],
      );
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  try {
    await page.goto(
      base +
        '/board-embed.html?' +
        new URLSearchParams({ classId: f.classId, boardId: id }),
    );
    await page.locator('.mountain-wall').waitFor();
    assert.deepEqual(
      await page.locator('.mountain-wall-stage>header h3').allTextContents(),
      ['Exposition', 'Rising action', 'Climax', 'Falling action', 'Resolution'],
    );
    assert.equal(await page.locator('.story-map-scroll').isVisible(), false);
    const summit = await page.locator('[data-mountain-summit]').boundingBox(),
      climax = await page
        .locator('[data-stage-drop=climax]>header')
        .boundingBox();
    assert.ok(
      Math.abs(summit.x - (climax.x + climax.width / 2)) < 2,
      'Summit and Climax column share a center line',
    );
    const sceneBefore = await page
      .locator('.mountain-wall-scene img')
      .boundingBox();
    await page
      .locator('[aria-label="Rising action responses"]')
      .evaluate((el) => (el.scrollTop = 400));
    assert.deepEqual(
      await page.locator('.mountain-wall-scene img').boundingBox(),
      sceneBefore,
      'Mountain does not move while responses scroll',
    );
    await page.locator('[data-add-stage=climax]').click();
    const composer = page.locator('[data-board-composer]');
    assert.equal(await composer.locator('[name=stage]').inputValue(), 'climax');
    assert.deepEqual(
      await composer
        .locator('input:visible,textarea:visible,select:visible')
        .evaluateAll((fields) => fields.map((f) => f.name)),
      ['title', 'text'],
      'Only title and body are shown by default',
    );
    await composer
      .locator('[name=text]')
      .fill('Mira decides to guide the boat with the lantern.');
    await page.screenshot({
      path: '/tmp/inkwire-story-mountain-simple-composer.png',
    });
    await page.locator('[data-post-submit]').click();
    await page.locator('.board-compose-dialog').waitFor({ state: 'hidden' });
    await page.locator('[data-add-stage=rising]').click();
    await composer.locator('.mountain-composer-extras summary').click();
    await composer.locator('[name=text]').fill('Mira hears a boat in the fog.');
    await composer.locator('[name=evidence]').fill('A distant bell rings.');
    await composer
      .locator('[name=reasoning]')
      .fill('The approaching boat increases the tension.');
    await page
      .getByRole('button', { name: 'Close response and keep draft' })
      .click();
    await page.locator('[data-add-stage=rising]').click();
    assert.equal(
      await composer.locator('.mountain-composer-extras').getAttribute('open'),
      null,
      'Extensions start collapsed when reopened',
    );
    await composer.locator('.mountain-composer-extras summary').click();
    assert.equal(
      await composer.locator('[name=evidence]').inputValue(),
      'A distant bell rings.',
    );
    await composer.locator('.mountain-composer-extras summary').click();
    await page.locator('[data-post-submit]').click();
    await page.locator('.board-compose-dialog').waitFor({ state: 'hidden' });
    const extended = (await api('teacher', '/' + id)).board.posts.find(
      (p) => p.text === 'Mira hears a boat in the fog.',
    );
    assert.equal(extended.evidence, 'A distant bell rings.');
    assert.equal(
      extended.reasoning,
      'The approaching boat increases the tension.',
    );
    assert.equal(extended.stage, 'rising');
    const card = page
      .locator('[data-stage-drop=climax] [data-post-card]')
      .filter({ hasText: 'Mira decides' });
    await card.locator('summary').click();
    await card.locator('[data-move-stage]').selectOption('falling');
    await page
      .locator('[data-stage-drop=falling] [data-post-card]')
      .filter({ hasText: 'Mira decides' })
      .waitFor();
    assert.equal(
      (await api('teacher', '/' + id)).board.posts.find((p) =>
        p.text.startsWith('Mira decides'),
      ).stage,
      'falling',
    );
    assert.equal(
      await page.locator('[data-story-stage]').count(),
      0,
      'The redundant plot stage filter is removed',
    );
    assert.equal(
      await page.locator('.mountain-wall-stage').count(),
      5,
      'All five columns remain aligned with the summit',
    );
    await page.locator('[data-story-list]').click();
    assert.equal(await page.locator('.mountain-wall').count(), 0);
    await page.locator('[data-story-list]').click();
    await page.locator('.mountain-wall').waitFor();
    await page
      .getByRole('button', { name: 'Enter fullscreen', exact: true })
      .click();
    await page.waitForFunction(() => !!document.fullscreenElement);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: '/tmp/inkwire-story-mountain-five-columns.png',
    });
    await page
      .getByRole('button', { name: 'Exit fullscreen', exact: true })
      .click();
    await page.setViewportSize({ width: 1024, height: 768 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page
      .locator('.mountain-wall-scroll')
      .evaluate((el) => (el.scrollLeft = 200));
    const peak = await page.locator('[data-mountain-summit]').boundingBox(),
      heading = await page
        .locator('[data-stage-drop=climax]>header')
        .boundingBox();
    assert.ok(Math.abs(peak.x - heading.x - heading.width / 2) < 2);
    await page.screenshot({ path: '/tmp/inkwire-story-mountain-ipad.png' });
    await api('teacher', '/' + id, { action: 'snapshot' });
    await page.reload();
    await page.locator('.mountain-wall').waitFor();
    assert.equal(await page.locator('[data-add-stage]').count(), 0);
    const readOnly = page
      .locator('[data-post-card],[data-snapshot-card]')
      .first();
    await readOnly.locator('summary').click();
    await readOnly.locator('[data-expand-response]').click();
    await page.locator('.story-response-dialog[open]').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
    f.db.close();
  }
});
