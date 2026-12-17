const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto'),
  { chromium } = require('playwright'),
  { build } = require('esbuild');
const { fixture, origin } = require('../helpers/assignment-fixture.cjs');
const helpers = {
  json: (v, s = 200) => Response.json(v, { status: s }),
  fail: (message, s = 400) => Response.json({ message }, { status: s }),
  readJSON: (r) => r.json(),
};
test('class palettes, cover extraction and calendar Zoom links work under workspace CSP; Venn creation asks for categories without layout choices', async () => {
  const f = await fixture(),
    { handleClasses } = await import('../../cloudflare/classes.mjs'),
    { handleClassBoards } = await import('../../cloudflare/class-boards.mjs'),
    { defaults, generateLessons } = await import('../../dist/course-model.mjs');
  const second = randomUUID(),
    course = {
      ...defaults('Reading'),
      weeks: 2,
      startDate: '2026-11-20',
      classPalette: { id: 'ocean' },
    };
  course.lessons = generateLessons(course);
  course.lessons[0].date = '2026-11-20';
  course.lessons[1].date = '2026-11-21';
  f.db
    .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
    .run(f.classId, JSON.stringify(course), 'teacher');
  f.db
    .prepare(
      'INSERT INTO classes(id,owner_id,name,subject,request_id,created_at) VALUES(?,?,?,?,?,0)',
    )
    .run(second, 'teacher', 'Forest reading group', 'English', randomUUID());
  f.db
    .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
    .run(
      second,
      JSON.stringify({ ...course, classPalette: { id: 'rose' } }),
      'teacher',
    );
  f.env.ZOOM_ENABLED = 'true';
  f.db
    .prepare(
      'INSERT INTO zoom_weekly_meetings(class_id,weekday,meeting_id,join_url,passcode,updated_by,updated_at) VALUES(?,?,?,?,?,?,0)',
    )
    .run(
      f.classId,
      5,
      '12345678901',
      'https://zoom.us/j/12345678901?pwd=fictional',
      'test-code',
      'teacher',
    );
  const bundle = await build({
    stdin: {
      contents: `import {chooseLiveBoardTemplate} from './src/live-board-template-picker.mjs';document.querySelector('button').onclick=async()=>{const choice=await chooseLiveBoardTemplate();if(choice){const response=await fetch('/api/class-boards/classes/${f.classId}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'create',...choice,requestId:crypto.randomUUID(),expectedUserId:'teacher'})});document.querySelector('output').textContent=JSON.stringify(await response.json());}};`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: 'esm',
  });
  const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
        ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
        : {}),
    }),
    page = await browser.newPage({ viewport: { width: 1440, height: 1100 } }),
    errors = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  const csp =
    "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; form-action 'self'";
  await page.route('**/*.html', async (route) => {
    if (new URL(route.request().url()).pathname === '/picker-test.html')
      return route.fulfill({
        contentType: 'text/html',
        headers: { 'Content-Security-Policy': csp },
        body: '<meta charset="utf-8"><link rel="stylesheet" href="accounts.css"><link rel="stylesheet" href="fonts/ink-note-fonts.css"><link rel="stylesheet" href="brand.css"><link rel="stylesheet" href="class-boards.css"><link rel="stylesheet" href="story-mountain.css"><link rel="stylesheet" href="flagship-boards.css"><button>Choose activity</button><output></output><script type="module" src="/picker-test.js"></script>',
      });
    const response = await route.fetch();
    return route.fulfill({
      response,
      headers: { ...response.headers(), 'Content-Security-Policy': csp },
    });
  });
  await page.route('**/picker-test.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: bundle.outputFiles[0].text,
    }),
  );
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      request = new Request(origin + url.pathname + url.search, {
        method: req.method(),
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        ...(req.method() === 'POST' ? { body: req.postDataBuffer() } : {}),
      });
    let response;
    if (url.pathname.startsWith('/api/classes'))
      response = await handleClasses(request, f.env, f.users.teacher, helpers);
    else if (url.pathname.startsWith('/api/class-boards'))
      response = await handleClassBoards(request, f.env, f.users.teacher);
    else if (url.pathname === '/api/enrollment/mine')
      response = Response.json({
        classes: [
          {
            id: f.classId,
            name: 'Literature',
            classPalette: { id: 'periwinkle' },
          },
        ],
        learner: { id: f.learnerId },
        children: [
          {
            id: f.learnerId,
            name: 'Learner',
            classes: [
              {
                id: f.classId,
                name: 'Literature',
                classPalette: { id: 'periwinkle' },
              },
            ],
          },
        ],
      });
    else if (url.pathname === '/api/account/preferences')
      response = Response.json({ timeZone: 'Asia/Bangkok' });
    else if (url.pathname.endsWith('/roster'))
      response = Response.json({ students: [] });
    else response = Response.json({}, { status: 404 });
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  try {
    await page.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/teacher.html?view=calendar',
    );
    const calendar = page.locator('#teacher-calendar');
    await calendar.locator('[data-cal=month]').fill('2026-11');
    await calendar.locator('.calendar-lesson').first().waitFor();
    const first = calendar
        .locator(`[data-calendar-class="${f.classId}"]`)
        .first(),
      other = calendar.locator(`[data-calendar-class="${second}"]`).first();
    assert.notEqual(
      await first.evaluate((el) => getComputedStyle(el).backgroundColor),
      await other.evaluate((el) => getComputedStyle(el).backgroundColor),
      'class colours survive the production style CSP',
    );
    assert.equal(
      await first
        .locator('.calendar-event')
        .evaluate((el) => getComputedStyle(el).backgroundImage),
      'none',
    );
    const zoom = first.getByRole('link', { name: /Join Zoom lesson/ });
    assert.match(await zoom.getAttribute('href'), /12345678901\?pwd=fictional/);
    assert.equal(await zoom.getAttribute('target'), '_blank');
    assert.equal(await zoom.locator('button').count(), 0);
    assert.notEqual(
      await first.evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgba(0, 0, 0, 0)',
    );
    assert.notEqual(
      await first.evaluate((el) => getComputedStyle(el).borderLeftColor),
      'rgb(255, 255, 255)',
    );
    const before = await zoom.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    await zoom.hover();
    await page.waitForTimeout(220);
    assert.notEqual(
      await zoom.evaluate((el) => getComputedStyle(el).backgroundColor),
      before,
    );
    await calendar.locator('[data-calendar-mode=agenda]').click();
    assert.ok(await calendar.locator('.calendar-zoom').count());
    await page.evaluate(
      () => (document.documentElement.dataset.lmsTheme = 'dark'),
    );
    assert.notEqual(
      await first.evaluate((el) => getComputedStyle(el).backgroundColor),
      await other.evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await page.evaluate(
      () => (document.documentElement.dataset.lmsTheme = 'light'),
    );
    await calendar.locator('[data-calendar-mode=month]').click();
    await page.screenshot({
      path: '/tmp/inkwire-calendar-class-colours.png',
      fullPage: true,
    });
    await page.locator('[data-teacher-view=classes]').click();
    await page.locator('#selected-class').selectOption(f.classId);
    await page.locator('#selected-class-settings summary').click();
    await page.locator('#class-colours').click();
    const dialog = page.locator('.class-palette-dialog');
    await dialog.waitFor();
    assert.equal(await dialog.locator('.class-palette-preview').count(), 2);
    await dialog.locator('[data-palette=tidal-flame]').click();
    assert.notEqual(
      await dialog
        .locator('[data-preview-mode=light]')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      await dialog
        .locator('[data-preview-mode=dark]')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await page.screenshot({ path: '/tmp/inkwire-paired-palettes.png' });
    await dialog.locator('[data-palette=periwinkle]').click();
    await dialog
      .getByRole('button', { name: 'Save class colours', exact: true })
      .click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(
      JSON.parse(
        f.db
          .prepare('SELECT content FROM course_overviews WHERE class_id=?')
          .get(f.classId).content,
      ).classPalette.id,
      'periwinkle',
    );
    const nav = page.locator('[data-teacher-view=classes]');
    assert.equal(await nav.getAttribute('data-class-theme'), f.classId);
    assert.equal(
      await nav.evaluate((el) =>
        getComputedStyle(el).getPropertyValue('--class-accent').trim(),
      ),
      await page
        .locator('#class-workspace')
        .evaluate((el) =>
          getComputedStyle(el).getPropertyValue('--class-accent').trim(),
        ),
    );
    assert.ok(
      !(
        await nav.evaluate(
          (el) => getComputedStyle(el, '::after').backgroundImage,
        )
      ).includes('145, 240, 216'),
      'global Classes indicator uses class colours',
    );
    await page.locator('#selected-class-settings summary').click();
    await page.locator('#class-colours').click();
    await dialog
      .locator('[data-class-cover]')
      .setInputFiles('dist/assets/board-backgrounds/sand.png');
    await dialog.locator('[data-palette=cover]').waitFor();
    assert.equal(
      await dialog.locator('[data-palette=cover]').getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      await dialog
        .locator('.class-palette-preview img')
        .first()
        .evaluate((el) => el.complete && el.naturalWidth > 0),
      true,
    );
    await page.screenshot({ path: '/tmp/inkwire-class-palette-cover.png' });
    await dialog
      .getByRole('button', { name: 'Save class colours', exact: true })
      .click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(
      JSON.parse(
        f.db
          .prepare('SELECT content FROM course_overviews WHERE class_id=?')
          .get(f.classId).content,
      ).classPalette.id,
      'cover',
    );
    assert.equal(
      JSON.parse(
        f.db
          .prepare('SELECT content FROM course_overviews WHERE class_id=?')
          .get(second).content,
      ).classPalette.id,
      'rose',
    );
    await page.locator('[data-teacher-view=today]').click();
    const classRow = page.locator('.today-class-row').first();
    await classRow.waitFor();
    assert.ok(
      await classRow.evaluate((el) =>
        getComputedStyle(el).getPropertyValue('--class-accent').trim(),
      ),
      'Dashboard cards keep class tokens under CSP',
    );
    for (const role of ['student', 'parent']) {
      await page.goto(
        (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
          '/' +
          role +
          '.html',
      );
      const member = page.locator('.member-class').first();
      await member.waitFor();
      assert.ok(
        await member.evaluate((el) =>
          getComputedStyle(el).getPropertyValue('--class-accent').trim(),
        ),
        role + ' class card keeps its palette under CSP',
      );
      assert.notEqual(
        await member.evaluate((el) => getComputedStyle(el).borderLeftColor),
        'rgb(255, 255, 255)',
      );
    }
    await page.goto(
      (process.env.INKWIRE_TEST_BASE_URL || 'http://127.0.0.1:8788') +
        '/picker-test.html',
    );
    await page.getByRole('button', { name: 'Choose activity' }).click();
    await page.locator('[data-template=venn-diagram]').click();
    const setup = page.locator('.board-create-settings');
    assert.equal(await setup.locator('[data-board-layout]').count(), 0);
    assert.equal(await page.locator('.live-template-grid').isVisible(), false);
    assert.equal(await setup.locator('[name=prompt]').isVisible(), false);
    assert.equal(
      await setup.locator('[name=heading-s1]').inputValue(),
      'Category A',
    );
    assert.equal(
      await setup.locator('[name=heading-s3]').inputValue(),
      'Category B',
    );
    await setup.locator('[name=heading-s1]').fill('Ocean');
    await setup.locator('[name=heading-s3]').fill('Forest');
    await setup.locator('[name=background]').selectOption('sand');
    await page.screenshot({ path: '/tmp/inkwire-venn-simple-setup.png' });
    await setup.getByRole('button', { name: 'Create board page' }).click();
    await page.locator('output').filter({ hasText: 'id' }).waitFor();
    const created = JSON.parse(await page.locator('output').textContent());
    const object = await f.env.WORKSHEETS.get(
        `class-boards/${f.classId}/${created.id}/board.json`,
      ),
      board = JSON.parse(new TextDecoder().decode(await object.arrayBuffer()));
    assert.deepEqual(board.sectionLabels, {
      s1: 'Ocean',
      s2: 'Both',
      s3: 'Forest',
    });
    assert.equal(board.layout, 'activity');
    assert.equal(board.background, 'sand');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    f.db.close();
  }
});
