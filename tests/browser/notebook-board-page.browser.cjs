const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto');
const http = require('node:http'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const { chromium } = require('playwright'),
  { fixture, origin } = require('../helpers/assignment-fixture.cjs');

test('compact notebook ribbon, selected moved text, and dedicated shared board pages', async () => {
  const f = await fixture(),
    { handleNotebooks } = await import('../../cloudflare/notebooks.mjs'),
    { handleClassBoards } = await import('../../cloudflare/class-boards.mjs'),
    { seedState } = await import('../../src/notebook-sync.mjs');
  const section = randomUUID(),
    pageId = randomUUID(),
    nextSection = randomUUID();
  f.db
    .prepare('INSERT INTO teacher_notebook_sections VALUES(?,?,?,?,0)')
    .run(f.classId, 'teacher', section, 'Lesson 8');
  f.db
    .prepare('INSERT INTO teacher_notebook_sections VALUES(?,?,?,?,0)')
    .run(f.classId, 'teacher', nextSection, 'Lesson 9');
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { inkFrame: { x: 80, y: 70, width: 300 } },
        content: [{ type: 'text', text: 'Move and select this text' }],
      },
    ],
  };
  f.db
    .prepare(
      "INSERT INTO teacher_notebook_pages VALUES(?,?,?,?,?,'note',?,?,1,0)",
    )
    .run(
      f.classId,
      'teacher',
      pageId,
      section,
      'Lesson notes',
      JSON.stringify(doc),
      seedState(doc),
    );
  const server = http.createServer(async (req, res) => {
    try {
      let pathname = new URL(req.url, 'http://local').pathname;
      if (pathname === '/notebooks') pathname = '/notebooks.html';
      if (pathname === '/board-embed') pathname = '/board-embed.html';
      const file = path.resolve('dist', '.' + pathname);
      if (!file.startsWith(path.resolve('dist') + path.sep))
        throw Error('Path');
      const bytes = await fs.readFile(file);
      res.setHeader(
        'Content-Type',
        file.endsWith('.js') || file.endsWith('.mjs')
          ? 'text/javascript'
          : file.endsWith('.css')
            ? 'text/css'
            : file.endsWith('.png')
              ? 'image/png'
              : file.endsWith('.woff2')
                ? 'font/woff2'
                : 'text/html',
      );
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
        ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
        : {}),
    }),
    context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    page = await context.newPage(),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  await context.route('**/api/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      user = f.users[req.headers()['x-fixture-role'] || 'teacher'];
    const request = new Request(origin + url.pathname + url.search, {
      method: req.method(),
      headers: {
        ...Object.fromEntries(
          Object.entries(req.headers()).filter(
            ([k]) =>
              !['origin', 'host', 'content-length'].includes(k.toLowerCase()),
          ),
        ),
        Origin: origin,
      },
      ...(req.method() === 'POST' ? { body: req.postDataBuffer() } : {}),
    });
    let response;
    if (url.pathname.startsWith('/api/notebooks'))
      response = await handleNotebooks(request, f.env, user);
    else if (url.pathname.startsWith('/api/class-boards'))
      response = await handleClassBoards(request, f.env, user);
    else
      response = Response.json({
        user: { ...user, name: 'Teacher' },
        notifications: [],
      });
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  try {
    await page.goto(
      base +
        '/notebooks?' +
        new URLSearchParams({
          notebookId: f.classId + '.teacher',
          sectionId: section,
          pageId,
        }),
    );
    await page.locator('.folio-text-frame').waitFor();
    const { LIVE_TEACHING } = await import('../../dist/product.mjs');
    assert.equal(
      await page
        .getByRole('link', { name: 'Teacher tools', exact: true })
        .isVisible(),
      LIVE_TEACHING,
      'Only Live exposes the teaching desk from a notebook',
    );
    const ribbon = page.locator('#note-toolbar');
    assert.ok(
      (await ribbon.boundingBox()).height < 105,
      'The ribbon uses less than 105px',
    );
    const line = await page
      .locator('.note-font-row,.note-character-row,.note-paragraph-group')
      .evaluateAll((els) =>
        els
          .filter((el) => el.getBoundingClientRect().height)
          .map((el) => el.getBoundingClientRect().top),
      );
    assert.ok(
      Math.max(...line) - Math.min(...line) < 10,
      'All text controls share one row',
    );
    const handle = page.getByRole('button', { name: 'Move text', exact: true });
    await page.locator('.folio-text-frame').hover();
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + 120,
      box.y + box.height / 2 + 80,
      { steps: 10 },
    );
    await page.mouse.up();
    assert.equal(
      await page.evaluate(() => getSelection().toString()),
      'Move and select this text',
    );
    await page.screenshot({ path: '/tmp/inkwire-compact-ribbon.png' });
    await page.keyboard.type('Selected text replaced');
    assert.equal(
      await page.locator('.ink-paragraph-content').first().innerText(),
      'Selected text replaced',
    );
    await page.getByRole('button', { name: 'Fonts', exact: true }).click();
    await page.locator('.text-tools-popover:popover-open').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Text color', exact: true }).click();
    await page.locator('.text-tools-popover:popover-open').waitFor();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 700, height: 900 });
    assert.ok((await ribbon.boundingBox()).height < 105);
    assert.equal(
      await page
        .locator('.notebook-ribbon-options')
        .evaluate((el) => getComputedStyle(el).overflowX),
      'auto',
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#notebook-sync').click();
    await page.locator('#notebook-sync[data-sync-state=saved]').waitFor();
    await page.locator('#insert-live-board').click();
    await page.locator('[data-template=reading-wall]').click();
    const form = page.locator('.board-create-settings');
    assert.equal(await form.locator('[data-board-layout]').count(), 0);
    await form.locator('[name=title]').fill('Reading together');
    await form.locator('[name=background]').selectOption('sand');
    await form.locator('.board-setup-preview').waitFor();
    assert.match(
      await form.locator('.board-setup-preview').innerText(),
      /Reading together/,
    );
    await page.screenshot({ path: '/tmp/inkwire-board-setup-preview.png' });
    await form
      .getByRole('button', { name: 'Create board page', exact: true })
      .click();
    await page
      .locator('#class-board-host [data-board-title]')
      .filter({ hasText: 'Reading together' })
      .waitFor();
    assert.equal(await page.locator('#note-editor').isVisible(), false);
    assert.equal(await ribbon.isVisible(), false);
    assert.equal(await page.locator('.notebook-live-board').count(), 0);
    assert.equal(
      await page
        .getByRole('button', { name: 'Remove from page', exact: true })
        .count(),
      0,
    );
    const area = await page.locator('.folio-content').boundingBox(),
      boardArea = await page.locator('#class-board-host').boundingBox();
    assert.ok(Math.abs(area.width - boardArea.width) < 3);
    assert.ok(
      boardArea.height > area.height - 65,
      'Board fills the notebook page',
    );
    assert.equal(
      f.db.prepare('SELECT COUNT(*) AS n FROM teacher_notebook_pages').get().n,
      2,
    );
    assert.match(
      f.db
        .prepare('SELECT document_json FROM teacher_notebook_pages WHERE id=?')
        .get(pageId).document_json,
      /Selected text replaced/,
    );
    await page.screenshot({ path: '/tmp/inkwire-dedicated-board-page.png' });
    await page
      .getByRole('button', { name: 'Share with class', exact: true })
      .first()
      .click();
    await page
      .getByRole('button', { name: 'End live board', exact: true })
      .first()
      .waitFor();
    for (const learner of [f.learnerId, f.otherLearner]) {
      const row = f.db
        .prepare(
          'SELECT title,section_id FROM notebook_pages WHERE learner_id=?',
        )
        .get(learner);
      assert.equal(row.title, 'Reading together');
      assert.equal(row.section_id, section);
    }
    const studentPage = f.db
        .prepare('SELECT id FROM notebook_pages WHERE learner_id=?')
        .get(f.learnerId).id,
      student = await context.newPage();
    await student.setExtraHTTPHeaders({ 'x-fixture-role': 'student' });
    await student.goto(
      base +
        '/notebooks?' +
        new URLSearchParams({
          notebookId: f.classId + '.' + f.learnerId,
          sectionId: section,
          pageId: studentPage,
        }),
    );
    await student.locator('#class-board-host [data-add-board-post]').waitFor();
    assert.equal(await student.locator('#note-toolbar').isVisible(), false);
    assert.equal(await student.locator('[data-board-cog]').count(), 0);
    const teacherCopy = await context.newPage();
    await teacherCopy.goto(
      base +
        '/notebooks?' +
        new URLSearchParams({
          notebookId: f.classId + '.' + f.learnerId,
          sectionId: section,
          pageId: studentPage,
        }),
    );
    await teacherCopy
      .locator('[data-board-state][data-state=active]')
      .waitFor();
    for (const control of [
      '[data-board-launch]',
      '[data-board-cog]',
      '[data-board-move]',
      '[data-story-end]',
    ])
      assert.equal(
        await teacherCopy.locator(control).count(),
        0,
        'Teacher controls are absent when viewing a student notebook',
      );
    assert.equal(
      await teacherCopy.locator('[data-board-state]').innerText(),
      'Active',
    );
    const popupPromise = teacherCopy.waitForEvent('popup');
    await teacherCopy.locator('[data-board-new-window]').click();
    const popup = await popupPromise;
    await popup.waitForURL('**/board-embed?**');
    assert.equal(new URL(popup.url()).searchParams.get('view'), 'student');
    await popup.locator('[data-board-state][data-state=active]').waitFor();
    for (const control of [
      '[data-board-launch]',
      '[data-board-cog]',
      '[data-board-move]',
    ])
      assert.equal(await popup.locator(control).count(), 0);
    await popup.close();
    await page
      .getByRole('button', { name: 'End live board', exact: true })
      .first()
      .click();
    await page
      .getByRole('button', { name: 'Redeploy live board', exact: true })
      .first()
      .waitFor();
    await student.locator('[data-board-refresh]').click();
    await student.waitForFunction(
      () =>
        document.querySelector('#class-board-host')?.dataset.storySnapshot ===
        'true',
    );
    assert.equal(
      await student.locator('[data-add-board-post]').isDisabled(),
      true,
    );
    assert.equal(
      await student.locator('[data-board-state]').innerText(),
      'Ended',
    );
    assert.equal(await student.locator('[data-story-live]').isVisible(), false);
    await teacherCopy.locator('[data-board-refresh]').click();
    await teacherCopy.locator('[data-board-state][data-state=ended]').waitFor();
    assert.equal(
      await teacherCopy.locator('[data-add-board-post]').isDisabled(),
      true,
    );
    await page
      .getByRole('button', { name: 'Redeploy live board', exact: true })
      .first()
      .click();
    await page
      .getByRole('button', { name: 'End live board', exact: true })
      .first()
      .waitFor();
    for (const copy of [student, teacherCopy]) {
      await copy.locator('[data-board-refresh]').click();
      await copy.locator('[data-board-state][data-state=active]').waitFor();
      assert.equal(
        await copy.locator('[data-add-board-post]').isEnabled(),
        true,
      );
      await copy.close();
    }
    await page
      .getByRole('button', { name: 'Move board page', exact: true })
      .click();
    const move = page.locator('.notebook-action-dialog[open]');
    await move.locator('select').selectOption(nextSection);
    await move.getByRole('button', { name: 'Move page', exact: true }).click();
    await move.waitFor({ state: 'hidden' });
    const boardPageId = new URL(page.url()).searchParams.get('pageId');
    assert.equal(
      f.db
        .prepare('SELECT section_id FROM teacher_notebook_pages WHERE id=?')
        .get(boardPageId).section_id,
      nextSection,
    );
    await page.reload();
    await page.locator('#class-board-host [data-board-title]').waitFor();
    assert.equal(await page.locator('#note-editor').isVisible(), false);
    async function insert(title, template = 'venn-diagram') {
      await page.locator('#insert-live-board').click();
      await page.locator('[data-template=' + template + ']').click();
      const setup = page.locator('.board-create-settings');
      await setup.locator('[name=title]').fill(title);
      await setup
        .getByRole('button', { name: 'Create board page', exact: true })
        .click();
      await page
        .locator('#class-board-host [data-board-title]')
        .filter({ hasText: title })
        .waitFor();
      assert.equal(await page.locator('.notebook-live-board').count(), 0);
      assert.equal(await page.locator('#note-editor').isVisible(), false);
      return new URL(page.url()).searchParams.get('pageId');
    }
    const second = await insert('Second board');
    assert.notEqual(second, boardPageId);
    assert.equal(
      f.db.prepare('SELECT COUNT(*) AS n FROM teacher_notebook_pages').get().n,
      3,
    );
    assert.equal(
      f.db
        .prepare('SELECT section_id FROM teacher_notebook_pages WHERE id=?')
        .get(second).section_id,
      nextSection,
    );
    await page.goto(
      base +
        '/notebooks?' +
        new URLSearchParams({
          notebookId: f.classId + '.teacher',
          sectionId: section,
          pageId,
        }),
    );
    await page.locator('.ink-paragraph-content').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Saved before insert.');
    const third = await insert('From a notes page', 'reading-wall');
    assert.notEqual(third, pageId);
    assert.match(
      f.db
        .prepare('SELECT document_json FROM teacher_notebook_pages WHERE id=?')
        .get(pageId).document_json,
      /Saved before insert/,
    );
    // A teacher viewing a student's notebook follows the exact same new-page flow.
    await page.goto(
      base +
        '/notebooks?' +
        new URLSearchParams({
          notebookId: f.classId + '.' + f.learnerId,
          sectionId: section,
          pageId: studentPage,
        }),
    );
    await page.locator('#class-board-host [data-board-title]').waitFor();
    const count = f.db
      .prepare('SELECT COUNT(*) AS n FROM notebook_pages WHERE learner_id=?')
      .get(f.learnerId).n;
    const learnerBoard = await insert('Student notebook board');
    assert.notEqual(learnerBoard, studentPage);
    assert.equal(
      f.db
        .prepare('SELECT COUNT(*) AS n FROM notebook_pages WHERE learner_id=?')
        .get(f.learnerId).n,
      count + 1,
    );
    assert.equal(
      f.db.prepare('SELECT COUNT(*) AS n FROM teacher_notebook_pages').get().n,
      4,
    );
    await page.locator('#insert-live-board').click();
    await page.locator('[data-template=venn-diagram]').click();
    await page.locator('[data-template-cancel]').click();
    assert.equal(new URL(page.url()).searchParams.get('pageId'), learnerBoard);
    assert.equal(
      f.db
        .prepare('SELECT COUNT(*) AS n FROM notebook_pages WHERE learner_id=?')
        .get(f.learnerId).n,
      count + 1,
      'Cancel does not create an empty page',
    );
    // An old desktop window can have extra board references saved only on-device.
    const sync = await import('../../src/notebook-sync.mjs'),
      currentRow = f.db
        .prepare(
          'SELECT y_state FROM notebook_pages WHERE id=? AND learner_id=?',
        )
        .get(learnerBoard, f.learnerId),
      extra = JSON.parse(
        f.db
          .prepare(
            'SELECT document_json FROM teacher_notebook_pages WHERE id=?',
          )
          .get(second).document_json,
      ).content[0];
    const pending = sync.appendState(currentRow.y_state, [extra]),
      draftKey =
        'teacher:' + f.classId + '.' + f.learnerId + ':' + learnerBoard;
    await page.evaluate(
      async ({ draftKey, bytes }) => {
        await new Promise((resolve, reject) => {
          const request = indexedDB.open('inkwire-notebook-recovery-v1', 1);
          request.onupgradeneeded = () =>
            request.result.createObjectStore('drafts');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result,
              tx = db.transaction('drafts', 'readwrite');
            tx.objectStore('drafts').put(new Uint8Array(bytes), draftKey);
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        });
      },
      { draftKey, bytes: [...pending.state] },
    );
    await page.reload();
    await page
      .locator('#class-board-host [data-board-title]')
      .filter({ hasText: 'Student notebook board' })
      .waitFor();
    assert.equal(await page.locator('#note-editor').isVisible(), false);
    assert.equal(
      f.db
        .prepare('SELECT COUNT(*) AS n FROM notebook_pages WHERE learner_id=?')
        .get(f.learnerId).n,
      count + 2,
    );
    assert.equal(
      await page
        .locator('#page-list')
        .getByRole('button', { name: 'Second board', exact: true })
        .count(),
      1,
    );
    assert.equal(await page.locator('#hub-error').isVisible(), false);
    await page.reload();
    await page.locator('#class-board-host [data-board-title]').waitFor();
    assert.equal(
      f.db
        .prepare('SELECT COUNT(*) AS n FROM notebook_pages WHERE learner_id=?')
        .get(f.learnerId).n,
      count + 2,
    );
    assert.equal(await page.locator('#hub-error').isVisible(), false);
    // The sidebar file action stays available on board pages and inserts into a fresh note.
    const beforeFiles = f.db
      .prepare('SELECT COUNT(*) AS n FROM notebook_pages WHERE learner_id=?')
      .get(f.learnerId).n;
    const boardDocument = f.db
      .prepare(
        'SELECT document_json FROM notebook_pages WHERE id=? AND learner_id=?',
      )
      .get(learnerBoard, f.learnerId).document_json;
    assert.equal(await page.locator('#add-printout').isVisible(), true);
    const chooserPromise = page.waitForEvent('filechooser');
    await page.locator('#add-printout').click();
    await (await chooserPromise).setFiles([]);
    assert.equal(
      new URL(page.url()).searchParams.get('pageId'),
      learnerBoard,
      'Cancelling a file selection keeps the board open',
    );
    assert.equal(
      f.db
        .prepare('SELECT COUNT(*) AS n FROM notebook_pages WHERE learner_id=?')
        .get(f.learnerId).n,
      beforeFiles,
    );
    await page.locator('#printout-file').setInputFiles({
      name: 'lesson-image.png',
      mimeType: 'image/png',
      buffer: await fs.readFile(path.resolve('dist/assets/favicon-32.png')),
    });
    await page.locator('.notebook-file').waitFor();
    await page.locator('#notebook-sync[data-sync-state=saved]').waitFor();
    const filePage = new URL(page.url()).searchParams.get('pageId');
    assert.notEqual(filePage, learnerBoard);
    assert.equal(
      f.db
        .prepare('SELECT COUNT(*) AS n FROM notebook_pages WHERE learner_id=?')
        .get(f.learnerId).n,
      beforeFiles + 1,
    );
    const inserted = f.db
      .prepare(
        'SELECT section_id,document_json FROM notebook_pages WHERE id=? AND learner_id=?',
      )
      .get(filePage, f.learnerId);
    assert.equal(inserted.section_id, section);
    assert.match(inserted.document_json, /lesson-image.png/);
    assert.equal(
      f.db
        .prepare(
          'SELECT document_json FROM notebook_pages WHERE id=? AND learner_id=?',
        )
        .get(learnerBoard, f.learnerId).document_json,
      boardDocument,
    );
    assert.equal(await page.locator('#add-printout').isVisible(), true);
    assert.equal(await page.locator('#hub-error').isVisible(), false);
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({ path: '/tmp/inkwire-notebook-board-failure.png' });
    console.error({
      errors,
      hub: await page.locator('#hub-error').textContent(),
    });
    throw error;
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    f.db.close();
  }
});
