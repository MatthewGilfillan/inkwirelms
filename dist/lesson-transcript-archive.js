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

export function createLessonTranscriptArchive({root, fileInput, uploadButton}) {
  const canSave=Boolean(fileInput&&uploadButton);
  const previewId='lesson-transcript-text-'+(++previewCount);
  root.innerHTML = `
    <h3>Class transcript</h3>
    <p data-transcript-file></p>
    <div class="teacher-actions">
      <button type="button" class="teacher-button secondary" data-transcript-zoom hidden><svg class="zoom-video-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="6" width="12" height="12" rx="3"/><path d="m16 10 5-3v10l-5-3z"/></svg> Get lesson transcript</button>
      <button type="button" class="teacher-button secondary" data-transcript-view hidden aria-expanded="false" aria-controls="${previewId}">View transcript</button>
      <a class="teacher-button secondary" data-transcript-download hidden download>Download transcript</a>
    </div>
    <p data-transcript-message role="status"></p>
    <pre id="${previewId}" hidden></pre>`;
  const fileName = root.querySelector('[data-transcript-file]');
  const zoomButton = root.querySelector('[data-transcript-zoom]');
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
    zoomButton.hidden = !state?.zoomPath || !state?.zoom?.meeting?.meetingId || Boolean(saved);
    viewButton.hidden = !saved && !canReadZoom;
    viewButton.textContent = preview.hidden ? (saved ? 'View transcript' : 'View Zoom transcript') : 'Hide transcript';
    viewButton.setAttribute('aria-expanded', String(!preview.hidden));
    download.hidden = !saved;
    if (saved) download.href = saved.downloadURL;
    else download.removeAttribute('href');
    zoomButton.disabled = viewButton.disabled = busy;
    if(canSave){
      uploadButton.hidden = Boolean(saved);
      uploadButton.disabled = busy || !state || !fileInput.files.length;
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
    if (!state || state.saved || state.checkedZoom) return;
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
    state.saved = result.transcript;
    preview.hidden = true;
    preview.textContent = '';
    status.textContent = 'Transcript saved in Class files → Class transcripts.'+(result.summaryStatus==='ready'?' Zoom’s saved class summary was also recovered.':result.summaryMessage?' '+result.summaryMessage:'');
  }

  zoomButton.onclick = () => run(async (context, live) => {
    status.textContent = 'Fetching the linked transcript from Zoom…';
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
      const response = await fetch(context.saved.downloadURL, {credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw Error('Could not open the saved transcript. Check Class files and try again.');
      text = await response.text();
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
  return {clear, checkZoom, open(context) { clear(); state = context; render(); }};
}
