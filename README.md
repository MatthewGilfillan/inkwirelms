# Ink Wire LMS

Ink Wire LMS focuses on course management, notebooks, assignments, assessment and family access. The live teaching canvas, teaching desk and small-whiteboard application are excluded.

## Source baseline

Created on 23 November 2026 from the current `work/ink-note-release` working tree, including its unfinished changes, based on commit `eb75471`. The local source checkpoint is retained separately. This is a source split, not a new production deployment or a completed security audit. Existing source and the production application have not been changed.

The sibling repository is `MatthewGilfillan/inkwirelive`. Common fixes should be reviewed for both products. Each has independent Git history, deployment configuration and future storage resources.

## Development

Use Node.js 24 or a compatible version supporting `node:sqlite`.

```sh
npm ci
npm test
npm run build
```

The committed `dist` directory contains both hand-maintained web modules and built assets. Build scripts also generate ignored notebook/PDF runtime assets. Do not delete `dist` as a build cleanup step.

## Environment isolation

`wrangler.jsonc` uses a unique development worker/storage name, a deliberately invalid database ID and origin, disabled external integrations, and disabled accounts. It contains no production resource bindings or scheduled jobs. `npm run deploy` refuses this unconfigured setup.

Before running an authenticated hosted pilot, provision a dedicated D1 database, private R2 bucket, email binding, origin and independent secrets. Apply migrations only to the selected product's database. Populate development with fictional records; do not duplicate production account sessions or OAuth tokens. Configure cron jobs deliberately only when ready to exercise background processing.

The original migration sequence is retained for schema compatibility, including historical features not exposed by this edition. A migration file is not a public API.

## Scope and remaining verification

Notebook formatting, PDF work, course planning, quizzes, feedback, assessment and parent views remain. Classroom entry pages are omitted and direct classroom API requests return 404. Existing notebook board features and lesson-session records remain; no production data has been deleted.

The single-role account requirement and broader authorization model need a dedicated review. This split does not certify them or fix every issue in the inherited code. Do not represent source-only checks as production or multi-device verification.
