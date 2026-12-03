import {zoomAPI,zoomError} from './zoom-connection.mjs';
import {encodedMeetingUUID} from './zoom-transcripts.mjs';
import {findZoomOccurrence} from './zoom-occurrences.mjs';
import {lessonStart} from '../dist/lesson-feedback-model.mjs';

// Resolve one historical instance, never Zoom's "latest meeting" shortcut.
// Recovery is explicit and teacher-only at the calling route. The verified
// weekday opt-in remains required for a previously unbound recurring lesson.
export async function recoverTranscriptOccurrence(env,cid,lid,course,lesson,current){
 const planned=lessonStart(course,lesson);
 if(lesson.status==='cancelled'||!Number.isFinite(planned)||planned>Date.now())zoomError('This lesson has not finished. Check its scheduled date and time.',409);
 const weekday=new Date(lesson.date+'T12:00:00Z').getUTCDay();
 const weekly=current?null:await env.DB.prepare('SELECT * FROM zoom_weekly_meetings WHERE class_id=? AND weekday=? AND auto_recap=1').bind(cid,weekday).first();
 const linked=current||weekly;
 if(!linked?.connection_user_id||!linked.meeting_id)zoomError('Enable transcripts for the lesson’s weekday meeting first, then try again.',409);
 if(current&&!current.meeting_uuid)zoomError('This lesson has an incomplete Zoom link. Check its meeting settings before importing a transcript.',409);
 const connection=await env.DB.prepare('SELECT zoom_user_id,account_id,reconnect_required FROM zoom_connections WHERE user_id=?').bind(linked.connection_user_id).first();
 if(!connection||connection.reconnect_required)zoomError('The host needs to reconnect Zoom before this transcript can be fetched.',409);
 let instances;
 try{instances=await zoomAPI(env,linked.connection_user_id,'/past_meetings/'+linked.meeting_id+'/instances?'+new URLSearchParams({from:new Date(planned-86400000).toISOString().slice(0,10),to:new Date(planned+86400000).toISOString().slice(0,10)}));}
 catch(error){if(error.zoomStatus===403)zoomError('Zoom has not granted permission to find historical meeting instances. Check the app’s meeting:read:list_past_instances permission, or upload this lesson’s transcript manually.',409);throw error;}
 const candidates=(instances?.meetings||[]).filter(m=>typeof m.uuid==='string'&&m.uuid.length>0&&m.uuid.length<=200&&Math.abs(Date.parse(m.start_time)-planned)<=90*60000);
 if(candidates.length!==1)zoomError(candidates.length?'More than one Zoom session matches this lesson. Check the date/time before choosing its transcript.':'No completed Zoom session matches this lesson’s date and time. Check the course time zone and timetable.',409);
 const instance=candidates[0];
 if(current?.meeting_uuid&&current.meeting_uuid!==instance.uuid)zoomError('The completed session differs from the lesson’s linked Zoom instance. Check the lesson before importing a transcript.',409);
 let details;
 try{details=await zoomAPI(env,linked.connection_user_id,'/past_meetings/'+encodedMeetingUUID(instance.uuid));}
 catch(error){if(error.zoomStatus===403)zoomError('Zoom has not granted permission to verify historical meeting details. Check the app’s meeting:read:past_meeting permission, or upload this lesson’s transcript manually.',409);throw error;}
 if(details.uuid!==instance.uuid||String(details.id)!==linked.meeting_id||details.host_id!==connection.zoom_user_id||Math.abs(Date.parse(details.start_time)-planned)>90*60000||!Number.isFinite(Date.parse(details.start_time)))zoomError('Zoom returned a different meeting or host. The transcript was not attached.',409);
 if(current){
  await env.DB.prepare("UPDATE zoom_lessons SET meeting_state='ended' WHERE class_id=? AND lesson_id=? AND meeting_uuid=? AND revision=?").bind(cid,lid,current.meeting_uuid,current.revision).run();
 }else{
  const resolved=await findZoomOccurrence(env,{event:'meeting.ended',payload:{account_id:connection.account_id,object:{id:linked.meeting_id,uuid:instance.uuid,host_id:details.host_id,start_time:details.start_time}}},{classId:cid,lessonId:lid});
  if(resolved?.class_id!==cid||resolved?.lesson_id!==lid)zoomError('The session could not be matched unambiguously to this lesson. Check its timetable and weekday meeting.',409);
  await env.DB.prepare("UPDATE zoom_lessons SET meeting_state='ended' WHERE class_id=? AND lesson_id=? AND meeting_uuid=?").bind(cid,lid,instance.uuid).run();
 }
 return env.DB.prepare('SELECT z.*,COALESCE((SELECT 1-reconnect_required FROM zoom_connections WHERE user_id=z.connection_user_id),0) AS host_connected FROM zoom_lessons z WHERE class_id=? AND lesson_id=?').bind(cid,lid).first();
}
