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
      weeks: 1,
      startDate: '2030-01-07',
    };
  course.lessons = generateLessons(course);
  course.lessons[0].title = 'Stories and belonging';
  course.lessons[0].goal = 'Explain an interpretation using relevant evidence.';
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
        lessonId: 'legacy-1',
        background: 'linen',
        exitQuestion: '',
      },
      id,
    );
    boards.push({ id, title });
  }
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
        if (url.pathname.startsWith('/api/class-boards/'))
          r = await handleClassBoards(request, f.env, f.users[who]);
        else if (url.pathname.startsWith('/api/lesson-sessions/'))
          r = await handleLessonSessions(request, f.env, f.users[who]);
        else if (url.pathname.startsWith('/api/lesson-feedback/'))
          r = await handleLessonFeedback(request, f.env, f.users[who], helpers);
        else if (url.pathname.startsWith('/api/notebooks'))
          r = await handleNotebooks(request, f.env, f.users[who]);
        else
          r = Response.json({ assignments: [], activities: [], userId: who });
        res.writeHead(r.status, Object.fromEntries(r.headers));
        return res.end(Buffer.from(await r.arrayBuffer()));
      }
      if (url.pathname === '/' || url.pathname === '/mac-check.html') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end(
          `<title>Ink Wire LMS · classroom review</title><link rel="stylesheet" href="/accounts.css"><style>body{padding:32px;max-width:1100px;margin:auto}nav{display:flex;flex-wrap:wrap;gap:12px;margin:20px 0}a,button,input{font-size:18px;padding:10px}section{margin-top:28px}</style><h1>Ink Wire LMS</h1><p>Classroom release review · fictional accounts only</p><nav><a href="/timeline">Teacher timeline · Start / End lesson</a><a href="/notebooks?classId=${f.classId}">Teacher notebooks</a></nav><h2>Live Boards</h2><nav>${boards.map((b) => `<a href="/board-embed.html?classId=${f.classId}&boardId=${b.id}&reviewRole=teacher">${b.title}</a><a href="/board-embed.html?classId=${f.classId}&boardId=${b.id}&reviewRole=student" target="_blank">Student ${b.title}</a>`).join('')}</nav><section><h2>Mac checks</h2><label>Upload a test image <input type="file" accept="image/*" id="upload"></label><p id="file"></p><button id="audio">Play quiz music</button><p id="audio-status"></p><button id="download">Download test file</button></section><script>const track=new Audio('/assets/quiz-lofi-chill.mp3');document.querySelector('#upload').onchange=e=>document.querySelector('#file').textContent=e.target.files[0]?.name||'';document.querySelector('#audio').onclick=async()=>{await track.play();document.querySelector('#audio-status').textContent='Audio playing';};document.querySelector('#download').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['Ink Wire LMS download check'],{type:'text/plain'}));a.download='Ink-Wire-LMS-check.txt';a.click();};</script>`,
        );
      }
      if (
        ['/timeline', '/teacher', '/student', '/parent'].includes(url.pathname)
      ) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end(
          `<meta charset="utf-8"><title>Ink Wire LMS · lesson controls</title><script src="/lms-theme.js"></script><link rel="stylesheet" href="/accounts.css"><link rel="stylesheet" href="/teacher-session.css"><link rel="stylesheet" href="/lms-skin.css"><link rel="stylesheet" href="/lms-theme.css"><body data-lms-skin data-account-page><main style="padding:28px"><a href="/">Back to classroom review</a><div id="timeline"></div></main>${injection(who)}<script type="module">import {createMemberCourse} from '/member-course.js';createMemberCourse({teacher:${who === 'teacher'},root:document.querySelector('#timeline')}).open('${f.classId}');</script>`,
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
  server.listen(Number(process.env.REVIEW_PORT) || 57161, '127.0.0.1', () => {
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
