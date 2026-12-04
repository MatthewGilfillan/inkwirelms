import {zoomAPI} from './zoom-connection.mjs';

const timestamp = /^\d{2}:[0-5]\d:[0-5]\d\.\d{3}$/;
const encoder = new TextEncoder();

// Zoom recording and meeting assets can express the same 16 bytes as base64
// or as a hyphenated UUID. Convert only complete, reversible representations.
function alternateUUID(uuid) {
 if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid)) {
  const bytes = uuid.replaceAll('-', '').match(/../g).map(pair => parseInt(pair,16));
  return btoa(String.fromCharCode(...bytes));
 }
 if (!/^[A-Za-z0-9+/]{22}==$/.test(uuid)) return '';
 const binary = atob(uuid);
 if (btoa(binary) !== uuid) return '';
 const hex = Array.from(binary, byte => byte.charCodeAt(0).toString(16).padStart(2, '0')).join('');
 return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

export function sameZoomOccurrence(actual, expected) {
 if (typeof actual !== 'string' || typeof expected !== 'string' || !actual || !expected) return false;
 if (actual === expected) return true;
 const alternate = alternateUUID(actual);
 if (!alternate) return false;
 const other = alternateUUID(expected);
 return alternate === expected || other === actual || alternate === other;
}

// Query the hosting teacher's notes with the exact occurrence UUID. A numeric
// recurring-meeting ID or a search by title could identify another lesson.
export async function fetchMyNotesTranscript(env, meeting) {
 const uuid = meeting.meeting_uuid;
 if (typeof uuid !== 'string' || !uuid.trim() || /^\d+$/.test(uuid) || uuid === String(meeting.meeting_id)) return null;
 let note;
 try {
  let notes = [];
  for (const occurrence of [uuid, alternateUUID(uuid)].filter(Boolean)) {
   const query = new URLSearchParams({meeting_id:occurrence});
   try {
    const list = await zoomAPI(env, meeting.connection_user_id, '/my_notes/notes?' + query, {maxResponseBytes:131072});
    notes = list?.notes || [];
    if (!Array.isArray(notes)) throw Error('Invalid Zoom notes list.');
    if (notes.length) break;
   } catch (error) {
    if (![400,404].includes(error.zoomStatus)) throw error;
   }
  }
  if (!notes.length) return null;
  if (notes.length !== 1) {
   throw Object.assign(Error('Zoom found multiple My Notes entries for this session. Open the correct note in Zoom and upload its transcript.'), {transcriptPending:true, myNotesMessage:true});
  }
  const id = notes[0]?.note_id;
  if (typeof id !== 'string' || !id.length || id.length > 256 || id === '.' || id === '..' || /[\x00-\x1f\x7f]/.test(id)) throw Error('Invalid Zoom note identity.');
  note = await zoomAPI(env, meeting.connection_user_id, '/my_notes/notes/' + encodeURIComponent(id) + '/content?include=transcript', {maxResponseBytes:4*1024*1024});
  if (note?.note_id !== id) throw Error('Zoom note identity mismatch.');
 } catch (error) {
  if ([400,404].includes(error.zoomStatus)) return null;
  if (error.zoomStatus === 403) {
   throw Object.assign(Error('Zoom denied access to My Notes. Check the hosting teacher’s My Notes permissions for Ink Wire.'), {zoomStatus:403, myNotesMessage:true});
  }
  throw error;
 }
 const transcript = note.transcript;
 if (!Array.isArray(transcript?.items) || !transcript.items.length) return null;
 const speakers = new Map((transcript.speakers || []).map(speaker => [speaker.speaker_id, speaker.display_name]));
 const passages = [];
 let size = 0;
 for (const item of transcript.items) {
  if (!timestamp.test(item?.start_time) || !timestamp.test(item.end_time) || item.end_time < item.start_time || typeof item.text !== 'string') throw Error('Incomplete Zoom note transcript.');
  if (!item.text.trim()) continue;
  const name = speakers.get(item.speaker_id);
  const passage = item.start_time + ' --> ' + item.end_time + '\n' + (name ? name + ': ' : '') + item.text;
  size += encoder.encode(passage).byteLength + (passages.length ? 2 : 0);
  if (size > 524288) throw Error('Transcript exceeds 512 KiB.');
  passages.push(passage);
 }
 // Private notes and generated prose are separate fields. Only speech is filed.
 return passages.length ? passages.join('\n\n') : null;
}
