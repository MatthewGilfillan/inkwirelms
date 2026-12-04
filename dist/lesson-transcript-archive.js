import {api} from './workspace-shared.js';

let previewCount=0;

export async function encodeTranscriptFile(file) {
  if (!file || file.size < 30 || file.size > 524288) throw Error('Choose a transcript between 30 bytes and 512 KiB.');
  const encoded = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('Could not read this file.'));
    reader.readAsDataURL(file);
  });
  return {filename:file.name, fileData:'data:text/plain;base64,' + encoded};
}

async function readSavedTranscript(saved) {
  const response=await fetch(saved.downloadURL,{credentials:'same-origin',mode:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Could not open the saved transcript. Check Class files and try again.');
  return response.blob();
}

export function createLessonTranscriptArchive({root, fileInput, uploadButton}) {
  const canSave=Boolean(fileInput&&uploadButton);
  const previewId='lesson-transcript-text-'+(++previewCount);
  root.innerHTML = `
    <h3>Class transcript</h3>
    <p data-transcript-file></p>
    <div class="teacher-actions">
      <button type="button" class="teacher-button secondary" data-transcript-zoom hidden><svg class="zoom-video-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#0b5cff"/><rect x="4.5" y="8" width="10" height="8" rx="1.5" fill="white"/><path d="m15.5 10 4-2.5v9l-4-2.5z" fill="white"/></svg><span data-zoom-check-label>Get lesson transcript</span></button>
      <button type="button" class="teacher-button secondary" data-transcript-view hidden aria-expanded="false" aria-controls="${previewId}">View transcript</button>
      <a class="teacher-button secondary" data-transcript-download hidden download>Download transcript</a>
    </div>
    <p data-zoom-followup-hint hidden></p><p data-transcript-message role="status"></p>
    <pre id="${previewId}" hidden></pre>`;
  const fileName = root.querySelector('[data-transcript-file]');
  const zoomButton = root.querySelector('[data-transcript-zoom]');
  const zoomLabel = root.querySelector('[data-zoom-check-label]');
  const followUpHint = root.querySelector('[data-zoom-followup-hint]');
  const viewButton = root.querySelector('[data-transcript-view]');
  const download = root.querySelector('[data-transcript-download]');
  const preview = root.querySelector('#'+previewId);
  const status = root.querySelector('[data-transcript-message]');
  let state = null;
  let generation = 0;
  let busy = false;

  function render() {
    const saved = state?.saved;
    const canReadZoom = Boolean(state?.zoom?.meeting?.canReadTranscript);
    fileName.textContent = saved ? saved.filename + ' · Class files → Class transcripts'
      : canSave ? 'Save a teacher-only copy in Class files → Class transcripts.'
      : canReadZoom ? 'Zoom transcript' : 'No transcript is available for this lesson yet.';
    // Fetching a Zoom transcript does not depend on the manual-upload controls.
    // Keep recovery available even when the completion webhook was missed.
    const meeting = state?.zoom?.meeting;
    const missingRecap = meeting?.recapStatus !== 'ready';
    zoomButton.hidden = !state?.zoomPath || !meeting?.meetingId || Boolean(saved && !missingRecap);
    zoomLabel.textContent = saved || state?.attempted ? 'Check Zoom again' : 'Get lesson transcript';
    followUpHint.hidden = zoomButton.hidden;
    if (!followUpHint.hidden) {
      const followUp = state.zoom.followUp;
      const automatic = !meeting.autoRecap ? '' : meeting.zoomDisconnected ? 'Reconnect the Zoom host to resume automatic checks. '
        : followUp?.status === 'failed' ? 'Automatic checks need teacher attention. '
        : followUp?.nextAt > Date.now() ? 'Next automatic check from '+new Date(followUp.nextAt).toLocaleString()+'. '
        : 'Automatic follow-up is enabled. ';
      followUpHint.textContent = automatic + 'A recovered transcript goes in Class files → Class transcripts. A recovered recap appears on the class timeline.';
    }
    viewButton.hidden = !saved && !canReadZoom;
    viewButton.textContent = preview.hidden ? (saved ? 'View transcript' : 'View Zoom transcript') : 'Hide transcript';
    viewButton.setAttribute('aria-expanded', String(!preview.hidden));
    download.hidden = !saved;
    if (saved) download.href = saved.downloadURL;
    else download.removeAttribute('href');
    zoomButton.disabled = viewButton.disabled = busy;
    if(canSave){
      uploadButton.hidden = Boolean(saved);
      uploadButton.disabled = busy || !state?.feedbackPath || !fileInput.files.length;
    }
  }

  function clear() {
    generation++;
    state = null;
    busy = false;
    status.textContent = preview.textContent = '';
    preview.hidden = true;
    render();
  }

  async function checkZoom() {
    if (!state || state.checkedZoom) return;
    const version = generation;
    state.checkedZoom = true;
    try {
      const zoom = await api(state.zoomPath);
      if (version === generation) state.zoom = zoom;
    } catch {
      // The archive is also available in classes without a connected Zoom meeting.
    }
    if (version === generation) render();
  }

  async function run(work) {
    if (!state || busy) return;
    const version = generation;
    const live = () => version === generation;
    busy = true;
    status.textContent = '';
    render();
    try { await work(state, live); }
    catch (error) { if (live()) status.textContent = error.message; }
    finally { if (live()) { busy = false; render(); } }
  }

  function saved(result) {
    if (result.transcript) state.saved = result.transcript;
    if (result.summaryStatus === 'ready' && state.zoom?.meeting) state.zoom.meeting.recapStatus = 'ready';
    if (state.zoom && 'followUp' in result) state.zoom.followUp = result.followUp;
    preview.hidden = true;
    preview.textContent = '';
    status.textContent = [result.transcript ? 'Transcript saved in Class files → Class transcripts.' : result.transcriptMessage,
      result.summaryStatus === 'ready' ? 'The class recap is available on the timeline.' : result.summaryMessage].filter(Boolean).join(' ');
    if (result.transcript || result.summaryStatus === 'ready') state.onChanged?.(result);
  }

  zoomButton.onclick = () => run(async (context, live) => {
    context.attempted = true;
    status.textContent = 'Checking Zoom for missing lesson materials…';
    const current=await api(context.zoomPath);
    if(!live())return;
    context.zoom=current;
    const result = await api(context.zoomPath, {action:'save-transcript',importSummary:true,
      expectedUserId:current.userId, revision:current.meeting?.inherited?0:current.meeting?.revision||0}, {timeoutMs:90000});
    if (live()) saved(result);
  });

  if(canSave)uploadButton.onclick = () => run(async (context, live) => {
    const file = await encodeTranscriptFile(fileInput.files[0]);
    if (!live()) return;
    status.textContent = 'Saving transcript…';
    const result = await api(context.feedbackPath, {action:'save-transcript', courseRevision:context.courseRevision, ...file});
    if (live()) saved(result);
  });

  viewButton.onclick = () => run(async (context, live) => {
    if (!preview.hidden) {
      preview.hidden = true;
      preview.textContent = '';
      return;
    }
    let text;
    if(context.saved){
      status.textContent = 'Loading saved transcript…';
      text = await (await readSavedTranscript(context.saved)).text();
    }else{
      status.textContent = 'Loading transcript from Zoom…';
      const result = await api(context.zoomPath, {action:'read-transcript',
        expectedUserId:context.zoom.userId, revision:context.zoom.meeting.revision}, {timeoutMs:90000});
      text = result.text;
    }
    if (!live()) return;
    preview.textContent = text;
    preview.hidden = false;
    status.textContent = '';
  });
  fileInput?.addEventListener('change', render);
  clear();
  async function summaryFile() {
    const selected=fileInput?.files[0], saved=state?.saved;
    if(selected)return encodeTranscriptFile(selected);
    if(!saved)throw Error('Choose a transcript in the Transcript tab first.');
    const blob=await readSavedTranscript(saved);
    return encodeTranscriptFile(new File([blob],saved.filename,{type:'text/plain'}));
  }
  return {clear,checkZoom,summaryFile,
    open(context) {clear();state=context;render();},
    update(patch) {if(state){Object.assign(state,patch);render();}}
  };
}
