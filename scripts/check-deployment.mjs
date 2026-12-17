import { readFile } from 'node:fs/promises';
const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
const invalid =
  !config.vars?.APP_ORIGIN ||
  config.vars.APP_ORIGIN.includes('.invalid') ||
  config.d1_databases?.some((db) => db.database_id.startsWith('00000000-'));
if (invalid) {
  console.error(
    'Deployment is not configured. Provision independent database, private file storage, origin, email binding and secrets for this product first. Never reuse the other product or legacy production bindings.',
  );
  process.exitCode = 1;
}
