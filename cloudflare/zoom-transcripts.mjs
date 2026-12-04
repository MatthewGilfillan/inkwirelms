import {zoomAPI,zoomAccessToken,boundedText} from './zoom-connection.mjs';
import {fetchMyNotesTranscript,sameZoomOccurrence} from './zoom-my-notes.mjs';
import {zoomURL} from '../dist/zoom-model.mjs';
import {formatSummaryText} from '../dist/summary-format.mjs';

export async function fetchZoomSummary(env,meeting){
 const value=await zoomAPI(env,meeting.connection_user_id,'/meetings/'+encodedMeetingUUID(meeting.meeting_uuid)+'/meeting_summary');
 if(!sameZoomOccurrence(value.meeting_uuid,meeting.meeting_uuid)||value.meeting_host_id!==meeting.zoom_user_id||String(value.meeting_id)!==meeting.meeting_id)throw Error('Summary instance mismatch.');
 const legacy=value.edited_summary||value;
 const text=typeof value.summary_content==='string'?value.summary_content:[legacy.summary_overview,
  typeof legacy.summary_details==='string'?legacy.summary_details:(legacy.summary_details||[]).map(x=>[x.label,x.summary].filter(Boolean).join('\n')).join('\n\n'),
  Array.isArray(legacy.next_steps)&&legacy.next_steps.length?'Next steps\n'+legacy.next_steps.join('\n'):''].filter(Boolean).join('\n\n');
 if(typeof text!=='string'||!text.trim()||text.length>14000)throw Error('Zoom summary is empty or too long.');
 return formatSummaryText(text);
}

export {boundedText};
export function encodedMeetingUUID(uuid,retained=false){const encoded=encodeURIComponent(uuid);return (retained?uuid.includes('/'):uuid.startsWith('/')||uuid.includes('//'))?encodeURIComponent(encoded):encoded;}
async function downloadTranscript(url,token){
 const target=new URL(url);
 if(target.protocol!=='https:'||target.username||target.password||target.port||!/(^|\.)zoom\.(us|com)$/.test(target.hostname))throw Error('Invalid transcript download host.');
 const response=await fetch(target.href,{redirect:'manual',signal:AbortSignal.timeout(20000),headers:{Authorization:'Bearer '+token}});
 if(!response.ok){
  await response.body?.cancel();
  const error=Error('Transcript download unavailable.');
  if(response.status>=400)error.zoomStatus=response.status;
  throw error;
 }
 const text=await boundedText(response,524288);if(new TextEncoder().encode(text).length<30)throw Error('Transcript is incomplete.');return text;
}
async function downloadTranscriptFiles(env, userId, files) {
 if(files.length>20)throw Error('Too many transcript segments.');
 const token=await zoomAccessToken(env,userId),parts=[];let size=0;
 for(const file of files){const text=await downloadTranscript(file.download_url,token);size+=new TextEncoder().encode(text).length+2;if(size>524288)throw Error('Transcript exceeds 512 KiB.');parts.push(text);}
 return parts.join('\n\n');
}
const unavailable = error => [400,403,404].includes(error?.zoomStatus) || error?.transcriptPending;
export async function fetchZoomTranscript(env,meeting){
 let recordings;
 try{recordings=await zoomAPI(env,meeting.connection_user_id,'/meetings/'+encodedMeetingUUID(meeting.meeting_uuid)+'/recordings');}
 catch(error){if(!unavailable(error))throw error;}
 let recordingURL='';
 if(recordings){
  if(!sameZoomOccurrence(recordings.uuid,meeting.meeting_uuid)||(recordings.host_id&&recordings.host_id!==meeting.zoom_user_id))throw Error('Recording instance mismatch.');
  const files=(recordings.recording_files||[]).filter(f=>f.recording_type==='audio_transcript'&&f.status==='completed'&&f.download_url);
  try{recordingURL=zoomURL(recordings.share_url||'',{recording:true});}catch{}
  if(files.length){
   try{return {text:await downloadTranscriptFiles(env,meeting.connection_user_id,files),source:'recording',recordingURL};}
   catch(error){if(!unavailable(error))throw error;}
  }
 }
 try{
  // Retained transcripts can exist without a cloud recording. Numeric IDs return
  // the latest occurrence; using UUID is essential for historical class safety.
  const transcript=await zoomAPI(env,meeting.connection_user_id,'/meetings/'+encodedMeetingUUID(meeting.meeting_uuid,true)+'/transcript');
  if(!sameZoomOccurrence(transcript.meeting_id,meeting.meeting_uuid)||transcript.host_id!==meeting.zoom_user_id||transcript.account_id!==meeting.account_id)throw Error('Transcript instance mismatch.');
  if(transcript.can_download!==true||!transcript.download_url)throw Object.assign(Error('Transcript is not available to download.'),{transcriptPending:true});
  return {text:await downloadTranscriptFiles(env,meeting.connection_user_id,[transcript]),source:'meeting',recordingURL};
 }catch(error){
  if(!unavailable(error))throw error;
  const text=await fetchMyNotesTranscript(env,meeting);
  if(!text)throw error;
  return {text,source:'my_notes',recordingURL};
 }
}
