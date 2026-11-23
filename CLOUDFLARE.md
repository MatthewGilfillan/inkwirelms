# Deploy Ink Wire LMS on Cloudflare

The production target is the existing `inkwire-education` Worker for `inkwire-education.com`. Configure its Git source as `MatthewGilfillan/inkwirelms`, branch `main`. The top-level Wrangler configuration is for isolated development.

In Workers Builds, select the LMS repository and set the root to `/`, build command to `npm test && npm run build`, and deploy command to `npm run deploy:production`. Keep production database and bucket identifiers in the Cloudflare build variables `INKWIRE_PRODUCTION_D1_ID` and `INKWIRE_PRODUCTION_R2_BUCKET`. Use the existing production resources. The deploy command writes an ignored production Wrangler configuration. Existing account, Google, Zoom and OpenAI settings stay in the Worker. Keep previews disabled unless they have their own resources.

## First deployment from the LMS repository

The installed production schema has migrations through 0029 except 0022 and 0023. Migration 0022 creates tables referenced by lesson finalization. Migration 0023 supports the Google Forms handoff. Migration 0030 adds Zoom fields with compatible defaults. The LMS migration leaves historical recap job rows alone. The two existing eligible meetings can be reviewed separately if their recaps are needed.

1. Record the deployed Worker version and obtain a D1 Time Travel bookmark. Validate the production configuration and Worker bundle with `wrangler versions upload --config wrangler.production.jsonc --dry-run`.
2. Check pending migrations with `wrangler d1 migrations list DB --remote --config wrangler.production.jsonc`. Apply only the reviewed migrations to the existing database before promotion. Confirm the list is empty afterward.
3. Deploy the tested build and check production account readiness at `/api/status`. Check that the teacher workspace still requires authentication and the teaching desk returns 404.

Roll back the Worker to the recorded version if the release fails. The three initial schema migrations are additive, so a Worker rollback can normally leave them in place. Use D1 Time Travel only if a database repair requires it, since restoring a bookmark can remove legitimate writes after that point.

For changes to the production domain, email, or scheduled jobs, review the existing Cloudflare settings before editing. Preview and Live development use separate data and credentials.
