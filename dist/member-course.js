import {LIVE_TEACHING} from './product.mjs';
import {applyClassPalette} from './class-palettes.mjs';
import {timelineState,focusedTimeline} from './timeline-model.mjs?v=20261123-zoom-join';
import {lessonSessionControls} from './lesson-session.js';
import {teacherLessonHTML,renderTimelineSummary,boardEvidenceHTML,openEvidencePreview} from './timeline-view.js?v=20261204-lesson-layout';
import {mountZoomMeeting,openWeeklyZoom} from './zoom-meetings.js?v=20261204-lesson-layout';
import {renderPublishedGrades} from './gradebook.js?v=20261110-gradebook';
import {createAssignments} from './assignments-workspace.js?v=20261124-assignment-index';
import {createLessonQuiz} from './lesson-quiz.js?v=20261123-question-types';
import {quizScoreHTML,teacherStudentHTML} from './quiz-results.js?v=20261123-edit-ratings';
import {editLessonRatings} from './lesson-rating-editor.js?v=20261123-edit-ratings';
import {api,escape} from './workspace-shared.js';
import {renderLessonReport} from './lesson-feedback-view.js?v=20261103-skin';
import {createLessonFeedback} from './lesson-feedback.js?v=20261204-lesson-layout';
import {learningWorkspace} from './learning-workspace.js?v=20261108-segments';

export function createMemberCourse({teacher=false,parent=false,root=null,onEditLesson,onOpenAssignment}={}) {
  const titleId=root?(teacher?'teacher-timeline-title':'student-course-title'):'member-course-title';
  const dialog=document.createElement(root ? 'section' : 'dialog');dialog.className='member-course'+(!teacher?' learning-workspace':'');dialog.setAttribute('aria-labelledby',titleId);
  const embeddedTeacher=Boolean(teacher&&root);
  const refreshIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M19 12a7 7 0 1 0-1.5 4.3M20 12l-2-5"/></svg>';
  dialog.classList.toggle('teacher-timeline-embedded',embeddedTeacher);
  dialog.innerHTML=`<button type="button" class="teacher-close" aria-label="Close course timeline">×</button><p class="teacher-eyebrow" data-timeline-kind ${embeddedTeacher?'hidden':''}></p><h2 id="${titleId}" ${embeddedTeacher?'hidden':''}>Course timeline</h2><p data-timeline-person ${embeddedTeacher?'hidden':''}></p><p data-timeline-status role="status"></p><div class="timeline-header-controls"><button type="button" class="text-button ${embeddedTeacher?'timeline-icon-control':''}" data-timeline-refresh aria-label="Refresh timeline" title="Refresh timeline">${embeddedTeacher?refreshIcon:'Refresh timeline'}</button><details class="timeline-header-settings" hidden><summary class="timeline-icon-control" aria-label="Timeline settings" title="Timeline settings"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></summary><div><button type="button" data-timeline-weekly-zoom>Weekly Zoom settings</button></div></details></div><div data-timeline-body></div>`;
  (root || document.body).append(dialog); if(root) dialog.querySelector('.teacher-close').hidden=true;const $=s=>dialog.querySelector(s),feedback=teacher?createLessonFeedback():null,quizPlayer=createLessonQuiz();
  let route='',classId='',learner='',trigger,epoch=0,data,timer,loadedAt=0,selectedLesson=null,refreshZoomActions=[];
  const assignmentWorkspace=!teacher?createAssignments({root:document.createElement('div'),parent}):null;
  const isOpen=()=>root ? Boolean(classId) && !root.hidden : dialog.open;
  function applyTimelineFocus(){
    if(!data?.teacher||!data.course)return;
    const now=data.serverNow+performance.now()-loadedAt,focus=focusedTimeline(data.course.lessons,now);
    dialog.querySelectorAll('.timeline-lesson').forEach((article,index)=>{
      const lesson=data.course.lessons[index],state=timelineState(lesson,now);
      article.dataset.lessonId=lesson.id;article.dataset.timelineTone=state.tone;
      let label=state.label;
      if(data.course.lessons.length>1){
        if(index===focus.previousIndex && state.tone==='past')label=lesson.session?.phase==='ended'?'Last taught lesson':'Most recent lesson';
        if(index===focus.nextIndex && state.tone==='upcoming')label='Next lesson';
      }
      article.querySelector('[data-lesson-status]').textContent=label;
      article.querySelector('[data-lesson-readiness]').textContent=state.detail;
    });
  }
  function scrollingParent(element){
    for(let parent=element.parentElement;parent;parent=parent.parentElement){
      if(/auto|scroll/.test(getComputedStyle(parent).overflowY)&&parent.scrollHeight>parent.clientHeight)return parent;
    }
    return document.scrollingElement;
  }
  function topInset(scroller){
    if(scroller!==document.scrollingElement)return scroller.getBoundingClientRect().top+12;
    const header=document.querySelector('.workspace-header');
    return (header&&/sticky|fixed/.test(getComputedStyle(header).position)?Math.max(0,header.getBoundingClientRect().bottom):0)+16;
  }
  function rememberPosition(){
    if(!data?.teacher||!dialog.getClientRects().length)return null;
    const articles=[...dialog.querySelectorAll('.timeline-lesson')];
    const article=articles.find(el=>el.getBoundingClientRect().bottom>topInset(scrollingParent(el)));
    return article?{id:article.dataset.lessonId,top:article.getBoundingClientRect().top}:null;
  }
  async function positionTimeline(version,initial,previous){
    if(!data?.teacher)return;
    await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(resolve));
    if(version!==epoch||!isOpen()||!dialog.getClientRects().length)return;
    const articles=[...dialog.querySelectorAll('.timeline-lesson')];
    const focus=focusedTimeline(data.course.lessons,data.serverNow+performance.now()-loadedAt);
    const target=initial?articles[focus.previousIndex??focus.indices[0]]:articles.find(el=>el.dataset.lessonId===previous?.id);
    if(!target)return;
    const scroller=scrollingParent(target),top=initial?topInset(scroller):previous.top;
    scroller.scrollBy({top:target.getBoundingClientRect().top-top,behavior:'instant'});
  }
  function clear(){if(!root && dialog.open)dialog.close();epoch++;clearTimeout(timer);data=null;classId='';$('[data-timeline-body]').replaceChildren();selectedLesson=null;refreshZoomActions=[];}
  $('.teacher-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{epoch++;clearTimeout(timer);$('[data-timeline-body]').replaceChildren();trigger?.focus();});
  function updateButtons(){
    clearTimeout(timer);if(!data?.course || !isOpen() || !data.teacher)return;
    const now=data.serverNow+performance.now()-loadedAt;
    applyTimelineFocus();
    for(const refresh of refreshZoomActions)refresh(now);
    let next=Infinity;
    for(const lesson of data.course.lessons){
      const button=$(`[data-timeline-feedback="${CSS.escape(lesson.id)}"]`);
      const recap=$(`[data-timeline-recap="${CSS.escape(lesson.id)}"]`);
      const start=lesson.startsAt??lesson.endsAt;
      button.disabled=!lesson.session && (start==null || start>now);
      button.title=lesson.status==='cancelled'?'Cancelled lessons do not accept feedback.'
        :start==null?'Set a date and time in Edit course overview.'
        :button.disabled?'Available from the start of class.':'Open lesson feedback';
      const hasMaterials=lesson.report?.summary || lesson.zoom?.recordingURL || lesson.zoom?.recapSummary || lesson.zoom?.state==='ended';
      recap.disabled=!hasMaterials && (lesson.session?lesson.session.phase!=='ended':lesson.endsAt==null || lesson.endsAt>now);
      recap.title=recap.disabled?'Recording, transcript and summary tools open after class.':'Open lesson materials';
      for(const boundary of [start,lesson.endsAt])if(Number.isFinite(boundary)&&boundary>now)next=Math.min(next,boundary-now);
    }
    if(Number.isFinite(next))timer=setTimeout(updateButtons,Math.min(next+10,2147483647));
  }
  async function load(options={}){
    const previous=rememberPosition(),initial=options?.scrollToRecent===true;
    const version=++epoch;status('Loading course timeline…');
    try{
      const response=await api(route);if(version!==epoch)return;data=response;if(parent || data.demo)data.canTakeQuiz=false;loadedAt=performance.now();dialog.classList.toggle('learning-workspace',!data.teacher);
      const compact=embeddedTeacher&&data.teacher;
      dialog.classList.toggle('teacher-timeline-embedded',compact);
      for(const element of [$('[data-timeline-kind]'),$('#'+titleId),$('[data-timeline-person]')])element.hidden=compact;
      const refresh=$('[data-timeline-refresh]');refresh.classList.toggle('timeline-icon-control',compact);refresh.innerHTML=compact?refreshIcon:'Refresh timeline';
      const settings=$('.timeline-header-settings');settings.hidden=!data.teacher||!data.zoomEnabled;settings.open=false;
      $('[data-timeline-kind]').textContent=!teacher?'YOUR LEARNING SPACE':data.demo?'DEMO PARENT DASHBOARD · TEACHER ONLY':data.teacher?'TEACHER COURSE TIMELINE':parent?'PARENT COURSE TIMELINE':'STUDENT COURSE TIMELINE';
      $('#'+titleId).textContent=data.course?.title || data.className;
      $('[data-timeline-person]').textContent=data.learnerName || data.className;
      if(!data.course){$('[data-timeline-body]').textContent='The teacher has not saved a course outline yet.';if(!data.teacher&&!data.demo){const grades=document.createElement('section');$('[data-timeline-body]').prepend(grades);renderPublishedGrades(grades,classId,{learnerId:learner,parent});}status('');return;}
      const course=data.course;
      refreshZoomActions=[];
      const inherited=root?.closest('[data-class-theme]');applyClassPalette(inherited||dialog,course.classPalette,classId);
      if(data.teacher)$('[data-timeline-body]').innerHTML=`${!compact&&course.description?`<p class="timeline-description">${escape(course.description)}</p>`:''}<div class="lesson-timeline">${course.lessons.map(lesson=>teacherLessonHTML(lesson,course,{classId,editable:!!onEditLesson})).join('')}</div>`;
      if(!data.teacher){
        const notebookURL='/notebooks?'+new URLSearchParams({classId,...(learner?{notebookId:classId+'.'+learner}:{})});
        $('[data-timeline-body]').innerHTML=learningWorkspace(data,notebookURL);
        if(selectedLesson!==null)selectLesson(selectedLesson);
      }
      if(data.teacher){
        for(const lesson of course.lessons){
          if(!LIVE_TEACHING && !['running','ending'].includes(lesson.session?.phase))continue;
          const content=$(`[data-lesson-quiz-summary="${lesson.id}"]`).closest('.timeline-content');
          lessonSessionControls({root:content.querySelector('.timeline-actions-main'),classId,lesson,onChanged:load,onError:status});
        }
      }
      if(data.zoomEnabled)for(const lesson of course.lessons){const area=$(`[data-lesson-quiz-summary="${lesson.id}"]`),host=document.createElement('section');if(data.teacher)area.closest('.timeline-content').querySelector('[data-timeline-meeting]').append(host);else area.closest('.learning-lesson').querySelector('.learning-live .learning-activity-content').append(host);const refresh=mountZoomMeeting({root:host,classId,lesson,teacher:data.teacher,compact:data.teacher,inTimelineTools:data.teacher,onChanged:load,onError:status});if(data.teacher)refreshZoomActions.push(refresh);}
      const rosterIds=new Set(data.rosterIds);
      for(const lesson of course.lessons){
        const reportRoot=$(`[data-timeline-lesson="${lesson.id}"]`);
        if(data.teacher){
          const students=new Set([...(lesson.quiz?.results||[]),...(lesson.report?.assessments||[])].map(s=>s.learnerId));
          reportRoot.innerHTML=`<details class="timeline-details timeline-assessments"><summary>Student assessments${students.size?` <span class="timeline-count">${students.size}</span>`:''}</summary><div>${teacherStudentHTML(lesson,rosterIds)}</div></details>`;
          const summarySection=reportRoot.closest('.timeline-content').querySelector('.timeline-class-summary');
          if(summarySection)renderTimelineSummary(summarySection,lesson.report?.summary?.trim() || lesson.zoom.recapSummary.trim());
        }else if(lesson.report)renderLessonReport(reportRoot,lesson.report,lesson.homework,lesson.report.assessment,{parent:parent||data.demo,includeHomework:false});
      }
      for(const lesson of course.lessons){
        const target=$(`[data-lesson-quiz-summary="${lesson.id}"]`),quiz=lesson.quiz,pollOnly=quiz&&quiz.total===0;
        const count=quiz?[quiz.total?`${quiz.total} question${quiz.total===1?'':'s'}`:'',quiz.pollCount?`${quiz.pollCount} poll${quiz.pollCount===1?'':'s'} · not graded`:''].filter(Boolean).join(' · '):'';
        target.innerHTML=`<h4>${pollOnly?'Class poll':'Pre-lesson quiz'}</h4><p>${quiz?escape(quiz.title)+' · '+count:'Not assigned'}</p>${data.teacher?`<button type="button" class="teacher-button secondary timeline-quiz-action" data-open-quiz="${escape(lesson.id)}">${lesson.hasQuizDraft?'Review AI draft':quiz?'View / edit quiz':'Set up quiz'}</button>`:quiz?`${quizScoreHTML(quiz.result)}${data.canTakeQuiz?`<button type="button" class="teacher-button secondary" data-open-quiz="${escape(lesson.id)}">${pollOnly?(quiz.result?.latest?'View responses':quiz.result?.inProgress?'Continue poll':lesson.status==='cancelled'?'View poll':'Take poll'):lesson.status==='cancelled'?'Review quiz':quiz.result?.inProgress?'Continue quiz':quiz.result?.latest?'Review / retry quiz':'Take quiz'}</button>`:''}`:''}`;
      }
      if(!data.demo){
        try{
          const {assignments}=await api('/api/assignments/classes/'+classId);
          if(version!==epoch)return;
          for(const lesson of course.lessons){
            const target=$(`[data-lesson-quiz-summary="${lesson.id}"]`);
            const linked=assignments.filter(a=>a.lessonId===lesson.id);
            if(data.teacher){
              const holder=target.closest('.timeline-content').querySelector('[data-timeline-assignments]');
              holder.innerHTML=linked.length?linked.map(a=>`<button type="button" class="teacher-button secondary" data-linked-assignment="${escape(a.id)}">${a.state==='draft'?'Open draft':'Open assignment'} · ${escape(a.title)}</button>`).join('')
                :onOpenAssignment?`<button type="button" class="teacher-button secondary" data-create-assignment="${escape(lesson.id)}">Create assignment</button>`:'';
            }else if(linked.length){
              const holder=document.createElement('section');
              holder.className='timeline-linked-assignments';
              holder.innerHTML='<h4>Assignments</h4>'+linked.map(a=>`<button type="button" class="teacher-button secondary" data-linked-assignment="${escape(a.id)}">${escape(a.title)}</button>`).join('');
              target.after(holder);
            }
          }
        }catch{
          if(version!==epoch)return;
          const hint=document.createElement('p');
          hint.className='planner-hint';
          hint.textContent='Assignment links could not load. Open Assignments or refresh the timeline.';
          $('[data-timeline-body]').append(hint);
        }
      }
      if(!data.demo&&!parent){try{
        const boards=await api('/api/class-boards/classes/'+classId);if(version!==epoch)return;
        for(const lesson of course.lessons){const html=boardEvidenceHTML(classId,lesson,boards.pages||[]);if(!html)continue;const target=$(`[data-lesson-quiz-summary="${lesson.id}"]`),holder=data.teacher?target.closest('.timeline-content').querySelector('[data-timeline-evidence]'):document.createElement('section');holder.innerHTML=html;if(!data.teacher)target.after(holder);}
      }catch{const hint=document.createElement('p');hint.className='planner-hint';hint.textContent='Live Board links could not load. Open Notebooks or refresh the timeline.';$('[data-timeline-body]').append(hint);}}
      if(LIVE_TEACHING&&!data.demo){try{const classroom=await api('/api/classroom/classes/'+classId);if(version!==epoch)return;for(const lesson of course.lessons){const saved=classroom.sessions.filter(s=>s.lessonId===lesson.id&&s.phase==='collected');if(!saved.length)continue;const holder=document.createElement('details');holder.className='timeline-linked-boards';const heading=document.createElement('summary');heading.textContent='Collected whiteboards · '+saved.length;holder.append(heading);for(const board of saved){const link=document.createElement('a');link.className='teacher-button secondary';link.href='/small-whiteboard.html?'+new URLSearchParams({classId,sessionId:board.id});link.textContent=board.title;link.target='_blank';link.rel='noopener';holder.append(link);}const quizArea=$('[data-lesson-quiz-summary="'+lesson.id+'"]');if(data.teacher){holder.classList.add('timeline-details');quizArea.closest('.timeline-content').querySelector('[data-timeline-evidence]').append(holder);}else quizArea.after(holder);}}catch{const hint=document.createElement('p');hint.className='planner-hint';hint.textContent='Whiteboard links could not load. Open Notebooks or refresh the timeline.';$('[data-timeline-body]').append(hint);}}
      if(!data.teacher&&!data.demo){const grades=document.createElement('section');grades.className='gb-family-host';$('[data-timeline-body]').prepend(grades);renderPublishedGrades(grades,classId,{learnerId:learner,parent});}
      status(data.demo?'Demo profile — no email or password. Only teachers of this class can open this preview.':'');updateButtons();await positionTimeline(version,initial,previous);
    }catch(error){if(version===epoch){status(error.message);$('[data-timeline-body]').replaceChildren();}}
  }
  function selectLesson(index,{focus=false}={}){
    if(!data?.course || !Number.isInteger(index) || index<0 || index>=data.course.lessons.length)return;
    selectedLesson=index;
    if($('[data-learning-picker]'))$('[data-learning-picker]').value=String(index);
    dialog.querySelectorAll('[data-learning-lesson]').forEach(el=>el.hidden=Number(el.dataset.learningLesson)!==index);
    dialog.querySelectorAll('.learning-step').forEach(el=>{if(Number(el.dataset.learningStep)===index)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');});
    if(focus)$(`[data-learning-lesson="${index}"] h3`)?.focus({preventScroll:true});
  }
  dialog.addEventListener('click',event=>{const b=event.target.closest('[data-learning-step]');if(b && !b.disabled)selectLesson(Number(b.dataset.learningStep),{focus:true});});
  dialog.addEventListener('change',event=>{if(event.target.matches('[data-learning-picker]'))selectLesson(Number(event.target.value),{focus:true});});
  function status(text){$('[data-timeline-status]').textContent=text;}
  $('[data-timeline-refresh]').onclick=load;
  $('[data-timeline-weekly-zoom]').onclick=()=>{const settings=$('.timeline-header-settings');settings.open=false;settings.querySelector('summary').focus({preventScroll:true});openWeeklyZoom({classId,onChanged:load,onError:status});};
  dialog.addEventListener('click',event=>{const settings=$('.timeline-header-settings');if(settings.open&&!settings.contains(event.target))settings.open=false;});
  dialog.addEventListener('keydown',event=>{const settings=$('.timeline-header-settings');if(event.key==='Escape'&&settings.open){event.preventDefault();event.stopPropagation();settings.open=false;settings.querySelector('summary').focus({preventScroll:true});}});
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('[data-timeline-feedback],[data-timeline-recap]');
    if(button && !button.disabled){
      const id=button.dataset.timelineFeedback || button.dataset.timelineRecap;
      const lesson=data.course.lessons.find(item=>item.id===id);
      const heading=button.closest('.timeline-content')?.querySelector('.timeline-title h3')?.textContent;
      feedback.open(classId,id,button,{mode:button.hasAttribute('data-timeline-recap')?'transcript':'assessment',zoomEnabled:data.zoomEnabled,zoom:lesson?.zoom,lessonTitle:heading||lesson?.title});
    }
  });
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('[data-edit-lesson-ratings]');
    if(button)editLessonRatings({classId,lessonId:button.closest('[data-timeline-lesson]').dataset.timelineLesson,learnerId:button.dataset.editLessonRatings,button});
  });
  dialog.addEventListener('click',event=>{const button=event.target.closest('[data-timeline-edit]');if(button)onEditLesson?.(classId,button,Number(button.dataset.timelineEdit));});
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('[data-timeline-goal]');
    if(!button)return;
    const lesson=data?.course?.lessons.find(lesson=>lesson.id===button.dataset.timelineGoal);
    if(lesson)onEditLesson?.(classId,button,undefined,{lessonId:lesson.id,suggestion:lesson.goalFromTranscript?lesson.goal:''});
  });
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('[data-linked-assignment],[data-create-assignment]');
    if(!button)return;
    if(teacher)onOpenAssignment?.(classId,button.dataset.linkedAssignment,button.dataset.createAssignment);
    else assignmentWorkspace.open(classId,button.dataset.linkedAssignment,'all',learner);
  });
  dialog.addEventListener('click',event=>{const button=event.target.closest('[data-evidence-zoom]');if(button)openEvidencePreview(button);});
  dialog.addEventListener('click',event=>{const button=event.target.closest('[data-open-quiz]');if(button)quizPlayer.open(classId,button.dataset.openQuiz,button);});
  document.addEventListener('inkwire:quiz-changed',async event=>{
    if(event.detail.classId!==classId)return;const restoreFocus=isOpen() && dialog.contains(document.activeElement);await load();
    if(restoreFocus && isOpen())$(`[data-open-quiz="${event.detail.lessonId}"]`)?.focus({preventScroll:true});
  });
  document.addEventListener('visibilitychange',()=>{if(isOpen())updateButtons();});
  document.addEventListener('inkwire:feedback-published',async event=>{
    if(!teacher || event.detail.classId!==classId)return;
    const restoreFocus=isOpen() && dialog.contains(document.activeElement);
    await load();
    if(restoreFocus && isOpen()){
      const {lessonId,learnerId,mode}=event.detail;
      const editor=learnerId?$(`[data-timeline-lesson="${CSS.escape(lessonId)}"] [data-edit-lesson-ratings="${CSS.escape(learnerId)}"]`):null;
      if(editor)editor.closest('details').open=true;
      const action=mode==='transcript'?'data-timeline-recap':'data-timeline-feedback';
      (editor||$(`[${action}="${CSS.escape(lessonId)}"]`))?.focus({preventScroll:true});
    }
  });
  return {async open(id,learnerId,button,{demo=false}={}){
    trigger=button;if(classId!==id || learner!==(learnerId || '')){selectedLesson=null;$('[data-timeline-body]').replaceChildren();}classId=id;learner=learnerId || '';const query=new URLSearchParams();if(learnerId)query.set('learnerId',learnerId);if(demo)query.set('demo','1');
    route=`/api/lesson-feedback/classes/${id}/${teacher && !demo?'timeline':'overview'}?${query}`;if(!root)dialog.showModal();await load({scrollToRecent:true});
  }, clear, refresh:load};
}
