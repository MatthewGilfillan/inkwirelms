const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const cid = '11111111-1111-4111-8111-111111111111';
const recording =
  'https://zoom.us/rec/share/fictional-recording?pwd=embedded-test-passcode';
test('teacher timeline separates during-class assessment and after-class transcript recaps, and opens the private demo parent infographic', async () => {
  const { defaults, generateLessons } =
    await import('../../dist/course-model.mjs');
  const course = {
    ...defaults('Animal Farm'),
    weeks: 2,
    startDate: '2026-10-31',
    startTime: '16:00',
    timeZone: 'Asia/Shanghai',
  };
  course.lessons = generateLessons(course);
  let published = null,
    draft = null,
    revision = 0,
    posted = 0,
    demo = false,
    transcript = null,
    transcriptText = '',
    folders = [];
  const now = Date.parse('2026-11-01T11:00:00Z');
  const roster = [
    { id: 'a', name: 'Alice DEMO', connected: false, parents: [] },
    { id: 'b', name: 'Bob DEMO', connected: false, parents: [] },
  ];
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
      : {}),
  });
  const page = await browser.newPage({
      viewport: { width: 1280, height: 1000 },
    }),
    errors = [];
  await page.clock.install({ time: now });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  const assessment = {
    attendance: 'present',
    ratings: { attitude: 5, prepared: 4, effort: 3, learning: 4 },
    quote: 'Promises are different from proof.',
    parentComment: 'Please bring the reading journal.',
  };
  const overview = (teacher = false, isDemo = false) => ({
    teacher,
    demo: isDemo,
    zoomEnabled: teacher,
    serverNow: now,
    className: 'Animal Farm DEMO',
    learnerName: teacher ? undefined : 'Alice DEMO',
    course: {
      ...course,
      lessons: course.lessons.map((l, i) => ({
        ...l,
        id: 'legacy-' + (i + 1),
        number: i + 1,
        homework: i === 0 && published ? published.homework : l.homework,
        startsAt: now - 60 * 60000,
        endsAt: i === 0 ? now - 1 : now + 60000,
        zoom: {
          meetingId: '12345678901',
          joinURL: 'https://zoom.us/j/12345678901',
          recordingURL: i === 0 ? recording : '',
        },
        report:
          i === 0 && published
            ? {
                summary: published.summary,
                assessment: teacher ? null : assessment,
                ...(teacher
                  ? {
                      assessments: roster.map((s) => ({
                        learnerId: s.id,
                        name: s.name,
                        ...published.students[s.id],
                      })),
                    }
                  : {}),
              }
            : null,
      })),
    },
  });
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/classes')
      return route.fulfill({
        json: {
          classes: [
            {
              id: cid,
              name: 'Animal Farm DEMO',
              membership: 'owner',
              overviewRevision: 1,
              courseWeeks: 2,
              courseFrequency: 1,
              courseMinutes: 120,
            },
          ],
        },
      });
    if (p.endsWith('/roster'))
      return route.fulfill({
        json: { students: roster.map((s) => ({ ...s, demoParent: demo })) },
      });
    if (p.endsWith('/demo-parents')) {
      demo = true;
      return route.fulfill({ json: { created: true } });
    }
    if (p.endsWith('/timeline'))
      return route.fulfill({
        json: {
          ...overview(true),
          rosterIds: roster.map((student) => student.id),
        },
      });
    if (p.startsWith('/api/lesson-feedback/') && p.endsWith('/overview'))
      return route.fulfill({ json: overview(false, true) });
    if (p.endsWith('/overview'))
      return route.fulfill({ json: { course, revision: 1, serverNow: now } });
    if (p.startsWith('/api/zoom/') && p.endsWith('/lessons/legacy-1')) {
      if (route.request().method() === 'GET')
        return route.fulfill({
          json: {
            userId: 'teacher',
            meeting: {
              canReadTranscript: true,
              revision: 1,
              recordingURL: recording,
            },
          },
        });
      assert.deepEqual(route.request().postDataJSON(), {
        action: 'read-transcript',
        expectedUserId: 'teacher',
        revision: 1,
      });
      return route.fulfill({
        json: { text: 'A fictional Zoom transcript viewed before saving.' },
      });
    }
    if (p.startsWith('/api/zoom/'))
      return route.fulfill({ status: 404, json: {} });
    if (p === '/api/assignments/classes/' + cid)
      return route.fulfill({
        json: {
          assignments: [],
          lessons: course.lessons.map((lesson, index) => ({
            id: 'legacy-' + (index + 1),
            title: lesson.title,
          })),
        },
      });
    const fileUrl = '/api/class-files/classes/' + cid;
    if (p === fileUrl + '/22222222-2222-4222-8222-222222222222/download')
      return route.fulfill({ contentType: 'text/plain', body: transcriptText });
    if (p === fileUrl) {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        assert.equal(body.action, 'create-folder');
        folders = [
          { id: '33333333-3333-4333-8333-333333333333', name: body.name },
        ];
      }
      return route.fulfill({
        json: {
          files: transcript
            ? [
                {
                  ...transcript,
                  id: '22222222-2222-4222-8222-222222222222',
                  transcript: true,
                  bytes: transcriptText.length,
                },
              ]
            : [],
          legacy: [],
          folders,
          folderId: folders[0]?.id,
        },
      });
    }
    if (p.endsWith('/lessons/legacy-1')) {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        if (body.action === 'save-transcript') {
          transcriptText = Buffer.from(
            body.fileData.split(',')[1],
            'base64',
          ).toString();
          transcript = {
            filename: body.filename,
            downloadURL:
              fileUrl + '/22222222-2222-4222-8222-222222222222/download',
          };
          return route.fulfill({ json: { transcript } });
        }
        if (body.action === 'update-ratings') {
          assert.equal(body.revision, revision);
          assert.equal(body.learnerId, 'a');
          assert.deepEqual(body.ratings, {
            ...published.students.a.ratings,
            attitude: 3,
          });
          published.students.a.ratings = body.ratings;
          return route.fulfill({ json: { revision: ++revision } });
        }
        if (body.draft) draft = body.draft;
        revision++;
        if (body.action === 'publish-assessment')
          published = {
            ...published,
            students: Object.fromEntries(
              draft.assessments.map((s) => [
                s.learnerId,
                {
                  ...published?.students?.[s.learnerId],
                  attendance: s.attendance,
                  ratings: s.ratings,
                },
              ]),
            ),
          };
        if (body.action === 'publish') {
          posted++;
          assert.equal(body.summaryOnly, true);
          assert.equal(body.draft, undefined);
          assert.equal(body.draftNextQuiz, true);
          assert.match(
            Buffer.from(body.fileData.split(',')[1], 'base64').toString(),
            /Fictional transcript/,
          );
          published = {
            ...published,
            summary: '**Class learning**\nWe compared stories.',
            homework: 'Read chapter two',
            students: {
              ...published.students,
              a: {
                ...published.students.a,
                quote: assessment.quote,
                parentComment: assessment.parentComment,
              },
            },
          };
        }
        if (body.action === 'correct') {
          assert.equal(body.summaryOnly, true);
          assert.equal(body.draft, undefined);
          published = {
            ...published,
            summary: body.summary,
            homework: body.homework,
          };
        }
      }
      return route.fulfill({
        json: {
          revision,
          draft,
          published,
          transcript,
          busy: false,
          courseRevision: 1,
          endsAt: now - 1,
          serverNow: now,
          timeZone: 'Asia/Shanghai',
          aiAvailable: true,
          nextQuizLesson: {
            id: 'legacy-2',
            title: 'Evidence and interpretation',
          },
          roster,
          lesson: {
            title: 'Introducing Animal Farm',
            homework: 'Original homework',
          },
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  try {
    await page.goto(
      (process.env.INKWIRE_TEST_ORIGIN ||
        process.env.INKWIRE_TEST_BASE_URL ||
        'http://127.0.0.1:8788') +
        '/teacher.html?view=classes&class=' +
        cid,
    );
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
    await page.locator('.timeline-lesson').first().waitFor();
    await page.waitForFunction(
      () => !!document.querySelector('[data-timeline-feedback]:not(:disabled)'),
    );
    const lesson = page.locator('.timeline-lesson').first();
    assert.deepEqual(
      await lesson
        .locator('.timeline-actions-main :is(button,a)')
        .allTextContents()
        .then((values) => values.map((s) => s.trim())),
      [
        'Lesson feedback',
        'Assess activity / standards',
        'Transcript & summary',
        'Reschedule / cancel',
      ],
    );
    const currentLesson = page.locator('.timeline-lesson').nth(1);
    assert.equal(await page.locator('[data-lesson-session]').count(), 0);
    assert.equal(
      await currentLesson.locator('[data-lesson-status]').innerText(),
      'Scheduled now',
    );
    const joinMeeting = currentLesson.getByRole('link', {
      name: 'Join Meeting',
      exact: true,
    });
    assert.equal(
      await joinMeeting.getAttribute('href'),
      'https://zoom.us/j/12345678901',
    );
    assert.equal(await joinMeeting.locator('svg').count(), 1);
    assert.equal(
      await page.locator('[data-timeline-feedback]').first().isEnabled(),
      true,
    );
    assert.equal(
      await page.locator('[data-timeline-feedback]').nth(1).isEnabled(),
      true,
    );
    await page.clock.runFor(60020);
    assert.equal(
      await currentLesson.locator('[data-lesson-status]').innerText(),
      'Past lesson',
    );
    assert.equal(await joinMeeting.count(), 0);
    assert.equal(
      await lesson.getByRole('link', { name: 'Watch Zoom recording' }).count(),
      0,
    );
    const viewRecording = lesson.getByRole('button', {
      name: 'Recording & transcripts',
      exact: true,
    });
    const meetingDetails = lesson.getByText('Meeting details', { exact: true });
    assert.ok(
      (await meetingDetails.boundingBox()).x <
        (await viewRecording.boundingBox()).x,
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(
      () => (document.documentElement.dataset.lmsTheme = 'dark'),
    );
    await viewRecording.click();
    const recordingDialog = page.getByRole('dialog', {
      name: 'Recording & transcripts',
    });
    const watch = recordingDialog.getByRole('link', {
      name: 'Watch Zoom recording',
      exact: true,
    });
    assert.equal(await watch.getAttribute('href'), recording);
    await recordingDialog
      .getByRole('button', { name: 'View Zoom transcript' })
      .click();
    await recordingDialog
      .getByText('A fictional Zoom transcript viewed before saving.', {
        exact: true,
      })
      .waitFor();
    assert.equal(
      await recordingDialog
        .getByRole('button', { name: 'Save Zoom transcript' })
        .count(),
      0,
    );
    const luminance = (color) =>
      color
        .match(/\d+/g)
        .slice(0, 3)
        .map((n) => Number(n) / 255)
        .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
        .reduce((total, n, i) => total + n * [0.2126, 0.7152, 0.0722][i], 0);
    async function checkContrast(locator, background) {
      const color = await locator.evaluate((el) => getComputedStyle(el).color);
      assert.ok(
        (luminance(color) + 0.05) / (luminance(background) + 0.05) >= 4.5,
        JSON.stringify({ color, background }),
      );
    }
    const colors = await watch.evaluate((el) => ({
      text: getComputedStyle(el).color,
      film: getComputedStyle(el.querySelector('svg')).stroke,
      background: getComputedStyle(el).backgroundColor,
    }));
    assert.equal(colors.text, colors.film);
    await checkContrast(watch, colors.background);
    await recordingDialog
      .getByRole('button', { name: 'Close lesson recording' })
      .click();
    await page.locator('[data-timeline-feedback]').first().click();
    await page.locator('[data-feedback-student]').first().waitFor();
    assert.equal(await page.locator('#lesson-feedback-title').count(), 1);
    const a = page.locator('[data-feedback-student="a"]');
    for (const [label, score] of [
      ['Attitude', 5],
      ['Prepared for class', 4],
      ['Effort / focus', 3],
      ['Learning outcomes', 4],
    ]) {
      const radio = a.getByRole('radio', {
        name: `${label}: ${score} out of 5`,
        exact: true,
      });
      await radio.locator('..').click();
      assert.equal(await radio.isChecked(), true);
    }
    await page
      .locator('[data-feedback-student="b"] [data-attendance]')
      .selectOption('absent');
    await page
      .getByRole('button', { name: 'Save assessment draft', exact: true })
      .click();
    await page.getByText('Assessment draft saved.', { exact: false }).waitFor();
    assert.equal(posted, 0);
    const feedback = page.getByRole('dialog', {
      name: 'Lesson feedback',
      exact: true,
    });
    assert.equal(await feedback.getByRole('tablist').count(), 0);
    await checkContrast(
      feedback.locator('[data-feedback-lesson]'),
      await feedback.evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await checkContrast(
      feedback.locator('[data-feedback-status]'),
      await feedback.evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await feedback
      .getByRole('button', { name: 'Publish student assessments' })
      .click();
    await feedback
      .getByText('Published to the connected student and parent dashboards.', {
        exact: true,
      })
      .waitFor();
    await feedback
      .getByRole('button', { name: 'Close lesson feedback' })
      .click();
    await lesson
      .getByRole('button', { name: 'Transcript & summary', exact: true })
      .click();
    const summary = page.getByRole('dialog', {
      name: 'Transcript & summary',
      exact: true,
    });
    await summary.locator('[data-feedback-status]').waitFor();
    assert.equal(await summary.getByRole('tablist').count(), 0);
    assert.equal(
      await summary.locator('[data-feedback-roster]').isVisible(),
      false,
    );
    await checkContrast(
      summary.locator('[data-feedback-lesson]'),
      await summary.evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await checkContrast(
      summary.locator('[data-feedback-status]'),
      await summary.evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await summary
      .getByRole('button', { name: 'View Zoom transcript', exact: true })
      .click();
    await summary
      .getByText('A fictional Zoom transcript viewed before saving.', {
        exact: true,
      })
      .waitFor();
    assert.equal(transcript, null);
    assert.equal(
      await summary.getByRole('link', { name: 'Download transcript' }).count(),
      0,
    );
    await summary
      .getByRole('button', { name: 'Hide transcript', exact: true })
      .click();
    await summary.locator('#feedback-teacher-speaker').fill('Matthew');
    await summary.locator('#feedback-transcript').setInputFiles({
      name: 'Fictional.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        'Matthew: Fictional transcript for the demonstration class.\n',
      ),
    });
    await page
      .getByRole('button', { name: 'Save uploaded transcript', exact: true })
      .click();
    await page
      .getByText('Transcript saved in Class files → Class transcripts.', {
        exact: true,
      })
      .waitFor();
    await page
      .getByRole('button', { name: 'View transcript', exact: true })
      .click();
    await page
      .getByText('Matthew: Fictional transcript for the demonstration class.', {
        exact: true,
      })
      .waitFor();
    assert.equal(
      await page
        .getByRole('link', { name: 'Download transcript', exact: true })
        .getAttribute('href'),
      transcript.downloadURL,
    );
    await page
      .getByRole('button', {
        name: 'Generate & publish class summary',
        exact: true,
      })
      .click();
    await page
      .getByText('Published to the connected student and parent dashboards.', {
        exact: true,
      })
      .waitFor();
    assert.equal(posted, 1);
    assert.equal(
      await summary.locator('[data-feedback-preview]').isVisible(),
      false,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page
        .locator('.lesson-feedback')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await page
      .locator('.lesson-feedback')
      .screenshot({ path: '/tmp/inkwire-feedback-mobile.png' });
    await page
      .getByRole('button', { name: 'Close transcript & summary', exact: true })
      .click();
    await page.locator('.timeline-assessments>summary').first().click();
    await page
      .locator('#class-panel-timeline [data-assessed-student="a"]')
      .waitFor();
    assert.equal(
      await page
        .locator('#class-panel-timeline .timeline-assessment-table thead th')
        .count(),
      5,
    );
    assert.equal(
      await page
        .locator('[data-assessed-student="a"] .timeline-rating')
        .count(),
      4,
    );
    assert.match(
      await page.locator('[data-assessed-student="a"]').innerText(),
      /Alice DEMO/,
    );
    assert.match(
      await page.locator('[data-assessed-student="b"]').innerText(),
      /Absent/,
    );
    assert.equal(
      await page
        .locator('[data-assessed-student="b"] .timeline-rating')
        .count(),
      0,
    );
    assert.equal(
      await page
        .locator('[data-assessed-student="b"] .timeline-rating-empty')
        .count(),
      4,
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await lesson
      .getByRole('button', { name: 'Transcript & summary', exact: true })
      .click();
    await summary
      .getByText('Correct the published summary or homework', { exact: true })
      .click();
    await summary
      .locator('#feedback-correct-summary')
      .fill(
        '**Lesson overview**\nThe class explored allegory and supported ideas with evidence.',
      );
    await summary
      .getByRole('button', { name: 'Publish corrections', exact: true })
      .click();
    await summary
      .getByText('Published to the connected student and parent dashboards.', {
        exact: true,
      })
      .waitFor();
    await summary
      .getByRole('button', { name: 'Close transcript & summary', exact: true })
      .click();
    await lesson.locator('.timeline-assessments>summary').click();
    await lesson
      .locator(
        '[data-assessed-student="a"] [aria-label="Attitude: 5 out of 5"]',
      )
      .waitFor();
    await page.setViewportSize({ width: 1280, height: 1000 });
    const editRatings = lesson.getByRole('button', {
      name: 'Edit ratings for Alice DEMO',
      exact: true,
    });
    assert.equal(
      await lesson
        .getByRole('button', { name: 'Edit ratings for Bob DEMO' })
        .count(),
      0,
    );
    await editRatings.click();
    const ratingsEditor = page.getByRole('dialog', {
      name: 'Edit lesson ratings',
    });
    const attitude = ratingsEditor.getByLabel('Attitude', { exact: true });
    await attitude.waitFor();
    assert.equal(await attitude.inputValue(), '5');
    await attitude.selectOption('3');
    await ratingsEditor
      .getByRole('button', { name: 'Update published ratings' })
      .click();
    await ratingsEditor.waitFor({ state: 'detached' });
    await lesson
      .locator(
        '[data-assessed-student="a"] [aria-label="Attitude: 3 out of 5"]',
      )
      .waitFor();
    assert.equal(
      await editRatings.evaluate((el) => document.activeElement === el),
      true,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .locator('#class-panel-timeline')
      .screenshot({ path: '/tmp/inkwire-teacher-timeline-mobile.png' });
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page
      .locator('.timeline-assessments')
      .first()
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/inkwire-teacher-assessments.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: 'Students', exact: true }).click();
    await page
      .getByRole('button', { name: 'Set up demo parent profiles', exact: true })
      .click();
    await page.locator('.student-row-actions>summary').first().click();
    await page
      .getByRole('button', { name: 'Open demo parent dashboard', exact: true })
      .first()
      .click();
    await page
      .locator('dialog.member-course[open]')
      .waitFor({ state: 'visible' });
    await page.waitForFunction(
      () =>
        document.querySelector('dialog.member-course [data-timeline-kind]')
          ?.textContent === 'DEMO PARENT DASHBOARD · TEACHER ONLY',
    );
    await page
      .locator('dialog.member-course [data-learning-picker]')
      .selectOption('0');
    assert.equal(
      await page.locator('dialog.member-course .feedback-metric').count(),
      4,
    );
    assert.match(
      await page.locator('dialog.member-course').innerText(),
      /Please bring the reading journal/,
    );
    assert.equal(
      await page
        .locator('dialog.member-course')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await page
      .locator('dialog.member-course')
      .screenshot({ path: '/tmp/inkwire-demo-parent-mobile.png' });
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page
      .locator('dialog.member-course .feedback-infographic')
      .scrollIntoViewIfNeeded();
    await page
      .locator('dialog.member-course')
      .screenshot({ path: '/tmp/inkwire-demo-parent.png' });
    assert.deepEqual(errors, []);
    await page.locator('dialog.member-course .teacher-close').click();
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
    await lesson.getByRole('button', { name: 'Create assignment' }).click();
    const assignment = page.getByRole('dialog', {
      name: 'Assignment workspace',
    });
    await assignment.getByRole('heading', { name: 'New assignment' }).waitFor();
    assert.equal(
      await assignment.locator('[name=lessonId]').inputValue(),
      'legacy-1',
    );
    await assignment.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
    await page.waitForFunction(
      () => !!document.querySelector('[data-timeline-feedback]:not(:disabled)'),
    );
    await page.getByRole('tab', { name: 'Class files', exact: true }).click();
    await page
      .getByRole('button', { name: 'Class transcripts', exact: true })
      .click();
    await page
      .getByRole('heading', { name: 'Fictional.txt', exact: true })
      .waitFor();
    assert.equal(await page.locator('[data-file-ai]').count(), 0);
    await page
      .getByRole('button', { name: 'Create folder', exact: true })
      .click();
    await page
      .getByRole('textbox', { name: 'Folder name', exact: true })
      .fill('Reading notes');
    await page
      .locator('[data-folder-form]')
      .getByRole('button', { name: 'Create folder', exact: true })
      .click();
    await page
      .getByRole('heading', { name: 'Reading notes', exact: true })
      .waitFor();
    assert.equal(
      await page.locator('[data-files-destination]').inputValue(),
      folders[0].id,
    );
    await page
      .locator('#class-panel-files')
      .screenshot({ path: '/tmp/inkwire-library-folders.png' });
  } finally {
    if (errors.length) console.error(errors);
    await browser.close();
  }
});
