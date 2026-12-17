// Loopback-only classroom release review. Synthetic accounts and in-memory records.
const http = require('node:http'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  { randomUUID } = require('node:crypto');
const repo = path.resolve(__dirname, '..');
process.chdir(repo);
(async () => {
  const { fixture, origin } = require(
      path.join(repo, 'tests/helpers/assignment-fixture.cjs'),
    ),
    f = await fixture();
  const { handleClassBoards } = await import(
      path.join(repo, 'cloudflare/class-boards.mjs')
    ),
    { handleLessonSessions } = await import(
      path.join(repo, 'cloudflare/lesson-sessions.mjs')
    ),
    { handleLessonFeedback } = await import(
      path.join(repo, 'cloudflare/lesson-feedback.mjs')
    ),
    { handleNotebooks } = await import(
      path.join(repo, 'cloudflare/notebooks.mjs')
    );
  const { defaults, generateLessons } = await import(
      path.join(repo, 'dist/course-model.mjs')
    ),
    course = {
      ...defaults('Classroom release review'),
      classPalette: { id: 'ocean' },
      weeks: 2,
      lessonsPerWeek: 2,
      startDate: '2026-11-06',
    };
  course.lessons = generateLessons(course);
  course.lessons[0].title = 'Stories and belonging';
  course.lessons[0].goal = 'Explain an interpretation using relevant evidence.';
  course.lessons.forEach((l, i) =>
    Object.assign(l, {
      date: ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27'][i],
      title: [
        'First impressions',
        'Stories and belonging',
        'Reading between the lines',
        'Compare perspectives',
      ][i],
      goal: 'Use relevant details to explain how a character changes.',
      reading: 'Read chapter 3 before class.',
      homework: 'Write a short response explaining one character’s choice.',
    }),
  );
  f.db
    .prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)')
    .run(f.classId, JSON.stringify(course), 'teacher');
  async function board(body, id = '') {
    const r = await handleClassBoards(
      new Request(
        origin +
          '/api/class-boards/classes/' +
          f.classId +
          (id ? '/' + id : ''),
        {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedUserId: 'teacher',
            requestId: randomUUID(),
            ...body,
          }),
        },
      ),
      f.env,
      f.users.teacher,
    );
    const v = await r.json();
    if (!r.ok) throw Error(v.message);
    return v;
  }
  const boards = [];
  for (const [template, title] of [
    ['reading-wall', 'Our Reading Wall'],
    ['story-mountain', 'Story Mountain'],
    ['venn-diagram', 'Venn Diagram'],
  ]) {
    const { id } = await board({ action: 'create', template, title });
    const r = await handleClassBoards(
      new Request(origin + '/api/class-boards/classes/' + f.classId + '/' + id),
      f.env,
      f.users.teacher,
    );
    await board(
      {
        action: 'settings',
        ...(await r.json()).board,
        published: true,
        open: true,
        lessonId: 'legacy-2',
        background: 'linen',
        exitQuestion: '',
      },
      id,
    );
    boards.push({ id, title });
  }
  // Seed genuine board snapshots and a published assessment in the local fixture only.
  for (const b of boards) {
    await board(
      {
        action: 'post',
        stage:
          b.title === 'Our Reading Wall'
            ? 'question'
            : b.title === 'Venn Diagram'
              ? 's1'
              : 'exposition',
        title: 'A new connection',
        text: 'Opal’s friendship with Winn-Dixie helps her get to know people in the town.',
      },
      b.id,
    );
    await board({ action: 'snapshot' }, b.id);
  }
  await f.env.WORKSHEETS.put(
    `lesson-sessions/${f.classId}/legacy-2.json`,
    JSON.stringify({
      phase: 'ended',
      revision: 2,
      startedAt: Date.now() - 604800000,
      endedAt: Date.now() - 604796400,
      snapshots: [],
    }),
  );
  const report = {
    summary:
      '**What we explored**\nWe compared character choices and explained our ideas using details from the text.',
    homework: 'Write a short response explaining one character’s choice.',
    publishedAt: Date.now(),
    students: {
      [f.learnerId]: {
        name: 'Maya Patel',
        attendance: 'present',
        homeworkStatus: 'completed',
        ratings: { attitude: 4, prepared: 5, effort: 4, learning: 4 },
      },
      [f.otherLearner]: {
        name: 'Jordan Diaz',
        attendance: 'present',
        ratings: { attitude: 4, prepared: 3, effort: 5, learning: 4 },
      },
    },
  };
  f.db
    .prepare(
      'INSERT INTO lesson_feedback(class_id,lesson_id,draft,published,updated_by,updated_at) VALUES(?,?,?,?,?,0)',
    )
    .run(f.classId, 'legacy-2', '{}', JSON.stringify(report), 'teacher');
  const org = randomUUID(),
    second = randomUUID();
  f.env.ORGANISATIONS_ENABLED = 'true';
  f.db
    .prepare('INSERT INTO organisations VALUES(?,?,0)')
    .run(org, 'Sample School');
  f.db
    .prepare(
      'INSERT INTO organisation_branding(organisation_id,enabled,display_name,icon,revision) VALUES(?,1,?,?,1)',
    )
    .run(
      org,
      'Sample School',
      await fs.readFile(path.join(repo, 'dist/assets/favicon-64.png')),
    );
  f.db
    .prepare('INSERT INTO organisation_classes VALUES(?,?,?,0)')
    .run(f.classId, org, 'teacher');
  f.db
    .prepare(
      'INSERT INTO classes(id,owner_id,name,subject,request_id,created_at) VALUES(?,?,?,?,?,0)',
    )
    .run(second, 'teacher', 'Creative writing', 'English', randomUUID());
  f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(
    second,
    JSON.stringify({
      ...course,
      classPalette: { id: 'peach' },
      lessons: course.lessons.map((l) => ({
        ...l,
        title: 'Writing workshop',
      })),
    }),
    'teacher',
  );
  const { handleCalendar } = await import(
      path.join(repo, 'cloudflare/calendar.mjs')
    ),
    { handleOrganisationBranding } = await import(
      path.join(repo, 'cloudflare/organisation-branding.mjs')
    );
  const helpers = {
    json: (v, s = 200) => Response.json(v, { status: s }),
    fail: (message, s = 400) => Response.json({ message }, { status: s }),
    readJSON: (r) => r.json(),
  };
  function injection(who) {
    return `<script>const role=${JSON.stringify(who)},originalFetch=window.fetch.bind(window);window.fetch=(input,init={})=>{const url=new URL(typeof input==='string'?input:input.url,location.href);if(url.origin===location.origin&&url.pathname.startsWith('/api/')){const headers=new Headers(init.headers);headers.set('X-Review-Role',role);return originalFetch(input,{...init,headers});}return originalFetch(input,init);};</script>`;
  }
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1'),
        who = ['student', 'otherStudent'].includes(
          req.headers['x-review-role'] || url.searchParams.get('reviewRole'),
        )
          ? req.headers['x-review-role'] || url.searchParams.get('reviewRole')
          : 'teacher';
      if (url.pathname.startsWith('/api/')) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const request = new Request(origin + url.pathname + url.search, {
          method: req.method,
          headers: {
            Origin: origin,
            'Content-Type': req.headers['content-type'] || 'application/json',
            'X-Expected-User': req.headers['x-expected-user'] || '',
          },
          ...(!['GET', 'HEAD'].includes(req.method)
            ? { body: Buffer.concat(chunks) }
            : {}),
        });
        let r;
        if (url.pathname === '/api/classes/calendar')
          r = await handleCalendar(request, f.env, f.users[who], helpers);
        else if (url.pathname.startsWith('/api/organisation-branding'))
          r = await handleOrganisationBranding(
            request,
            f.env,
            f.users[who],
            helpers,
          );
        else if (url.pathname.startsWith('/api/class-boards/'))
          r = await handleClassBoards(request, f.env, f.users[who]);
        else if (url.pathname.startsWith('/api/lesson-sessions/'))
          r = await handleLessonSessions(request, f.env, f.users[who]);
        else if (url.pathname.startsWith('/api/lesson-feedback/'))
          r = await handleLessonFeedback(request, f.env, f.users[who], helpers);
        else if (url.pathname.startsWith('/api/notebooks'))
          r = await handleNotebooks(request, f.env, f.users[who]);
        else
          r = Response.json({
            assignments: [
              {
                id: 'review-assignment',
                lessonId: 'legacy-2',
                title: 'Character comparison',
                state: 'published',
              },
            ],
            activities: [],
            userId: who,
          });
        if (
          url.pathname.startsWith('/api/lesson-feedback/') &&
          url.pathname.endsWith('/timeline')
        ) {
          const data = await r.json();
          data.zoomEnabled = true;
          for (const lesson of data.course?.lessons || [])
            lesson.zoom = {
              meetingId: '111222333',
              joinURL: 'https://zoom.us/j/111222333',
              passcode: 'sample',
              autoRecap: true,
              autoQuiz: true,
            };
          r = Response.json(data);
        }
        res.writeHead(r.status, Object.fromEntries(r.headers));
        return res.end(Buffer.from(await r.arrayBuffer()));
      }
      if (url.pathname === '/' || url.pathname === '/mac-check.html') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end(
          `<title>Ink Wire LMS · classroom review</title><link rel="stylesheet" href="/accounts.css"><style>body{padding:32px;max-width:1100px;margin:auto}nav{display:flex;flex-wrap:wrap;gap:12px;margin:20px 0}a,button,input{font-size:18px;padding:10px}section{margin-top:28px}</style><h1>Ink Wire LMS</h1><p>Classroom release review · fictional accounts only</p><nav><a href="/timeline">Teacher timeline · Start / End lesson</a><a href="/notebooks?classId=${f.classId}">Teacher notebooks</a></nav><h2>Live Boards</h2><nav>${boards.map((b) => `<a href="/board-embed.html?classId=${f.classId}&boardId=${b.id}&reviewRole=teacher">${b.title}</a><a href="/board-embed.html?classId=${f.classId}&boardId=${b.id}&reviewRole=student" target="_blank">Student ${b.title}</a>`).join('')}</nav><section><h2>Mac checks</h2><label>Upload a test image <input type="file" accept="image/*" id="upload"></label><p id="file"></p><button id="audio">Play quiz music</button><p id="audio-status"></p><button id="download">Download test file</button></section><script>const track=new Audio('/assets/quiz-lofi-chill.mp3');document.querySelector('#upload').onchange=e=>document.querySelector('#file').textContent=e.target.files[0]?.name||'';document.querySelector('#audio').onclick=async()=>{await track.play();document.querySelector('#audio-status').textContent='Audio playing';};document.querySelector('#download').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['Ink Wire LMS download check'],{type:'text/plain'}));a.download='Ink-Wire-LMS-check.txt';a.click();};</script>`,
        );
      }
      if (url.pathname === '/calendar') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end(
          `<html data-lms-theme="${url.searchParams.get('theme') === 'dark' ? 'dark' : 'light'}"><meta charset="utf-8"><title>Class calendar review</title><link rel="stylesheet" href="/accounts.css"><link rel="stylesheet" href="/teacher-session.css"><link rel="stylesheet" href="/lms-skin.css"><link rel="stylesheet" href="/lms-theme.css"><link rel="stylesheet" href="/workspace-finish.css"><link rel="stylesheet" href="/calendar-workspace.css"><link rel="stylesheet" href="/class-theme.css"><body data-lms-skin><main style="padding:32px;max-width:1440px;margin:auto"><h1>Class calendar</h1><p>Sample School · local review</p><div id="calendar"></div></main><script type="module">import {createTeacherCalendar} from '/teacher-calendar.js';createTeacherCalendar({root:document.querySelector('#calendar'),getClasses:()=>[{id:'${f.classId}',name:'Literature',classPalette:{id:'ocean'}},{id:'${second}',name:'Creative writing',classPalette:{id:'peach'}}],openCourse:()=>location.href='/timeline',problem:console.error}).refresh();</script>`,
        );
      }
      if (
        ['/timeline', '/teacher', '/student', '/parent'].includes(url.pathname)
      ) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end(
          `<html data-lms-theme="${url.searchParams.get('theme') === 'dark' ? 'dark' : 'light'}"><meta charset="utf-8"><title>Ink Wire LMS · lesson controls</title><link rel="stylesheet" href="/accounts.css"><link rel="stylesheet" href="/teacher-session.css"><link rel="stylesheet" href="/lms-skin.css"><link rel="stylesheet" href="/lms-theme.css"><link rel="stylesheet" href="/fonts/ink-note-fonts.css"><link rel="stylesheet" href="/workspace-finish.css"><link rel="stylesheet" href="/timeline.css"><link rel="stylesheet" href="/class-theme.css"><body data-lms-skin data-account-page><main id="class-workspace" style="padding:28px;max-width:1420px;margin:auto"><a href="/">Back to classroom review</a><div id="timeline"></div></main>${injection(who)}<script type="module">import {createMemberCourse} from '/member-course.js';createMemberCourse({teacher:${who === 'teacher'},root:document.querySelector('#timeline')}).open('${f.classId}');</script>`,
        );
      }
      let name = url.pathname;
      if (['/board-embed', '/notebooks'].includes(name)) name += '.html';
      const file = path.resolve(repo, 'dist', '.' + name);
      if (!file.startsWith(path.join(repo, 'dist') + path.sep))
        throw Error('Path');
      let data = await fs.readFile(file);
      const types = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
        '.css': 'text/css',
        '.png': 'image/png',
        '.woff2': 'font/woff2',
        '.mp3': 'audio/mpeg',
        '.svg': 'image/svg+xml',
      };
      res.setHeader(
        'Content-Type',
        types[path.extname(file)] || 'application/octet-stream',
      );
      res.setHeader('Cache-Control', 'no-store');
      if (file.endsWith('.html'))
        data = Buffer.from(injection(who) + data.toString());
      res.end(data);
    } catch (e) {
      res.writeHead(500);
      res.end(e.message);
    }
  });
  server.listen(Number(process.env.REVIEW_PORT) || 0, '127.0.0.1', () => {
    console.log(
      JSON.stringify(
        {
          pid: process.pid,
          url: 'http://127.0.0.1:' + server.address().port,
          classId: f.classId,
          boards,
        },
        null,
        2,
      ),
    );
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
