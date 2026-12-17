import { readFile, writeFile } from 'node:fs/promises';

const databaseId = process.env.INKWIRE_PRODUCTION_D1_ID?.trim();
const bucketName = process.env.INKWIRE_PRODUCTION_R2_BUCKET?.trim();
if (
  !databaseId ||
  !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(databaseId) ||
  databaseId.startsWith('00000000-')
) {
  throw new Error(
    'Set INKWIRE_PRODUCTION_D1_ID to the existing LMS database ID.',
  );
}
if (
  !bucketName ||
  !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucketName) ||
  bucketName.endsWith('-development-files')
) {
  throw new Error(
    'Set INKWIRE_PRODUCTION_R2_BUCKET to the existing private LMS bucket.',
  );
}

const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
const product = await import('../dist/product.mjs');
if (config.name !== 'inkwirelms-development' || product.LIVE_TEACHING) {
  throw new Error('Run this command from the Ink Wire LMS repository.');
}

config.name = 'inkwire-education';
config.workers_dev = true;
config.keep_vars = true;
config.vars = { APP_ORIGIN: 'https://inkwire-education.com' };
config.d1_databases = [
  {
    binding: 'DB',
    database_id: databaseId,
    migrations_dir: 'cloudflare/migrations',
  },
];
config.r2_buckets = [{ binding: 'WORKSHEETS', bucket_name: bucketName }];
config.send_email = [
  {
    name: 'EMAIL',
    allowed_sender_addresses: ['accounts@inkwire-education.com'],
  },
];
config.triggers = { crons: ['*/5 * * * *'] };

// Cloudflare's build command already builds all of the required assets.
delete config.build;

await writeFile(
  'wrangler.production.jsonc',
  JSON.stringify(config, null, 2) + '\n',
  { mode: 0o600 },
);
