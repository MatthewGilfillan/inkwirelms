# Reliability and transcript recovery — 4 December 2026

## Changes

- Assignment submissions and published reviews reuse matching immutable snapshots after a partial write or index conflict. Reusing an operation ID for different content is rejected. Original notebook work is preserved.
- Forms imports use Workers-compatible manual redirects and reject 3xx responses without forwarding Google credentials.
- Published lesson feedback locks the course's recorded timezone, in both the preliminary validation and atomic SQL guard. Display timezone preferences remain independent.
- Authorized file mutations reconcile old, expired upload reservations. Missing uploads release quota; uploaded bytes become private teacher files. Active/recent uploads are preserved, and cleanup failures retain provider pointers for retry.
- Reconnecting Zoom releases an eligible backed-off recap immediately. Disconnected hosts do not consume recap retries. This deliberately ports the existing Live reconnect fix.
- Both automatic checks and the teacher’s **Get lesson transcript** action save one transcript per lesson in that class’s **Class files → Class transcripts**. The lesson and folder open the same file. Teachers of that class can read it.
- When the cloud recording and retained meeting transcript are unavailable, the LMS also checks the host’s Zoom My Notes for the exact occurrence. It archives the timestamped speech and speaker labels from a single matching note. Personal notes and generated note text stay in Zoom. If Zoom returns several notes, the teacher can choose the correct transcript for manual upload.
- The scheduled Worker checks opted-in lessons after a verified Zoom end event. A timetable check also looks for missing end events from the past 14 days, starting five minutes after the planned end. Automatic discovery requires a host connection and a link in place by the scheduled end time. It verifies a unique historical occurrence and refuses ambiguous matches. Teachers can request older retained materials from the lesson.
- The transcript and Zoom recap are checked independently. A partial success is saved immediately. The next attempt checks the missing item. The existing recap job backs off between attempts and stops after 12 unsuccessful attempts. Historical occurrence discovery has its own persisted retry schedule. A teacher can choose **Check Zoom again** from **Recording & transcripts**, including when the transcript was already filed.
- A successful manual recap check publishes the recap on the class timeline. The dialog discloses this before the check. A one-time teacher check also works for a managed meeting whose automatic recaps are switched off.
- Saving a transcript and importing a native Zoom recap work without AI planning. The existing opted-in AI path can supply a recap when Zoom’s summary is unavailable, extract supported learning goals and generate a quiz draft. It can reuse a file verified for the exact Zoom occurrence. A manual upload or a legacy file without occurrence metadata is retained. AI input for those lessons still comes from the verified Zoom session.
- Safe logs distinguish unmatched webhooks from failures in transcript fetching, archiving and summary generation. They exclude tokens, download URLs and transcript content.
- Default test discovery includes `.test.cjs` and `.test.mjs` files.

## Verification

The LMS suite covers storage, scheduling, access and retry behavior. The Zoom browser tests exercise the teacher’s empty dialog, the manual follow-up and downloading the same file from Class files. New checks include injected storage interruptions, same-ID retries, copied PDF bytes, a feedback-publication race, exhausted file reservations, real workerd Forms execution, empty-dialog recovery, missed-webhook backfill, mismatched/ambiguous Zoom instances, summary identity and reconnect recovery. No tests use production student data or credentials. Application and Worker bundling must also pass before release.

The shared assignment, timezone, Forms, upload and reconnect fixes are deliberately ported to Ink Wire Live, preserving its older schema and teaching features. The transcript archive/dialog changes are LMS-specific because the Live baseline lacks the LMS transcript schema.

## Required live checks before release

The source base is LMS main `7cfc1585e95fa44b3ae85e8e12b8a5f0a6544603`. Preserve and reconcile any newer deployed or unpushed work. No production resources or secrets are included in this patch. Apply the additive D1 migration `0032_zoom_lesson_followup.sql` to the existing LMS database before deploying the Worker. It records Zoom occurrence provenance and scheduled checks, preserves existing class files, and requeues recent incomplete opted-in jobs that had already stopped.

1. Confirm the existing production Worker, database and private bucket, and the currently deployed source. Use the existing production release procedure; do not provision replacement resources or deploy the development placeholders.
2. Apply the pending D1 migration through the existing production release process and confirm the scheduled trigger is enabled. The existing production-config generator declares a five-minute cron; this patch does not verify the live trigger.
3. In the Zoom app's event delivery logs, check the affected session's `meeting.ended` and transcript-completed events against `https://inkwire-education.com/api/zoom/webhook`. Verify the exact active app, endpoint and delivery response. A 204 can mean an event was safely ignored because no unique lesson matched; see `zoom_webhook_unmatched`.
4. Confirm host-level transcript retention and the transcript API permission. Receiving a Zoom AI summary is not proof that its downloadable transcript was retained or that the app can read it.
5. For manual discovery of a missed historical occurrence, Zoom must grant `meeting:read:list_past_instances` and `meeting:read:past_meeting`. Already-linked ended occurrences do not require these discovery calls. Changes to scopes require the host's normal Zoom authorization flow; this patch does not change app permissions.
6. Importing Zoom's own summary requires `meeting:read:summary`. The existing pilot documentation says this permission was previously not requested. If absent, transcript saving can still succeed and the normal LMS recap stays queued. The AIC transcript-completed event also requires its corresponding summary event subscription/permission. `meeting.ended` remains the delayed-check fallback.
7. Confirm the two affected lessons' dates, start times and course timezone against Zoom's actual session times. Recovery intentionally refuses unclear matches or attempts to replace a different linked occurrence.
8. Test recovery on an affected lesson, then verify the teacher-only archive, shared recap and family access separately. Ready teacher corrections and existing quizzes must remain intact.
9. For My Notes recovery, add the user-level scopes `my_notes:read:note` and `my_notes:read:content` to the Ink Wire Zoom app and reauthorize its host connection. Cloud-recording and retained-transcript imports work with their existing grants.

## Interpreting a missing recap

- An inherited weekday meeting can say “waiting” without a `zoom_lessons` occurrence row or any queued job. That is not evidence of Zoom processing a transcript.
- No occurrence/job: inspect webhook delivery, host/account identity, weekday opt-in and timetable matching.
- Pending job with no attempts long after `available_at`: inspect cron execution and the Zoom connection. The Class files archive and the native Zoom recap check can run without OpenAI.
- A pending job with attempts: inspect the sanitized worker stage/error status; transcript availability, permissions or AI processing may be failing.
- Disconnected host: reconnect without consuming retries, then resume the existing job.
- Recap ready but no archived file on an older release: older processing discarded raw transcript text. Recover the retained transcript explicitly.

The exact cause of the user's last two missing recaps was not established from production logs. Cloudflare CLI authentication and an authenticated production LMS session were unavailable during implementation. Do not report the live issue as repaired until deployment and the affected lessons are verified.

## Primary API references

- Zoom Meetings API: https://developers.zoom.us/docs/api/meetings/ — past meeting instances, past meeting details, transcript and meeting-summary endpoints.
- Zoom webhook events: https://developers.zoom.us/docs/api/meetings/events/ — meeting-ended, recording-transcript-completed and AIC-transcript-completed payloads.
- [Zoom My Notes API](https://developers.zoom.us/docs/api/my-notes/)
