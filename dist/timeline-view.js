import {escape} from './workspace-shared.js';
import {courseIcon} from './course-overview.js?v=20261123-class-settings';
import {lessonTopic,timelineLessonDateTime} from './lesson-labels.mjs';
import {renderSummary} from './summary-format.mjs';
import {displayTimeZoneLabel} from './display-time-zone.mjs';

export function teacherLessonHTML(lesson,course,{classId,editable=false}={}){
  const standardsURL='/teacher?'+new URLSearchParams({view:'assessment',assessment:'gradebook',class:classId,activitySource:'lesson:'+lesson.id});
  const subject=[...new Set([lessonTopic(lesson.title),lessonTopic(lesson.section)].filter(Boolean))].join(' · ');
  const schedule=timelineLessonDateTime(course,lesson).replace(' - ',' · ').replace(/(\d\d:\d\d)-(?=\d\d:\d\d)/,'$1–');
  const offset=course.timeZone && Number.isFinite(lesson.startsAt)?displayTimeZoneLabel(course.timeZone,lesson.startsAt).split(' · ')[0]:'';
  const summary=lesson.report?.summary?.trim() || lesson.zoom?.recapSummary?.trim();
  return `<article class="timeline-lesson ${lesson.status==='cancelled'?'is-cancelled':''}">
    <span class="timeline-number" aria-hidden="true">${lesson.number}</span>
    <div class="timeline-content timeline-compact">
      <header class="timeline-heading timeline-lesson-heading">
        <div class="timeline-title">
          <h3>${escape(subject || 'Lesson '+lesson.number)}</h3>
          <p class="timeline-when" title="${escape('Time zone: '+(course.timeZone||'Class time zone'))}">${escape(schedule)}${offset?` <span class="timeline-time-zone">(${escape(offset)})</span>`:''}</p>
          <div class="timeline-state"><span class="class-badge" data-lesson-status></span><small data-lesson-readiness></small></div>
        </div>
        ${editable?`<button type="button" class="timeline-tool timeline-edit" data-timeline-edit="${lesson.number-1}" aria-label="Reschedule / cancel" title="Reschedule / cancel">${courseIcon('calendar')}<span>Reschedule / cancel</span></button>`:''}
      </header>
      ${lesson.rescheduledFrom?`<p class="planner-hint">Rescheduled from ${escape(timelineLessonDateTime(course,lesson.rescheduledFrom))}</p>`:''}
      <section class="timeline-goals"><h4>Learning goals${lesson.goalFromTranscript?'<small class="timeline-goal-source">From transcript</small>':''}</h4><p>${escape(lesson.goal||'Add learning goals in the course overview.')}</p>${editable?`<button type="button" class="timeline-goal-edit" data-timeline-goal="${escape(lesson.id)}" aria-label="Edit learning goals" title="Edit learning goals">${courseIcon('pencil')}</button>`:''}</section>
      ${summary?`<section class="timeline-class-summary" aria-label="Class summary"><h4>Class summary</h4><div data-summary-lead></div></section>`:''}
      <div class="timeline-tools" role="group" aria-label="Lesson tools">
        <div data-timeline-meeting></div>
        <div class="timeline-assessment-tools">
          <button type="button" class="timeline-tool" data-timeline-feedback="${escape(lesson.id)}" disabled>${courseIcon('pencil')}Lesson feedback</button>
          <a class="timeline-tool" href="${escape(standardsURL)}">${courseIcon('checklist')}Assess standards</a>
        </div>
        <button type="button" class="timeline-tool timeline-materials" data-timeline-recap="${escape(lesson.id)}" disabled>${courseIcon('folder')}Recording, transcript &amp; summary</button>
        <div class="timeline-actions-main"></div>
      </div>
      <div class="timeline-activity-grid">
        <section class="timeline-quiz" data-lesson-quiz-summary="${escape(lesson.id)}"></section>
        <section class="timeline-reading"><h4>Reading &amp; homework</h4>
          ${lesson.reading?`<p><span class="timeline-item-label">Reading</span>${escape(lesson.reading)}</p>`:''}
          ${lesson.homework?`<p>${lesson.reading?'<span class="timeline-item-label">Homework</span>':''}${escape(lesson.homework)}</p>`:''}
          <div class="timeline-linked-assignments" data-timeline-assignments></div>
        </section>
      </div>
      <div data-timeline-evidence></div>
      <div class="timeline-review-details" data-timeline-lesson="${escape(lesson.id)}"></div>
    </div>
  </article>`;
}

export function renderTimelineSummary(section, text) {
  const lead=section.querySelector('[data-summary-lead]');
  renderSummary(lead,text);
  const first=lead.querySelector('p');
  if (!first || lead.textContent.length <= 360) return;
  const more=document.createElement('details');
  more.className='timeline-summary-more';
  more.innerHTML='<summary><span>Read full summary</span><span>Show less</span></summary><div></div>';
  const rest=more.lastElementChild;
  let preview=first;
  if(first.textContent.length>360){
    preview=document.createElement('p');
    preview.className='timeline-summary-excerpt';
    const opening=Array.from(first.textContent).slice(0,320).join('');
    preview.textContent=opening.replace(/\s+\S*$/u,'').trimEnd()+'…';
    first.before(preview);
  }
  while(preview.nextElementSibling)rest.append(preview.nextElementSibling);
  if(!rest.childElementCount)return;
  section.append(more);
}

export function boardEvidenceHTML(classId,lesson,boards){
  const linked=boards.filter(board=>board.lessonId===lesson.id).map(board=>({...board}));
  for(const saved of lesson.session?.snapshots||[])if(!linked.some(board=>board.id===saved.boardId))linked.push({id:saved.boardId,title:saved.title,snapshots:[]});
  if(!linked.length)return '';
  return `<details class="timeline-details timeline-evidence"><summary>Evidence of learning <span class="timeline-count">${linked.length}</span></summary><div class="timeline-evidence-grid">${linked.map(board=>{
    const final=(lesson.session?.snapshots||[]).find(saved=>saved.boardId===board.id);
    const snapshot=final?{id:final.snapshotId,count:final.count,title:final.title}:(board.snapshots||[]).at(-1);
    const query=new URLSearchParams({classId,notebookId:classId+'.boards',sectionId:'boards',pageId:board.id,...(snapshot?{snapshotId:snapshot.id}:{})});
    const image='/api/class-boards/classes/'+encodeURIComponent(classId)+'/'+encodeURIComponent(board.id)+'/thumbnail/'+encodeURIComponent(snapshot?.id||'');
    const title=escape(snapshot?.title||board.title),url=escape('/notebooks?'+query);
    return `<article class="timeline-evidence-card">${snapshot?`<button type="button" class="timeline-evidence-preview" data-evidence-zoom data-evidence-title="${title}" data-evidence-image="${escape(image)}" data-evidence-notebook="${url}" aria-label="Enlarge ${title}"><img loading="lazy" src="${escape(image)}" alt="Saved ${title} activity"><span aria-hidden="true">⤢</span></button>`:'<div class="timeline-evidence-placeholder" aria-hidden="true">▦</div>'}<div class="timeline-evidence-caption"><strong>${title}</strong><small>${snapshot?'Saved activity'+(snapshot.count===undefined?'':' · '+snapshot.count+' '+(snapshot.count===1?'contribution':'contributions')):escape(board.state||'Live Board')}</small><a class="text-button" href="${url}">${snapshot?'Open saved board':'Open board'} ↗</a></div></article>`;
  }).join('')}</div></details>`;
}

export function openEvidencePreview(button){
  const modal=document.createElement('dialog');modal.className='timeline-evidence-dialog';modal.setAttribute('aria-label',button.dataset.evidenceTitle);
  const heading=document.createElement('h2');heading.textContent=button.dataset.evidenceTitle;
  const close=document.createElement('button');close.type='button';close.className='teacher-button secondary';close.textContent='Back to timeline';
  const header=document.createElement('header');header.append(heading,close);
  const imageButton=document.createElement('button');imageButton.type='button';imageButton.className='timeline-evidence-full';imageButton.setAttribute('aria-label','Close enlarged preview');
  const image=document.createElement('img');image.src=button.dataset.evidenceImage;image.alt=button.dataset.evidenceTitle;imageButton.append(image);
  const link=document.createElement('a');link.href=button.dataset.evidenceNotebook;link.textContent='Open saved board ↗';link.className='text-button';
  const hint=document.createElement('p');hint.className='planner-hint';hint.textContent='Click the image or press Escape to return to the same place.';
  modal.append(header,imageButton,hint,link);document.body.append(modal);
  close.onclick=imageButton.onclick=()=>modal.close();
  modal.addEventListener('click',event=>{if(event.target===modal)modal.close();});
  modal.addEventListener('close',()=>{modal.remove();button.focus({preventScroll:true});});
  modal.showModal();close.focus({preventScroll:true});
}
