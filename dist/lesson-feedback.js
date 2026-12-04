import {api,escape,requestId} from './workspace-shared.js';
import {ratingFields,homeworkStatuses,validateAssessment} from './lesson-feedback-model.mjs';
import {renderLessonReport} from './lesson-feedback-view.js?v=20261123-feedback-dialogs';
import {createLessonTranscriptArchive} from './lesson-transcript-archive.js?v=20261204-lesson-layout';
import {recordingAction} from './zoom-meetings.js?v=20261204-lesson-layout';
import {renderSummary} from './summary-format.mjs';

let sharedFeedback;
export function createLessonFeedback() {
  if(sharedFeedback)return sharedFeedback;
  const dialog=document.createElement('dialog');dialog.className='lesson-feedback';dialog.setAttribute('aria-labelledby','lesson-feedback-title');
  dialog.innerHTML=`<button type="button" class="teacher-close" aria-label="Close lesson feedback">×</button>
    <h2 id="lesson-feedback-title">Lesson feedback</h2><p data-feedback-lesson></p>
    <p data-feedback-status role="status" aria-live="polite"></p><p data-feedback-error role="alert" hidden></p>
    <form hidden>
      <section data-feedback-mode="assessment"><p class="planner-hint">Record observations during or after class. No transcript or AI is needed. Leave categories you have not assessed blank.</p><div data-feedback-roster></div><div class="teacher-actions"><button type="button" class="teacher-button secondary" data-feedback-save>Save assessment draft</button><button type="button" class="teacher-button" data-feedback-publish-assessment>Publish student assessments</button></div><p class="planner-hint">Drafts are private. Publish when ready to share each student’s own assessment with their connected student and parent dashboards.</p><div data-published-assessments></div></section>
      <section data-feedback-mode="transcript" hidden>
        <div class="materials-tabs" role="tablist" aria-label="Lesson materials">
          ${['Recording','Transcript','Summary'].map(label=>`<button type="button" role="tab" id="materials-tab-${label.toLowerCase()}" aria-controls="materials-${label.toLowerCase()}" data-materials-tab="${label.toLowerCase()}">${label}</button>`).join('')}
        </div>
        <section role="tabpanel" tabindex="0" id="materials-recording" aria-labelledby="materials-tab-recording" hidden>
          <h3>Lesson recording</h3><div data-materials-recording></div>
        </section>
        <section role="tabpanel" tabindex="0" id="materials-transcript" aria-labelledby="materials-tab-transcript">
          <section class="lesson-transcript-archive" data-transcript-archive></section>
          <section class="materials-upload" data-materials-upload>
            <label for="feedback-transcript">Upload transcript <span>(.txt or .vtt, up to 512 KiB)</span></label>
            <input id="feedback-transcript" type="file" accept=".txt,.vtt,text/plain,text/vtt">
            <button type="button" class="teacher-button secondary" data-save-uploaded-transcript>Save uploaded transcript</button>
          </section>
        </section>
        <section role="tabpanel" tabindex="0" id="materials-summary" aria-labelledby="materials-tab-summary" hidden>
          <div data-published-summary></div>
          <details class="materials-zoom-summary" data-zoom-summary hidden><summary>Zoom recap</summary>
            <div class="materials-summary-text" data-zoom-summary-text></div>
            <details class="feedback-corrections" data-zoom-correction hidden><summary>Correct the Zoom recap</summary>
              <label>Shared Zoom recap<textarea data-zoom-correction-text rows="8" maxlength="14000"></textarea></label>
              <button type="button" class="teacher-button secondary" data-save-zoom-correction>Save corrected recap</button>
            </details>
          </details>
          <section class="materials-generate" data-materials-generate>
            <h3>Generate a class summary</h3><p data-summary-source></p>
            <button type="button" class="text-button" data-choose-transcript>Choose a transcript</button>
            <details class="materials-speakers"><summary>Speaker labels <span>(optional)</span></summary>
              <label for="feedback-teacher-speaker">Your speaker label in the transcript</label><input id="feedback-teacher-speaker" maxlength="80" placeholder="Exact Zoom display name">
              <div data-feedback-speakers></div>
            </details>
            <label class="planner-checkbox" data-next-quiz-option><input type="checkbox" data-next-quiz checked> Also draft a quiz for the next lesson</label><p class="planner-hint" data-next-quiz-hint></p>
            <p class="planner-hint">Generating sends the transcript and speaker labels to OpenAI and publishes the shared summary and any explicit homework update.</p>
            <button type="submit" class="teacher-button">Generate &amp; publish class summary</button>
          </section>
        </section>
      </section>
      <section data-feedback-published hidden><h3 data-feedback-published-heading>Published lesson feedback</h3><div class="materials-summary-text" data-published-summary-text hidden></div><div data-feedback-student-preview><label for="feedback-preview-student">Preview a student’s report</label><select id="feedback-preview-student"></select><div data-feedback-preview></div></div><details class="feedback-corrections"><summary>Correct the published summary or homework</summary><label for="feedback-correct-summary">Shared class summary</label><textarea id="feedback-correct-summary" rows="12" maxlength="14000"></textarea><label for="feedback-correct-homework">Homework</label><textarea id="feedback-correct-homework" rows="4" maxlength="4000"></textarea><button type="button" class="teacher-button secondary" data-feedback-correct>Publish corrections</button></details></section>
    </form>`;
  document.body.append(dialog);const $=selector=>dialog.querySelector(selector),form=$('form');
  const archive=createLessonTranscriptArchive({root:$('[data-transcript-archive]'),fileInput:$('#feedback-transcript'),uploadButton:$('[data-save-uploaded-transcript]')});
  let route='',data=null,trigger=null,busy=false,dirty=false,epoch=0,attemptId='',timer,publishedChange=false,activeClassId='',activeLessonId='',mode='assessment',zoomState=null,changedCallback=null;
  const tabs=[...dialog.querySelectorAll('[data-materials-tab]')];
  const publishedPanel=$('[data-feedback-published]');
  function selectTab(id,focus=false){
    for(const tab of tabs){
      const selected=tab.dataset.materialsTab===id;
      tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
      $('#'+tab.getAttribute('aria-controls')).hidden=!selected;
      if(selected && focus)tab.focus();
    }
  }
  for(const [index,tab] of tabs.entries()){
    tab.onclick=()=>selectTab(tab.dataset.materialsTab);
    tab.onkeydown=event=>{
      const next={ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
      if(next===undefined)return;event.preventDefault();selectTab(tabs[next].dataset.materialsTab,true);
    };
  }
  $('[data-choose-transcript]').onclick=()=>{selectTab('transcript');$('#feedback-transcript').focus();};
  function showZoomMaterials(zoom,recordingMessage='No recording is available for this lesson yet.',preserveEdit=true){
    const correction=$('[data-zoom-correction]'),field=$('[data-zoom-correction-text]');
    const editing=preserveEdit && zoomState && correction.open && field.value!==(zoomState.meeting?.recapSummary?.trim()||'');
    zoomState=zoom;const meeting=zoom?.meeting;
    $('[data-materials-recording]').innerHTML=recordingAction(meeting?.recordingURL);
    if(!$('[data-materials-recording]').firstChild)$('[data-materials-recording]').textContent=recordingMessage;
    const summary=meeting?.recapSummary?.trim(), published=data?.published?.summary?.trim();
    const block=$('[data-zoom-summary]');
    block.hidden=!summary || summary===published;block.open=!block.hidden && !published;
    $('[data-zoom-summary-text]').replaceChildren();
    if(!block.hidden)renderSummary($('[data-zoom-summary-text]'),summary);
    correction.hidden=!meeting?.managed || meeting.recapStatus!=='ready' || !zoom?.userId;
    if(!editing){correction.open=false;field.value=summary||'';}
  }
  function setError(message=''){$('[data-feedback-error]').textContent=message;$('[data-feedback-error]').hidden=!message;}
  function readDraft(){return {teacherSpeaker:$('#feedback-teacher-speaker').value,assessments:[...dialog.querySelectorAll('[data-feedback-student]')].map(row=>({learnerId:row.dataset.feedbackStudent,attendance:row.querySelector('[data-attendance]').value,speaker:dialog.querySelector('[data-speaker-for="'+CSS.escape(row.dataset.feedbackStudent)+'"]').value,homeworkStatus:row.querySelector('[data-homework-status]').value,parentNote:row.querySelector('[data-parent-note]').value,ratings:Object.fromEntries(Object.keys(ratingFields).map(key=>[key,Number(row.querySelector(`input[name="${row.dataset.feedbackStudent}-${key}"]:checked`)?.value) || null]))}))};}
  function status(text){$('[data-feedback-status]').textContent=text;}
  function rosterHTML(){return data.roster.map((student,index)=>{
    const saved=data.draft?.assessments.find(a=>a.learnerId===student.id);
    return `<section class="feedback-student" data-feedback-student="${escape(student.id)}"><div class="feedback-student-heading"><h3>${escape(student.name)}</h3><label>Attendance<select data-attendance><option value="present">Present</option><option value="absent" ${saved?.attendance==='absent'?'selected':''}>Absent</option></select></label><label>Homework completed<select data-homework-status><option value="">Not recorded</option>${Object.entries(homeworkStatuses).map(([value,label])=>`<option value="${value}" ${saved?.homeworkStatus===value?'selected':''}>${label}</option>`).join('')}</select></label></div><div class="feedback-ratings">${Object.entries(ratingFields).map(([key,label])=>`<fieldset class="star-rating" ${saved?.attendance==='absent'?'disabled':''}><legend>${label}</legend><div>${[1,2,3,4,5].map(score=>`<label><input type="radio" name="${escape(student.id)}-${key}" value="${score}" ${saved?.ratings[key]===score?'checked':''} aria-label="${label}: ${score} out of 5"><span aria-hidden="true">★</span><small>${score}</small></label>`).join('')}</div></fieldset>`).join('')}</div><details><summary>Optional parent note</summary><label for="feedback-parent-${index}">Your question or comment for this student’s parent</label><textarea id="feedback-parent-${index}" data-parent-note rows="2" maxlength="1500" placeholder="Optional. Visible only to this student’s parents.">${escape(saved?.parentNote || '')}</textarea></details></section>`;
  }).join('') || '<p>Add students to the class roster before publishing feedback.</p>';}
  function updateAvailability(){
    clearTimeout(timer);if(!data || !dialog.open)return;
    const now=data.serverNow+(performance.now()-data.loadedAt),start=data.startsAt??data.endsAt;
    const wait=data.session?0:start===null?Infinity:start-now,endWait=data.session?(data.session.phase==='ended'?0:Infinity):data.endsAt===null?Infinity:data.endsAt-now;
    const blocked=busy||data.busy||wait>0;
    $('[data-feedback-save]').disabled=blocked;
    $('[data-feedback-publish-assessment]').disabled=blocked||!data.roster.length;
    const source=$('#feedback-transcript').files[0]?.name || data.transcript?.filename;
    $('[data-summary-source]').textContent=source?'Using '+source:'Choose or retrieve a transcript to generate a summary.';
    $('[data-choose-transcript]').hidden=Boolean(source);
    $('button[type=submit]').disabled=busy||data.busy||endWait>0||!data.aiAvailable||!source;
    $('[data-feedback-correct]').disabled=busy||data.busy||endWait>0;
    const waits=[wait,endWait].filter(n=>n>0&&Number.isFinite(n));
    if(waits.length)timer=setTimeout(()=>{updateAvailability();if(!busy)status('Student assessments are available from the start of class. Transcript recaps are available after class.');},Math.min(Math.min(...waits)+20,2147483647));
  }
  function selectMode(value){
    mode=value;
    const title=mode==='transcript'?'Recording, transcript & summary':'Lesson feedback';
    dialog.classList.toggle('lesson-materials',mode==='transcript');
    $(mode==='transcript'?'[data-published-summary]':'[data-published-assessments]').append(publishedPanel);
    selectTab('transcript');
    $('#lesson-feedback-title').textContent=title;
    $('.teacher-close').setAttribute('aria-label','Close '+title.toLowerCase());
    for(const panel of dialog.querySelectorAll('[data-feedback-mode]'))panel.hidden=panel.dataset.feedbackMode!==mode;
  }

  function showPublished(){
    const report=data.published,summary=mode==='transcript'&&Boolean(report?.summary);
    const assessments=mode==='assessment'&&Object.keys(report?.students||{}).length>0;
    $('[data-feedback-published]').hidden=!summary&&!assessments;
    $('[data-feedback-student-preview]').hidden=!assessments;
    publishedPanel.querySelector('.feedback-corrections').hidden=!summary;
    const text=$('[data-published-summary-text]');text.hidden=!summary;text.replaceChildren();
    if(summary){
      renderSummary(text,report.summary);
      $('[data-feedback-published-heading]').textContent='Published class summary';
      $('#feedback-correct-summary').value=report.summary;
      $('#feedback-correct-homework').value=report.homework ?? data.lesson.homework;
    }
    if(assessments){
      $('[data-feedback-published-heading]').textContent='Published lesson feedback';
      const select=$('#feedback-preview-student'),selected=select.value;
      select.innerHTML=data.roster.filter(s=>Object.hasOwn(report.students,s.id)).map(s=>`<option value="${escape(s.id)}">${escape(s.name)}</option>`).join('');
      if([...select.options].some(o=>o.value===selected))select.value=selected;
      preview();
    }
  }
  function preview(){if(data.published)renderLessonReport($('[data-feedback-preview]'),data.published,data.published.homework ?? data.lesson.homework,data.published.students[$('#feedback-preview-student').value],{parent:true,includeSummary:false,includeHomework:false});}
  $('#feedback-preview-student').onchange=preview;
  function close(){if(busy)return;if(dirty && !confirm('Close without saving your changes?'))return;dialog.close();}
  $('.teacher-close').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('close',()=>{epoch++;clearTimeout(timer);archive.clear();data=null;zoomState=null;dirty=false;form.reset();$('[data-feedback-roster]').replaceChildren();$('[data-feedback-preview]').replaceChildren();trigger?.focus();if(publishedChange){publishedChange=false;changedCallback?.();document.dispatchEvent(new CustomEvent('inkwire:feedback-published',{detail:{classId:activeClassId,lessonId:activeLessonId,mode}}));}});
  form.addEventListener('input',event=>{if(event.target.id==='feedback-preview-student')return;if(event.target.id==='feedback-transcript'){attemptId='';updateAvailability();return;}dirty=true;attemptId='';const row=event.target.closest('[data-feedback-student]');if(row && event.target.matches('[data-attendance]'))for(const field of row.querySelectorAll('fieldset'))field.disabled=event.target.value==='absent';});
  async function submit(action){
    if(busy || !data)return;busy=true;setError();const version=epoch;let draft;
    try{
      const body={action,revision:data.revision,courseRevision:data.courseRevision};
      if(mode==='assessment'){
        draft=validateAssessment(readDraft(),data.roster,false);
        body.draft=draft;
      }else{
        body.summaryOnly=true;
      }
      if(action==='publish-assessment')body.requestId=attemptId ||= requestId();
      if(action==='publish'){
        const file=await archive.summaryFile();
        Object.assign(body,{teacherSpeaker:$('#feedback-teacher-speaker').value,speakers:[...dialog.querySelectorAll('[data-speaker-for]')].map(input=>({learnerId:input.dataset.speakerFor,speaker:input.value})),draftNextQuiz:$('[data-next-quiz]').checked && Boolean(data.nextQuizLesson),...file,requestId:attemptId ||= requestId()});
      }
      if(action==='correct')Object.assign(body,{summary:$('#feedback-correct-summary').value,homework:$('#feedback-correct-homework').value});
      if(version!==epoch)return;busy=true;const controls=[...form.querySelectorAll('input,select,textarea,button')],disabled=controls.map(el=>el.disabled);controls.forEach(el=>el.disabled=true);$('.teacher-close').disabled=true;
      status(action==='publish'?'Creating and publishing the class summary… This may take up to 90 seconds.':'Saving…');
      try{
        const result=await api(route,body,{timeoutMs:110000});if(version!==epoch)return;
        Object.assign(data,result);dirty=false;showPublished();if(mode==='transcript')showZoomMaterials(zoomState);status(action==='save'?'Assessment draft saved. Students and parents cannot see this draft.':'Published to the connected student and parent dashboards.'+(result.nextQuiz?' '+result.nextQuiz.message:''));
        if(action!=='save'){publishedChange=true;$('[data-feedback-published]').scrollIntoView({block:'start'});}
      }catch(error){
        if(version!==epoch)return;
        // Recover the server revision after a provider failure or lost response.
        // Never advance past someone else’s edits silently.
        try{
          const current=await api(route),token=action==='publish-assessment'?current.published?.assessmentRequestToken:current.published?.requestToken;
          if(attemptId && token===attemptId){
            Object.assign(data,current,{loadedAt:performance.now()});
            dirty=false;publishedChange=true;showPublished();status('Published to the connected student and parent dashboards.');return;
          }
          if(JSON.stringify(current.draft)===JSON.stringify(draft??data.draft) && JSON.stringify(current.published)===JSON.stringify(data.published)){
            Object.assign(data,current,{loadedAt:performance.now()});
          }
        }catch{}
        setError(error.message);status(data.busy?'A report is still being generated. Close and reopen shortly to check the result.':'Your form is still here. Resolve the problem and try again.');
      }finally{if(version===epoch){busy=false;controls.forEach((el,i)=>el.disabled=disabled[i]);$('.teacher-close').disabled=false;updateAvailability();}}
    }catch(error){setError(error.message);}
    finally{if(version===epoch){busy=false;updateAvailability();}}
  }
  form.onsubmit=event=>{event.preventDefault();if(mode==='transcript')submit('publish');};$('[data-feedback-save]').onclick=()=>submit('save');$('[data-feedback-publish-assessment]').onclick=()=>submit('publish-assessment');$('[data-feedback-correct]').onclick=()=>submit('correct');
  window.addEventListener('beforeunload',event=>{if(dialog.open && (dirty || busy)){event.preventDefault();event.returnValue='';}});
  $('[data-save-zoom-correction]').onclick=async()=>{
    if(busy || !zoomState?.userId)return;
    const version=epoch,button=$('[data-save-zoom-correction]'),path=`/api/zoom/classes/${activeClassId}/lessons/${activeLessonId}`;
    const summary=$('[data-zoom-correction-text]').value.trim();
    if(!summary){setError('Enter the corrected recap first.');return;}
    busy=true;button.disabled=true;setError();
    try{
      const result=await api(path,{action:'correct-recap',expectedUserId:zoomState.userId,revision:zoomState.meeting.revision,summary});
      if(version!==epoch)return;
      dirty=false;publishedChange=true;
      showZoomMaterials({...zoomState,meeting:result.meeting||{...zoomState.meeting,recapSummary:summary}},undefined,false);
      status('Corrected Zoom recap saved.');
    }catch(error){if(version===epoch)setError(error.message);}
    finally{if(version===epoch){busy=false;button.disabled=false;updateAvailability();}}
  };
  return sharedFeedback={async open(classId,lessonId,button,options={}){
    trigger=button;activeClassId=classId;activeLessonId=lessonId;changedCallback=options.onChanged;publishedChange=false;
    const version=++epoch;route=`/api/lesson-feedback/classes/${classId}/lessons/${lessonId}`;
    const zoomPath=options.zoomEnabled===false?'':`/api/zoom/classes/${classId}/lessons/${lessonId}`;
    data=null;zoomState=null;dirty=false;attemptId='';form.hidden=true;publishedPanel.hidden=true;
    selectMode(options.mode||'assessment');setError();status(mode==='transcript'?'Loading lesson materials…':'Loading lesson feedback…');
    $('[data-feedback-lesson]').textContent=options.lessonTitle||'';dialog.showModal();
    let recoveredFile=null, lookupNumber=0;
    let recordingMessage=zoomPath?'Checking Zoom for a recording…':'No Zoom recording is linked to this lesson.';
    async function refreshZoom(){
      const lookup=++lookupNumber;
      try{
        const latest=await api(zoomPath);if(version!==epoch || lookup!==lookupNumber)return;
        recordingMessage='No recording is available for this lesson yet.';
        archive.update({zoom:latest});showZoomMaterials(latest,recordingMessage);
      }catch{
        if(version!==epoch || lookup!==lookupNumber)return;
        recordingMessage='Zoom could not be checked. Reopen the lesson to try again.';
        showZoomMaterials(zoomState,recordingMessage);
      }
    }
    if(mode==='transcript'){
      // The class archive and Zoom are independent. Either can be used while the
      // other request is still pending or temporarily unavailable.
      form.hidden=false;$('[data-materials-upload]').hidden=true;$('[data-materials-generate]').hidden=true;
      const initial={meeting:options.zoom};
      archive.open({zoom:initial,zoomPath,checkedZoom:true,onChanged:update=>{
        if(version!==epoch)return;publishedChange=true;
        if(update.transcript){recoveredFile=update.transcript;if(data)data.transcript=recoveredFile;}
        updateAvailability();
        if(update.summaryStatus==='ready' && zoomPath)void refreshZoom();
      }});
      showZoomMaterials(initial,recordingMessage,false);
      if(zoomPath)void refreshZoom();
    }
    try{
      const result=await api(route);if(version!==epoch)return;
      if(result?.lesson && Array.isArray(result.roster))data={...result,transcript:recoveredFile||result.transcript,loadedAt:performance.now()};
      if(mode==='transcript'){
        const stored=recoveredFile||result?.transcript;
        archive.update({feedbackPath:data?route:null,courseRevision:data?.courseRevision,...(stored?{saved:stored}:{})});
        $('[data-materials-upload]').hidden=!data;$('[data-materials-generate]').hidden=!data;
        showZoomMaterials(zoomState,recordingMessage);
      }
      if(!data){status('Lesson feedback could not be loaded. Reopen the lesson to try again.');return;}
      $('[data-feedback-lesson]').textContent=options.lessonTitle||data.lesson.title;
      $('[data-next-quiz-option]').hidden=!data.nextQuizLesson;$('[data-next-quiz-hint]').hidden=!data.nextQuizLesson;$('[data-next-quiz]').checked=true;
      if(data.nextQuizLesson)$('[data-next-quiz-hint]').textContent='Next lesson: '+data.nextQuizLesson.title+'. Questions use this transcript and the next lesson’s topic. Review the draft on the timeline before assigning it.';
      const speakerDraft=mode==='transcript'?(data.published?.transcriptSpeakers||data.draft):data.draft;
      const speakers=new Map((speakerDraft?.assessments||[]).map(a=>[a.learnerId,a.speaker]));$('[data-feedback-speakers]').innerHTML=data.roster.map((student,index)=>`<label for="feedback-speaker-${index}">${escape(student.name)}<input id="feedback-speaker-${index}" data-speaker-for="${escape(student.id)}" maxlength="80" value="${escape(speakers.get(student.id)||'')}" placeholder="Exact label, or leave blank"></label>`).join('');$('[data-feedback-roster]').innerHTML=rosterHTML();$('#feedback-teacher-speaker').value=speakerDraft?.teacherSpeaker || '';form.hidden=false;showPublished();updateAvailability();
      status(data.busy?'A report is being generated. Reopen shortly to see it.':(data.startsAt??data.endsAt)===null?'Set and save a lesson date and time first.':data.serverNow<(data.startsAt??data.endsAt)?'Student assessment opens at the start of class.':mode==='transcript'?'':(data.published?.students&&Object.keys(data.published.students).length?'Published student feedback is available below.':'Save your observations privately or publish them to students and parents.'));
    }catch(error){if(version!==epoch)return;setError(error.message);status('Reopen the lesson to retry loading feedback.');}
  }};
}
