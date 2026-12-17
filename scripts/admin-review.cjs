// Local-only browser fixture. All identities and learner records are fictional.
// This file is not served or deployed; the server listens only on loopback.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('../tests/support/account-fixture.cjs');
(async () => {
  const f = await fixture();
  f.env.ORGANISATIONS_ENABLED = 'true';
  const admin = await f.adult('teacher', 'admin@school.example.invalid'),
    teacher = await f.adult('teacher', 'teacher@school.example.invalid');
  const get = (email) =>
    f.db.prepare('SELECT id FROM user WHERE email=?').get(email).id;
  const adminId = get('admin@school.example.invalid'),
    teacherId = get('teacher@school.example.invalid'),
    org = crypto.randomUUID();
  f.db
    .prepare("UPDATE user SET requestedRole='pending' WHERE id=?")
    .run(adminId);
  f.db
    .prepare('INSERT INTO organisations VALUES(?,?,?)')
    .run(org, 'Rivendell Education · Pilot demo', Date.now());
  f.db
    .prepare(
      "INSERT INTO organisation_branding(organisation_id,enabled,display_name,primary_colour,accent_colour) VALUES(?,1,'Rivendell Education','#246B56','#C7A34D')",
    )
    .run(org);
  for (const [id, role] of [
    [adminId, 'admin'],
    [teacherId, 'teacher'],
  ])
    f.db
      .prepare('INSERT INTO organisation_members VALUES(?,?,?,?)')
      .run(org, id, role, Date.now());
  const created = await f.request(
      '/api/classes',
      {
        name: 'Class 5B · Demo',
        subject: 'English · Reading and writing',
        requestId: crypto.randomUUID(),
      },
      teacher,
    ),
    classId = (await created.json()).classroom.id;
  for (const name of ['Amara Okafor', 'Jordan Diaz', 'Maya Patel'])
    await f.request(
      '/api/enrollment/classes/' + classId + '/students',
      { name, requestId: crypto.randomUUID() },
      teacher,
    );
  await f.request(
    '/api/organisations/' + org + '/classes/link',
    { classId },
    teacher,
  );
  f.env.ASSETS.fetch = async (request) => {
    let name = decodeURIComponent(new URL(request.url).pathname);
    if (name === '/') name = '/index.html';
    if (!path.extname(name)) name += '.html';
    const file = path.resolve(__dirname, '../dist', '.' + name),
      dist = path.resolve(__dirname, '../dist');
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file))
      return new Response('Not found', { status: 404 });
    const types = {
      '.html': 'text/html',
      '.js': 'application/javascript',
      '.mjs': 'application/javascript',
      '.css': 'text/css',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.woff2': 'font/woff2',
      '.svg': 'image/svg+xml',
    };
    return new Response(fs.readFileSync(file), {
      headers: {
        'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      },
    });
  };
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url.startsWith('/review/')) {
        const role = req.url.endsWith('teacher') ? 'teacher' : 'admin';
        res.writeHead(302, {
          'Set-Cookie': 'review-role=' + role + '; Path=/; SameSite=Strict',
          Location: role === 'teacher' ? '/organisation' : '/admin',
        });
        res.end();
        return;
      }
      const headers = new Headers(req.headers),
        chosen = (req.headers.cookie || '').includes('review-role=teacher')
          ? teacher
          : admin;
      headers.set('Origin', f.ORIGIN);
      headers.set('Cookie', chosen.Cookie);
      headers.set('cf-connecting-ip', '192.0.2.99');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks),
        response = await f.worker.fetch(
          new Request(f.ORIGIN + req.url, {
            method: req.method,
            headers,
            ...(body.length ? { body, duplex: 'half' } : {}),
          }),
          f.env,
        );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500);
      res.end('Preview request failed');
    }
  });
  server.listen(0, '127.0.0.1', () =>
    process.stdout.write(
      'Admin preview: http://127.0.0.1:' +
        server.address().port +
        '/review/admin\n',
    ),
  );
})();
