import {recoverZoomRecaps} from './zoom-connection.mjs';
import {fetchZoomTranscript} from './zoom-transcripts.mjs';
import {followUpZoomLesson,transcriptMessage} from './zoom-lesson-followup.mjs';
import { hasAccountAccess } from './account-access.mjs';
import {zoomEnabled,zoomConfigured,zoomAPI,zoomError} from './zoom-connection.mjs';
import {meetingDetails} from '../dist/zoom-model.mjs';
import {lessonStart} from '../dist/lesson-feedback-model.mjs';
import {limitClassAction} from './classes.mjs';
import {formatSummaryText} from '../dist/summary-format.mjs';
import {weeklyZoomMap,weeklyMeetingFor} from './zoom-weekly.mjs';
import {findClassTranscript} from './class-transcripts.mjs';
import {recoverTranscriptOccurrence} from './zoom-transcript-recovery.mjs';
export async function zoomLessonMap(env,classId,teacher=false,lessons=[]){
 if(!zoomEnabled(env))return new Map();const rows=(await env.DB.prepare('SELECT z.*,COALESCE((SELECT 1-reconnect_required FROM zoom_connections WHERE user_id=z.connection_user_id),0) AS host_connected FROM zoom_lessons z WHERE class_id=?').bind(classId).all()).results;
 const map=new Map(rows.map(row=>[row.lesson_id,projectZoomMeeting(row,teacher)])),weekly=await weeklyZoomMap(env,classId,teacher);for(const [index,lesson] of lessons.entries()){const id=lesson.id||'legacy-'+(index+1);if(!map.has(id)){const meeting=weeklyMeetingFor(weekly,lesson);if(meeting)map.set(id,meeting);}}return map;
}
export function projectZoomMeeting(row,teacher=false){return row?{revision:row.revision,meetingId:row.meeting_id,joinURL:row.join_url,passcode:row.passcode,recordingURL:row.recording_url,state:row.meeting_state,managed:!!row.connection_user_id,autoRecap:!!row.auto_recap,recapStatus:row.recap_status,recapSummary:row.recap_status==='ready'?row.recap_summary:'',learningGoals:row.recap_status==='ready'?row.recap_learning_goals||'':'',...(teacher?{zoomDisconnected:!!row.auto_recap&&!row.host_connected,canReadTranscript:Boolean(row.connection_user_id&&row.meeting_uuid&&row.meeting_state==='ended'),recapDraft:row.recap_summary,autoQuiz:!!row.auto_quiz,quizStatus:row.quiz_status,nextQuizLessonId:row.next_quiz_lesson_id}:{})}:null;}
export async function endZoomForLesson(env,cid,lid){
 if(!zoomEnabled(env))return;const row=await env.DB.prepare('SELECT z.*,COALESCE((SELECT 1-reconnect_required FROM zoom_connections WHERE user_id=z.connection_user_id),0) AS host_connected FROM zoom_lessons z WHERE class_id=? AND lesson_id=?').bind(cid,lid).first();if(!row?.connection_user_id)return;
 if(row.meeting_state==='ended'){await recoverZoomRecaps(env,row.connection_user_id,cid,lid);return;}
 const meeting=await zoomAPI(env,row.connection_user_id,'/meetings/'+row.meeting_id);if(String(meeting.uuid)!==row.meeting_uuid)zoomError('The Zoom meeting instance changed. End it in Zoom and untick the Zoom end option here.',409);
 if(meeting.status==='started')await zoomAPI(env,row.connection_user_id,'/meetings/'+row.meeting_id+'/status',{method:'PUT',body:{action:'end'}});
 await env.DB.prepare("UPDATE zoom_lessons SET meeting_state='ended' WHERE class_id=? AND lesson_id=? AND meeting_uuid=?").bind(cid,lid,row.meeting_uuid).run();
 await recoverZoomRecaps(env,row.connection_user_id,cid,lid);
}
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
async function followUpStatus(env,cid,lid,uuid) {
 const job=uuid&&await env.DB.prepare('SELECT status,max(available_at,lease_until) AS next_at FROM zoom_recap_jobs WHERE class_id=? AND lesson_id=? AND meeting_uuid=?').bind(cid,lid,uuid).first();
 const check=job||await env.DB.prepare("SELECT CASE WHEN attempts>=12 THEN 'failed' ELSE 'pending' END AS status,next_check_at AS next_at FROM zoom_occurrence_checks WHERE class_id=? AND lesson_id=?").bind(cid,lid).first();
 return check?{status:check.status,nextAt:check.status==='pending'?check.next_at:null}:null;
}
export async function handleZoomMeetings(request,env,user,{readJSON}){try{
 if(!hasAccountAccess(user))zoomError('Please sign in.',401);if(!zoomEnabled(env))zoomError('Zoom meeting setup is not enabled yet.',503);
 const match=new URL(request.url).pathname.match(/^\/api\/zoom\/classes\/([a-f0-9-]{36})\/lessons\/([a-zA-Z0-9-]{1,80})$/);if(!match)zoomError('Lesson not found.',404);const [,cid,lid]=match,teacher=user.requestedRole==='teacher';if(!['teacher','student','parent'].includes(user.requestedRole))zoomError('Class not found.',404);
 const row=await env.DB.prepare(`SELECT c.id,o.content,o.revision AS course_revision FROM classes c LEFT JOIN course_overviews o ON o.class_id=c.id WHERE c.id=? AND c.deleted_at IS NULL AND ${teacher?'(c.owner_id=? OR EXISTS(SELECT 1 FROM class_teachers t WHERE t.class_id=c.id AND t.user_id=?))':user.requestedRole==='student'?'EXISTS(SELECT 1 FROM class_students s JOIN learners l ON l.id=s.learner_id WHERE s.class_id=c.id AND l.user_id=?)':'EXISTS(SELECT 1 FROM class_students s JOIN learner_parents p ON p.learner_id=s.learner_id WHERE s.class_id=c.id AND p.parent_id=?)'}`).bind(cid,user.id,...(teacher?[user.id]:[])).first();
 const course=row?.content?JSON.parse(row.content):null,lesson=course?.lessons?.find((l,i)=>(l.id||'legacy-'+(i+1))===lid);if(!lesson)zoomError('Lesson not found.',404);
 const get=()=>env.DB.prepare('SELECT z.*,COALESCE((SELECT 1-reconnect_required FROM zoom_connections WHERE user_id=z.connection_user_id),0) AS host_connected FROM zoom_lessons z WHERE class_id=? AND lesson_id=?').bind(cid,lid).first();let current=await get();
 if(request.method==='GET'){
  const meeting=projectZoomMeeting(current,teacher)||weeklyMeetingFor(await weeklyZoomMap(env,cid,teacher),lesson);
  return json({userId:user.id,meeting,configured:teacher&&zoomConfigured(env),...(teacher&&meeting?.autoRecap?{followUp:await followUpStatus(env,cid,lid,current?.meeting_uuid)}:{})});
 }
 if(request.method!=='POST')zoomError('Use GET or POST.',405);if(!teacher)zoomError('Only teachers can change meeting details.',403);if(request.headers.get('Origin')!==env.APP_ORIGIN||request.headers.get('Sec-Fetch-Site')==='cross-site')zoomError('Invalid origin.',403);
 const input=await readJSON(request,20000);if(input.expectedUserId!==user.id)zoomError('Your account changed. Reload the meeting settings.',401);if(!Number.isInteger(input.revision)||input.revision!==(current?.revision||0))zoomError('The meeting changed. Reopen its settings.',409);if(!await limitClassAction(env,user.id,'zoom-meeting',60))zoomError('Please wait a moment before trying again.',429);
 if(input.action==='read-transcript'||input.action==='save-transcript'){
  const save=input.action==='save-transcript';
  const includeSummary=save&&input.importSummary===true;
  if(save&&!includeSummary){
   const existing=await findClassTranscript(env,cid,lid,current?.meeting_uuid);
   if(existing)return json({transcript:existing});
  }
  if(!current?.connection_user_id||!current.meeting_uuid||current.meeting_state!=='ended')current=await recoverTranscriptOccurrence(env,cid,lid,course,lesson,current,row.course_revision);
  const connection=await env.DB.prepare('SELECT zoom_user_id,account_id,reconnect_required FROM zoom_connections WHERE user_id=?').bind(current.connection_user_id).first();
  if(!connection||connection.reconnect_required)zoomError('The host needs to reconnect Zoom before this lesson can be checked.',409);
  if(!await limitClassAction(env,user.id,'zoom-transcript-view',8))zoomError('Please wait a moment before checking Zoom again.',429);
  const meeting={...current,...connection};
  if(save){
   let result;
   try{result=await followUpZoomLesson(env,{user,meeting,lesson,courseRevision:row.course_revision,includeSummary});}
   catch(error){if(error.status)throw error;zoomError('Zoom could not verify the requested lesson materials. Reopen the lesson and check its meeting.',409);}
   await recoverZoomRecaps(env,current.connection_user_id,cid,lid);
   if(!includeSummary){
    if(!result.file)zoomError(transcriptMessage(result.transcriptError),409);
    return json({transcript:result.file});
   }
   const ready=result.meeting.recap_status==='ready';
   if(ready&&result.file&&(!current.auto_quiz||current.quiz_status!=='waiting')){
    await env.DB.prepare(`UPDATE zoom_recap_jobs SET status='done',lease_until=0
      WHERE class_id=? AND lesson_id=? AND meeting_uuid=? AND status<>'done' AND lease_until<=?
      AND EXISTS(SELECT 1 FROM zoom_lessons z WHERE z.class_id=zoom_recap_jobs.class_id AND z.lesson_id=zoom_recap_jobs.lesson_id
        AND z.meeting_uuid=zoom_recap_jobs.meeting_uuid AND z.revision=? AND z.recap_status='ready' AND (z.auto_quiz=0 OR z.quiz_status<>'waiting'))`)
      .bind(cid,lid,current.meeting_uuid,Date.now(),result.meeting.revision).run();
   }
   const summaryMessage=ready?'':result.summaryError?.zoomStatus===403?'Zoom denied access to the meeting summary. Check the host’s summary permission.':'Zoom has not supplied a summary for this session yet.';
   return json({transcript:result.file,transcriptMessage:result.file?'':transcriptMessage(result.transcriptError),
    summaryStatus:ready?'ready':'waiting',summaryMessage,followUp:current.auto_recap?await followUpStatus(env,cid,lid,current.meeting_uuid):null});
  }
  let transcript;
  try{transcript=await fetchZoomTranscript(env,meeting);}catch(error){zoomError(transcriptMessage(error),409);}
  const latest=await get();
  if(!latest||latest.revision!==current.revision||latest.meeting_uuid!==current.meeting_uuid)zoomError('The lesson meeting changed. Open it again.',409);
  await recoverZoomRecaps(env,current.connection_user_id,cid,lid);
  return json({text:transcript.text,recordingURL:transcript.recordingURL});
 }else if(input.action==='save'){
  if(current?.connection_user_id)zoomError('This meeting is managed by Ink Wire. Remove it before attaching a different meeting.',409);
  if(current&&!current.meeting_id)zoomError('Review the incomplete setup in Zoom, then remove the lesson link before attaching its details.',409);
  let details;try{details=meetingDetails(input);}catch(error){zoomError(error.message);}
  const saved=input.revision===0?await env.DB.prepare('INSERT INTO zoom_lessons(class_id,lesson_id,meeting_id,join_url,passcode,recording_url,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING revision').bind(cid,lid,details.meetingId,details.joinURL,details.passcode,details.recordingURL,user.id,Date.now()).first():await env.DB.prepare('UPDATE zoom_lessons SET meeting_id=?,join_url=?,passcode=?,recording_url=?,revision=revision+1,updated_by=?,updated_at=? WHERE class_id=? AND lesson_id=? AND revision=? RETURNING revision').bind(details.meetingId,details.joinURL,details.passcode,details.recordingURL,user.id,Date.now(),cid,lid,input.revision).first();if(!saved)zoomError('The meeting changed. Reopen its settings.',409);
 }else if(input.action==='create'){
  if(current)zoomError('A meeting is already attached to this lesson.',409);if(lesson.status==='cancelled')zoomError('Restore this lesson before creating a meeting.',409);if(!zoomConfigured(env))zoomError('Configure the Zoom connection first.',503);
  if(!await env.DB.prepare('SELECT user_id FROM zoom_connections WHERE user_id=?').bind(user.id).first())zoomError('Connect your Zoom account before creating a meeting.',409);
  let startsAt;try{startsAt=lessonStart(course,lesson);}catch{}if(!Number.isFinite(startsAt))zoomError('Set a valid lesson date, time and time zone first.');
  // Claim before contacting Zoom, so double clicks cannot create two meetings.
  const claim=await env.DB.prepare("INSERT INTO zoom_lessons(class_id,lesson_id,meeting_id,join_url,meeting_state,updated_by,updated_at) VALUES(?,?,'','', 'creating',?,?) ON CONFLICT DO NOTHING RETURNING revision").bind(cid,lid,user.id,Date.now()).first();if(!claim)zoomError('Another teacher is creating this meeting. Refresh shortly.',409);
  let meeting;try{meeting=await zoomAPI(env,user.id,'/users/me/meetings',{method:'POST',body:{topic:lesson.title,type:2,start_time:new Date(startsAt).toISOString(),duration:lesson.lessonMinutes??course.lessonMinutes,timezone:course.timeZone,settings:{waiting_room:true,join_before_host:false,auto_recording:'none',host_video:false,participant_video:false}}});}catch(error){
   // An uncertain response may still have created a Zoom meeting. Keep the
   // claim for explicit reconciliation rather than silently creating duplicates.
   await env.DB.prepare("UPDATE zoom_lessons SET meeting_state='setup_failed' WHERE class_id=? AND lesson_id=? AND meeting_state='creating'").bind(cid,lid).run();throw error;
  }
  let details;try{details=meetingDetails({meetingId:meeting.id,joinURL:meeting.join_url,passcode:meeting.password});}catch{zoomError('Zoom created a meeting but its details need checking. Review it in Zoom before retrying.',502);}
  const connection=await env.DB.prepare('SELECT zoom_user_id FROM zoom_connections WHERE user_id=?').bind(user.id).first();if(!connection||meeting.host_id!==connection.zoom_user_id)zoomError('Zoom returned a meeting for a different host. Review it in Zoom.',502);
  await env.DB.prepare("UPDATE zoom_lessons SET connection_user_id=?,meeting_id=?,meeting_uuid=?,join_url=?,passcode=?,meeting_state='scheduled',auto_recap=?,recap_status=?,auto_quiz=?,quiz_status=?,revision=revision+1 WHERE class_id=? AND lesson_id=? AND meeting_state='creating'").bind(user.id,details.meetingId,String(meeting.uuid||''),details.joinURL,details.passcode,input.autoRecap===true?1:0,input.autoRecap===true?'waiting':'off',input.autoRecap===true&&input.autoQuiz===true?1:0,input.autoRecap===true&&input.autoQuiz===true?'waiting':'off',cid,lid).run();
 }else if(input.action==='correct-recap'){
  if(current?.recap_status!=='ready'||typeof input.summary!=='string'||!input.summary.trim()||input.summary.length>14000)zoomError('Enter a corrected class recap, up to 14,000 characters.');
  const saved=await env.DB.prepare('UPDATE zoom_lessons SET recap_summary=?,recap_updated_at=?,revision=revision+1 WHERE class_id=? AND lesson_id=? AND revision=? RETURNING revision').bind(formatSummaryText(input.summary),Date.now(),cid,lid,input.revision).first();if(!saved)zoomError('The recap changed. Reopen its settings.',409);
 }else if(input.action==='recap-setting'){
  if(!current?.connection_user_id||typeof input.autoRecap!=='boolean'||(input.autoQuiz!==undefined&&typeof input.autoQuiz!=='boolean'))zoomError('Check the automatic recap setting.');
  const quiz=input.autoRecap&&(input.autoQuiz??!!current.auto_quiz),quizStatus=quiz?(current.auto_quiz?current.quiz_status:'waiting'):'off';
  const saved=await env.DB.prepare("UPDATE zoom_lessons SET auto_recap=?,auto_quiz=?,quiz_status=?,recap_status=CASE WHEN recap_status='ready' THEN recap_status ELSE ? END,revision=revision+1 WHERE class_id=? AND lesson_id=? AND revision=? RETURNING revision").bind(input.autoRecap?1:0,quiz?1:0,quizStatus,input.autoRecap?'waiting':'off',cid,lid,input.revision).first();if(!saved)zoomError('The meeting changed. Reopen its settings.',409);
  if(input.autoRecap&&current.meeting_state==='ended')await env.DB.prepare("INSERT INTO zoom_recap_jobs(class_id,lesson_id,meeting_uuid,available_at) VALUES(?,?,?,?) ON CONFLICT(class_id,lesson_id,meeting_uuid) DO UPDATE SET status='pending',attempts=0,available_at=excluded.available_at WHERE zoom_recap_jobs.lease_until<=?").bind(cid,lid,current.meeting_uuid,Date.now(),Date.now()).run();
 }else if(input.action==='retry-recap'){
  if(!current?.connection_user_id||!current.auto_recap||(current.recap_status==='ready'&&(!current.auto_quiz||current.quiz_status!=='needs_attention')))zoomError('No transcript processing is waiting for a retry.',409);
  await env.DB.prepare('INSERT OR IGNORE INTO zoom_recap_jobs(class_id,lesson_id,meeting_uuid,available_at) VALUES(?,?,?,?)').bind(cid,lid,current.meeting_uuid,Date.now()).run();
  await env.DB.prepare("UPDATE zoom_recap_jobs SET status='pending',attempts=0,available_at=?,lease_until=0 WHERE class_id=? AND lesson_id=? AND meeting_uuid=? AND lease_until<=?").bind(Date.now(),cid,lid,current.meeting_uuid,Date.now()).run();
  await env.DB.prepare("UPDATE zoom_lessons SET recap_status=CASE WHEN recap_status='ready' THEN recap_status ELSE 'waiting' END,quiz_status=CASE WHEN auto_quiz=1 AND quiz_status='needs_attention' THEN 'waiting' ELSE quiz_status END,revision=revision+1 WHERE class_id=? AND lesson_id=? AND revision=?").bind(cid,lid,input.revision).run();
 }else if(input.action==='remove'){
  if(current?.meeting_state==='live')zoomError('End the Zoom meeting before removing its lesson link.',409);
  if(current?.recap_status==='ready')zoomError('Keep this completed lesson’s recap. Attach a new meeting to a new lesson.',409);
  await env.DB.prepare('DELETE FROM zoom_lessons WHERE class_id=? AND lesson_id=? AND revision=?').bind(cid,lid,input.revision).run();
 }else zoomError('Unknown meeting action.');
 return json({meeting:projectZoomMeeting(await get(),true)});
 }catch(error){return json({message:error.status?error.message:'Zoom meeting setup could not complete. Please try again.'},error.status||502);}}
