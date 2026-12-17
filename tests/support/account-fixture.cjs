const { DatabaseSync } = require('node:sqlite');
const { readFileSync, readdirSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..'),
  ORIGIN = 'https://inkwire-education.com',
  PASSWORD = 'four rivers under purple skies';
async function fixture() {
  const { default: worker } = await import('../../cloudflare/worker.mjs');
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync(ROOT + '/cloudflare/migrations')
    .filter((n) => n.endsWith('.sql'))
    .sort())
    db.exec(readFileSync(ROOT + '/cloudflare/migrations/' + name, 'utf8'));
  const DB = {
    prepare(sql) {
      const st = db.prepare(sql);
      let args = [];
      return {
        bind(...v) {
          args = v.map((x) =>
            x instanceof ArrayBuffer ? new Uint8Array(x) : x,
          );
          return this;
        },
        async run() {
          return st.run(...args);
        },
        async first() {
          return st.get(...args) || null;
        },
        async all() {
          return { results: st.all(...args) };
        },
        _execute() {
          return { results: st.all(...args) };
        },
      };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map((s) => s._execute());
        db.exec('COMMIT');
        return results;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const mail = [];
  const env = {
    DB,
    AUTH_DB: db,
    APP_ORIGIN: ORIGIN,
    ACCOUNT_EMAIL: 'accounts@inkwire-education.com',
    ACCOUNTS_ENABLED: 'true',
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    EMAIL: {
      async send(m) {
        mail.push(m);
        return { messageId: 'test-only' };
      },
    },
    ASSETS: {
      async fetch(r) {
        const u = new URL(r.url);
        let name =
          u.pathname === '/' ? 'index.html' : u.pathname.replace(/^\//, '');
        if (!path.extname(name)) name += '.html';
        return new Response(readFileSync(path.join(ROOT, 'dist', name)), {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    },
  };
  const request = (route, body, headers = {}) =>
    worker.fetch(
      new Request(ORIGIN + route, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          'cf-connecting-ip': '192.0.2.11',
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  const post = (action, body = {}, headers) =>
    request('/api/accounts/' + action, body, headers);
  const cookie = (r) =>
    r.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
  let number = 1;
  async function adult(
    role = 'parent',
    email = `adult-${number++}@example.invalid`,
  ) {
    const headers = { 'cf-connecting-ip': `192.0.2.${number++}` };
    let r = await post(
      'signup',
      { email, password: PASSWORD, accountType: role },
      headers,
    );
    if (!r.ok) throw Error(await r.text());
    const token = new URLSearchParams(
      new URL(mail.at(-1).text.match(/https:\/\/\S+/)[0]).hash.slice(1),
    ).get('activate');
    r = await post('activate', { token }, headers);
    if (!r.ok) throw Error(await r.text());
    r = await post('signin', { email, password: PASSWORD }, headers);
    if (!r.ok) throw Error(await r.text());
    return { ...headers, Cookie: cookie(r) };
  }
  return {
    db,
    env,
    mail,
    request,
    post,
    cookie,
    adult,
    worker,
    ORIGIN,
    PASSWORD,
  };
}
module.exports = { fixture, ORIGIN, PASSWORD };
