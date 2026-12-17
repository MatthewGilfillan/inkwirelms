const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

test('deployed PDF assets render notebook printouts for teachers and students under the production CSP', async () => {
  const root = path.resolve('dist');
  const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.pdf': 'application/pdf',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
    '.wasm': 'application/wasm',
  };
  const missing = [];
  const csp =
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'none'";
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://local').pathname;
    try {
      // Optional release smoke check: use the actual public PDF runtime bytes.
      if (
        process.env.INKWIRE_PDF_ASSET_ORIGIN &&
        pathname.startsWith('/pdf/')
      ) {
        const response = await fetch(
          new URL(pathname, process.env.INKWIRE_PDF_ASSET_ORIGIN),
        );
        if (!response.ok) missing.push(pathname);
        res.writeHead(response.status, {
          'Content-Type':
            response.headers.get('content-type') || 'application/octet-stream',
        });
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      const file = path.resolve(
        root,
        '.' + (pathname === '/notebooks' ? '/notebooks.html' : pathname),
      );
      if (!file.startsWith(root + path.sep)) throw Error('Path');
      const bytes = await fs.readFile(file);
      const headers = {
        'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      };
      if (file.endsWith('/notebooks.html'))
        headers['Content-Security-Policy'] = csp;
      res.writeHead(200, headers);
      res.end(bytes);
    } catch {
      if (pathname.startsWith('/pdf/')) missing.push(pathname);
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const worker = await fetch(base + '/pdf/pdf.worker.min.mjs');
    assert.equal(worker.status, 200, 'The release must contain the PDF worker');
    assert.match(worker.headers.get('content-type'), /javascript/);
    await worker.arrayBuffer();
    browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROME_CHANNEL
        ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL }
        : {}),
    });
    for (const role of ['teacher', 'student']) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
      });
      const page = await context.newPage();
      const errors = [],
        workers = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('worker', (worker) => workers.push(worker.url()));
      page.on('console', (message) => {
        if (/fake worker/i.test(message.text())) errors.push(message.text());
      });
      const query = new URLSearchParams({
        preview: '1',
        role,
        notebookId:
          '10000000-0000-4000-8000-000000000001.20000000-0000-4000-8000-000000000001',
        sectionId: 'printouts',
        pageId: '00000000-0000-4000-8000-000000000001',
      });
      await page.goto(base + '/notebooks.html?' + query);
      await page.locator('#worksheet-embed .pdf-canvas').first().waitFor();
      await page
        .locator('#worksheet-embed .page-loading')
        .first()
        .waitFor({ state: 'hidden' });
      assert.equal(
        await page.locator('#worksheet-embed .pdf-canvas').count(),
        2,
      );
      const darkPixels = await page
        .locator('#worksheet-embed .pdf-canvas')
        .first()
        .evaluate((canvas) => {
          const pixels = canvas
            .getContext('2d')
            .getImageData(0, 0, canvas.width, canvas.height).data;
          let count = 0;
          for (let i = 0; i < pixels.length; i += 4)
            if (
              pixels[i + 3] &&
              pixels[i] < 180 &&
              pixels[i + 1] < 180 &&
              pixels[i + 2] < 180
            )
              count++;
          return count;
        });
      assert.ok(
        darkPixels > 100,
        'The PDF has rendered visible text, not just an empty canvas',
      );
      await page.locator('#worksheet-embed [data-page="1"]').first().click();
      await page
        .locator('#worksheet-embed .page-loading')
        .nth(1)
        .waitFor({ state: 'hidden' });
      assert.ok(
        workers.some((url) => url.endsWith('/pdf/pdf.worker.min.mjs')),
        'A real PDF worker is running',
      );
      assert.deepEqual(errors, []);
      if (role === 'teacher')
        await page.screenshot({
          path: '/tmp/inkwire-pdf-printout-restored.png',
        });
      await context.close();
    }
    assert.deepEqual(
      missing,
      [],
      'All requested PDF support files are present',
    );
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
