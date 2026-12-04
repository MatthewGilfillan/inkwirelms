import {findClassTranscript, saveClassTranscript} from './class-transcripts.mjs';
import {fetchZoomSummary, fetchZoomTranscript} from './zoom-transcripts.mjs';
import {zoomError} from './zoom-connection.mjs';

export function transcriptMessage(error) {
  if (error?.archivePending || error?.myNotesMessage) return error.message;
  if (error?.zoomStatus === 403) return 'Zoom denied access to this transcript. Check the host’s transcript permissions in Zoom.';
  if (error?.zoomStatus === 404 || error?.transcriptPending) return 'Zoom has no downloadable transcript for this session yet. Check transcript retention in Zoom.';
  return 'Zoom has not supplied an accessible transcript for this session. Check the host connection and try again.';
}

// Used only by the opted-in recap job. A teacher-uploaded file or an older file
// without verified occurrence metadata is never taken as input for another meeting.
export async function transcriptForRecap(env, meeting) {
  const file = await env.DB.prepare('SELECT storage_key FROM class_files WHERE class_id=? AND transcript_lesson_id=? AND zoom_occurrence_uuid=? AND ready=1')
    .bind(meeting.class_id, meeting.lesson_id, meeting.meeting_uuid).first();
  const object = file && await env.WORKSHEETS.get(file.storage_key);
  if (object) return {text:new TextDecoder().decode(await object.arrayBuffer()), source:'', recordingURL:''};
  return fetchZoomTranscript(env, meeting);
}

// Each artifact can arrive first. Persist a successful result immediately.
export async function followUpZoomLesson(env, {user, meeting, lesson, courseRevision, includeSummary, automatic = false}) {
  const {class_id:classId, lesson_id:lessonId} = meeting;
  let file = await findClassTranscript(env, classId, lessonId, meeting.meeting_uuid);
  let transcript = null, transcriptError = null, summaryError = null;
  if (!file) {
    try {
      transcript = await fetchZoomTranscript(env, meeting);
    } catch (error) {
      // A different occurrence, invalid file or unsafe download is a hard failure.
      if (!error.zoomStatus && !error.transcriptPending) throw error;
      transcriptError = error;
    }
    if (transcript) {
      const title = (lesson.title || 'Lesson').replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0,95);
      const filename = [lesson.date, title, 'Zoom transcript.txt'].filter(Boolean).join(' - ');
      try {
        file = await saveClassTranscript(env, user, {classId, lessonId, courseRevision, filename,
          bytes:new TextEncoder().encode(transcript.text), meeting:{...meeting, autoArchive:automatic}});
      } catch (error) {
        error.followUpStage = 'archive';
        if (!error.archivePending) throw error;
        transcriptError = error;
      }
    }
  }
  if (includeSummary && meeting.recap_status !== 'ready') {
    let summary;
    try { summary = await fetchZoomSummary(env, meeting); }
    catch (error) { summaryError = error; }
    if (summary) {
      const saved = await env.DB.prepare(`UPDATE zoom_lessons SET recap_summary=?,recap_status='ready',recap_updated_at=?,revision=revision+1,
        recording_url=coalesce(nullif(?,''),recording_url),transcript_source=coalesce(nullif(?,''),transcript_source)
        WHERE class_id=? AND lesson_id=? AND meeting_uuid=? AND revision=? AND meeting_state='ended' AND recap_status<>'ready'
        AND (?=0 OR auto_recap=1) AND EXISTS(SELECT 1 FROM zoom_connections c WHERE c.user_id=zoom_lessons.connection_user_id
          AND c.zoom_user_id=? AND c.account_id=? AND c.reconnect_required=0)
        AND EXISTS(SELECT 1 FROM course_overviews o JOIN classes c ON c.id=o.class_id WHERE c.id=zoom_lessons.class_id
          AND o.revision=? AND c.deleted_at IS NULL AND (c.owner_id=? OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?)))
        RETURNING revision`)
        .bind(summary, Date.now(), transcript?.recordingURL||'', transcript?.source||'', classId, lessonId, meeting.meeting_uuid, meeting.revision, Number(automatic),
          meeting.zoom_user_id, meeting.account_id, courseRevision, user.id, user.id).first();
      if (!saved) zoomError('The lesson or its recap changed. Reopen the lesson to see the latest result.', 409);
      meeting = {...meeting, recap_status:'ready', recap_summary:summary, revision:saved.revision};
    }
  }
  return {file, transcript, meeting, transcriptError, summaryError};
}
