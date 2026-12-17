const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');

test('edition enforces classroom availability before sessions, database or asset access', async () => {
  const { LIVE_TEACHING } = await import(
    pathToFileURL(resolve('dist/product.mjs'))
  );
  const { default: worker } = await import(
    pathToFileURL(resolve('cloudflare/worker.mjs'))
  );
  const env = {
    APP_ORIGIN: 'https://edition.example',
    ASSETS: {
      fetch() {
        throw Error('Unexpected asset access');
      },
    },
    DB: {
      prepare() {
        throw Error('Unexpected database access');
      },
    },
  };
  for (const path of [
    '/teaching-canvas',
    '/teaching-canvas.html',
    '/teaching-desk.html',
    '/small-whiteboard.html',
    '/api/classroom',
    '/api/classroom/classes/another-class/whiteboards/fake/collect',
  ]) {
    for (const method of ['GET', 'POST', 'DELETE']) {
      const response = await worker.fetch(
        new Request(env.APP_ORIGIN + path, { method }),
        env,
      );
      assert.equal(
        response.status,
        LIVE_TEACHING ? 503 : 404,
        method + ' ' + path,
      );
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
    }
  }
});

test('edition keeps core notebook and course entry pages while excluding LMS teaching apps', async () => {
  const { LIVE_TEACHING } = await import(
    pathToFileURL(resolve('dist/product.mjs'))
  );
  for (const name of [
    'teacher.html',
    'student.html',
    'parent.html',
    'notebooks.html',
  ])
    assert.ok(existsSync('dist/' + name), name);
  for (const name of [
    'teaching-canvas.html',
    'teaching-desk.html',
    'small-whiteboard.html',
  ])
    assert.equal(existsSync('dist/' + name), LIVE_TEACHING, name);
});

test('default environment cannot deploy or contact legacy production resources', () => {
  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  assert.equal(config.workers_dev, false);
  assert.equal(config.vars.ACCOUNTS_ENABLED, 'false');
  assert.equal(config.vars.ZOOM_ENABLED, 'false');
  assert.equal(config.vars.OPENAI_PLANNING_ENABLED, 'false');
  assert.equal(config.triggers, undefined);
  assert.equal(config.send_email, undefined);
  assert.ok(config.vars.APP_ORIGIN.endsWith('.example.invalid'));
  assert.ok(
    config.d1_databases.every((db) => db.database_id.startsWith('00000000-')),
  );
  assert.ok(!JSON.stringify(config).includes('inkwire-education.com'));
  assert.ok(
    !JSON.stringify(config).includes('8fbdd8d5-8653-4fb8-939b-9afd4f671e24'),
  );
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, ['scripts/check-deployment.mjs'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Deployment is not configured/);
});
