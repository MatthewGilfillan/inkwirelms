# Reliability and transcript recovery — 3 December 2026

## Changes

- Assignment submissions and published reviews reuse matching immutable snapshots after a partial write or index conflict. Reusing an operation ID for different content is rejected. Original notebook work is preserved.
- Forms imports use Workers-compatible manual redirects and reject 3xx responses without forwarding Google credentials.
- Published lesson feedback locks the course's recorded timezone, in both the preliminary validation and atomic SQL guard. Display timezone preferences remain independent.
- Authorized file mutations reconcile old, expired upload reservations. Missing uploads release quota; uploaded bytes become private teacher files. Active/recent uploads are preserved, and cleanup failures retain provider pointers for retry.
- Reconnecting Zoom releases an eligible backed-off recap immediately. Disconnected hosts do not consume recap retries. This deliberately ports the existing Live reconnect fix.
- Automatic recap processing now archives its downloaded transcript in the existing teacher-only Class transcripts folder before generating the recap. This is a requested behavior change: earlier processing deliberately discarded transcript text. Opt-out, host identity, course revision and meeting revision guards apply. Existing archived transcripts are reused.
- The empty recording dialog offers **Get lesson transcript** with a Zoom icon, independently of manual-upload controls. It refreshes the linked revision before each attempt.
- If a completion webhook was missed, explicit recovery queries ended Zoom instances near the lesson's scheduled time, verifies the exact instance and host, and binds only an unambiguous authorized weekday lesson. It never substitutes the numeric meeting ID's latest occurrence.
- A manual recovery saves the retained transcript and queues the LMS recap. When summary access is available, it also imports Zoom's existing summary without overwriting a ready/corrected recap. A missing summary permission does not discard a successfully saved transcript.
- Safe logs distinguish unmatched webhooks from failures in transcript fetching, archiving and summary generation. They exclude tokens, download URLs and transcript content.
- Default test discovery includes `.test.cjs` and `.test.mjs` files.

## Verification

The complete LMS suite passes (415 tests at implementation). New checks include injected storage interruptions, same-ID retries, copied PDF bytes, a feedback-publication race, exhausted file reservations, real workerd Forms execution, empty-dialog recovery, missed-webhook backfill, mismatched/ambiguous Zoom instances, summary identity and reconnect recovery. No tests use production student data or credentials. Application and Worker bundling must also pass before release.

The shared assignment, timezone, Forms, upload and reconnect fixes are deliberately ported to Ink Wire Live, preserving its older schema and teaching features. The transcript archive/dialog changes are LMS-specific because the Live baseline lacks the LMS transcript schema.

## Required live checks before release

The source base is LMS main `7cfc1585e95fa44b3ae85e8e12b8a5f0a6544603`. Preserve and reconcile any newer deployed or unpushed work. No production resources or secrets are included in this patch. No new database migration is required for an LMS deployment that already has migration 0031_class_transcript_files.sql.

1. Confirm the existing production Worker, database and private bucket, and the currently deployed source. Use the existing production release procedure; do not provision replacement resources or deploy the development placeholders.
2. Confirm the scheduled trigger is enabled. The existing production-config generator declares a five-minute cron; this patch does not verify the live trigger.
3. In the Zoom app's event delivery logs, check the affected session's `meeting.ended` and transcript-completed events against `https://inkwire-education.com/api/zoom/webhook`. Verify the exact active app, endpoint and delivery response. A 204 can mean an event was safely ignored because no unique lesson matched; see `zoom_webhook_unmatched`.
4. Confirm host-level transcript retention and the transcript API permission. Receiving a Zoom AI summary is not proof that its downloadable transcript was retained or that the app can read it.
5. For manual discovery of a missed historical occurrence, Zoom must grant `meeting:read:list_past_instances` and `meeting:read:past_meeting`. Already-linked ended occurrences do not require these discovery calls. Changes to scopes require the host's normal Zoom authorization flow; this patch does not change app permissions.
6. Importing Zoom's own summary requires `meeting:read:summary`. The existing pilot documentation says this permission was previously not requested. If absent, transcript saving can still succeed and the normal LMS recap stays queued. The AIC transcript-completed event also requires its corresponding summary event subscription/permission. `meeting.ended` remains the delayed-check fallback.
7. Confirm the two affected lessons' dates, start times and course timezone against Zoom's actual session times. Recovery intentionally refuses unclear matches or attempts to replace a different linked occurrence.
8. Test recovery on an affected lesson, then verify the teacher-only archive, shared recap and family access separately. Ready teacher corrections and existing quizzes must remain intact.

## Interpreting a missing recap

- An inherited weekday meeting can say “waiting” without a `zoom_lessons` occurrence row or any queued job. That is not evidence of Zoom processing a transcript.
- No occurrence/job: inspect webhook delivery, host/account identity, weekday opt-in and timetable matching.
- Pending job with no attempts long after `available_at`: inspect cron execution and the Zoom/AI feature configuration.
- A pending job with attempts: inspect the sanitized worker stage/error status; transcript availability, permissions or AI processing may be failing.
- Disconnected host: reconnect without consuming retries, then resume the existing job.
- Recap ready but no archived file on an older release: older processing discarded raw transcript text. Recover the retained transcript explicitly.

The exact cause of the user's last two missing recaps was not established from production logs. Cloudflare CLI authentication and an authenticated production LMS session were unavailable during implementation. Do not report the live issue as repaired until deployment and the affected lessons are verified.

## Primary API references

- Zoom Meetings API: https://developers.zoom.us/docs/api/meetings/ — past meeting instances, past meeting details, transcript and meeting-summary endpoints.
- Zoom webhook events: https://developers.zoom.us/docs/api/meetings/events/ — meeting-ended, recording-transcript-completed and AIC-transcript-completed payloads.
