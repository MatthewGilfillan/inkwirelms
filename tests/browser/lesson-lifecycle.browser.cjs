const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  { randomUUID } = require('node:crypto'),
  http = require('node:http'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const { chromium } = require('playwright'),
  { fixture, origin } = require('../helpers/assignment-fixture.cjs');
test('teacher starts and ends a lesson; separate student windows receive the same immutable final result', async () => {
  const f = await fixture(),
    { handleClassBoards } = await import('../../cloudflare/class-boards.mjs'),
    { handleLessonSessions } =
      await import('../../cloudflare/lesson-sessions.mjs'),
    { handleLessonFeedback } =
      await import('../../cloudflare/lesson-feedback.mjs');
  const { defaults, generateLessons } =
      await import('../../dist/course-model.mjs'),
    course = {
      ...defaults('Fictional classroom'),
      weeks: 1,
      startDate: '2030-01-07',
    };
  course.lessons = generateLessons(course);
  f.db
    .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
    .run(f.classId, JSON.stringify(course), 'teacher');
  const prefix = '/api/class-boards/classes/' + f.classId;
  const boardAPI = async (body, id = '') => {
    const response = await handleClassBoards(
      new Request(origin + prefix + (id ? '/' + id : ''), {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedUserId: 'teacher',
          requestId: randomUUID(),
          ...body,
        }),
      }),
      f.env,
      f.users.teacher,
    );
    assert.ok(response.ok);
    return response.json();
  };
  const { id } = await boardAPI({
    action: 'create',
    template: 'reading-wall',
    title: 'Class reading wall',
  });
  const initial = await handleClassBoards(
    new Request(origin + prefix + '/' + id),
    f.env,
    f.users.teacher,
  );
  await boardAPI(
    {
      action: 'settings',
      ...(await initial.json()).board,
      published: true,
      open: true,
      lessonId: 'legacy-1',
    },
    id,
  );
  const helpers = {
    json: (v, s = 200) => Response.json(v, { status: s }),
    fail: (message, s = 400) => Response.json({ message }, { status: s }),
    readJSON: (r) => r.json(),
  };
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === '/lifecycle-test.html') {
        res.setHeader('Content-Type', 'text/html');
        return res.end(
          `<meta charset="utf-8"><script src="/lms-theme.js"></script><link rel="stylesheet" href="accounts.css"><link rel="stylesheet" href="teacher-session.css"><link rel="stylesheet" href="lms-skin.css"><link rel="stylesheet" href="lms-theme.css"><body data-lms-skin data-account-page><div id="timeline"></div><script type="module">import {createMemberCourse} from './member-course.js';createMemberCourse({teacher:true,root:document.querySelector('#timeline')}).open('${f.classId}');</script>`,
        );
      }
      let name = new URL(req.url, 'http://local').pathname;
      if (name === '/board-embed') name += '.html';
      const file = path.resolve('dist', '.' + name);
      if (!file.startsWith(path.resolve('dist') + path.sep)) throw Error();
      res.setHeader(
        'Content-Type',
        /\.m?js$/.test(file)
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
    errors = [];
  // Route response handling is intentionally shared by popup windows in each role's context.
  async function roleContext(who) {
    const ctx = await browser.newContext({
      viewport: { width: 1400, height: 1050 },
    });
    await ctx.route('**/api/**', async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        request = new Request(origin + url.pathname + url.search, {
          method: req.method(),
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          ...(req.method() === 'POST' ? { body: req.postDataBuffer() } : {}),
        });
      let response;
      if (url.pathname.startsWith('/api/class-boards/'))
        response = await handleClassBoards(request, f.env, f.users[who]);
      else if (url.pathname.startsWith('/api/lesson-sessions/'))
        response = await handleLessonSessions(request, f.env, f.users[who]);
      else if (url.pathname.startsWith('/api/lesson-feedback/'))
        response = await handleLessonFeedback(
          request,
          f.env,
          f.users[who],
          helpers,
        );
      else response = Response.json({ assignments: [] });
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    ctx.on('page', (p) => {
      p.setDefaultTimeout(10000);
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('dialog', (d) => d.accept());
    });
    return ctx;
  }
  try {
    const teacher = await roleContext('teacher'),
      student = await roleContext('student'),
      timeline = await teacher.newPage();
    // This exercise covers the live-teaching variant of the shared Timeline.
    await timeline.route('**/product.mjs', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: 'export const PRODUCT_NAME="Ink Wire Live"; export const LIVE_TEACHING=true;',
      }),
    );
    await timeline.goto(base + '/lifecycle-test.html');
    await timeline
      .getByRole('button', { name: 'Start lesson', exact: true })
      .first()
      .click();
    await timeline.getByText('In progress', { exact: true }).waitFor();
    const board = await student.newPage();
    await board.goto(
      base +
        '/board-embed.html?' +
        new URLSearchParams({ classId: f.classId, boardId: id }),
    );
    await board.locator('[data-add-board-post]').click();
    await board.locator('[data-reading-response=question]').click();
    await board.locator('[name=text]').fill('Why does Mira help the boat?');
    await board.locator('[data-post-submit]').click();
    await board.locator('.board-compose-dialog').waitFor({ state: 'hidden' });
    const opened = student.waitForEvent('page');
    await board
      .getByRole('button', { name: 'View in new window', exact: true })
      .click();
    const popup = await opened;
    await popup.locator('[data-post-card]').waitFor();
    await timeline
      .getByRole('button', { name: 'End lesson & save work', exact: true })
      .first()
      .click();
    await timeline.getByText('Taught', { exact: true }).waitFor();
    await timeline
      .locator('.timeline-evidence-preview img')
      .waitFor({ state: 'attached' });
    await board.locator('[data-snapshot-card]').waitFor();
    await popup.locator('[data-snapshot-card]').waitFor();
    assert.equal(
      await popup.locator('[data-add-board-post]').isEnabled(),
      false,
    );
    assert.match(
      await popup.locator('[data-snapshot-card]').innerText(),
      /Why does Mira/,
    );
    const savedLink = await timeline
        .locator('.timeline-evidence-caption a')
        .getAttribute('href'),
      savedId = new URL(savedLink, base).searchParams.get('snapshotId');
    assert.ok(savedId);
    await boardAPI({ action: 'snapshot' }, id);
    await timeline.reload();
    await timeline
      .locator('.timeline-evidence-caption a')
      .waitFor({ state: 'attached' });
    assert.equal(
      new URL(
        await timeline
          .locator('.timeline-evidence-caption a')
          .getAttribute('href'),
        base,
      ).searchParams.get('snapshotId'),
      savedId,
      'The lesson keeps its exact final version even if the board gets another snapshot',
    );
    const rows = f.db
      .prepare(
        'SELECT document_json FROM notebook_pages WHERE class_id=? AND learner_id=?',
      )
      .all(f.classId, f.learnerId);
    assert.equal(
      rows.filter((p) =>
        JSON.parse(p.document_json).content.some(
          (n) => n.attrs?.snapshotId === savedId,
        ),
      ).length,
      1,
    );
    await timeline.waitForFunction(
      () => document.querySelector('[data-timeline-status]').textContent === '',
    );
    await timeline.evaluate(() => document.fonts.ready);
    assert.deepEqual(errors, []);
    await timeline.screenshot({ path: '/tmp/inkwire-lesson-ended.png' });
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
    f.db.close();
  }
});
