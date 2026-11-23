import {loadOrganisationBranding} from './organisation-branding.js';
import {applyClassPalette} from './class-palettes.mjs';
import {editClassPalette} from './class-palette-dialog.js';
import {createTranscriptSummary} from './transcript-summary.js';
import {createAssignments} from './assignments-workspace.js?v=20261123-class-transcripts';
import {createAssessmentWorkspace} from './assessment-workspace.js?v=20261118-class-identity';
import {createClassSetup} from './class-setup.js?v=20261103-standards';
import {createClassFiles} from './class-files.js?v=20261123-class-transcripts';
import {createMemberCourse} from './member-course.js?v=20261123-feedback-dialogs';
import {api,escape,copy,signOut,requestId} from './workspace-shared.js';
import {createCoursePlanner} from './course-planner.js?v=20261123-feedback-dialogs';
import {courseIcon} from './course-overview.js?v=20261123-class-settings';
import {unitMeter} from './learning-workspace.js?v=20261108-segments';
import {createTeacherCalendar} from './teacher-calendar.js?v=20261119-class-palettes';
import {createTeacherToday} from './teacher-today.js?v=20261119-class-palettes';
import {createClassDashboard} from './class-dashboard.js?v=20261123-class-dashboard';
import {billingSchedule} from './schedule-model.mjs';
import {lessonKey} from './lesson-feedback-model.mjs';
import {lastClassLocation,rememberClassLocation} from './class-navigation.mjs';
const $=selector=>document.querySelector(selector);
const list=$('#class-list'),status=$('#dashboard-status'),retry=$('#retry-classes');
let loading=false,createRequestId='',addRequestId='',classrooms=[],returnFocus,addingClass='',sharing=null;
const rosters=new Map();
let notificationEntryHandled=false;
let currentView='today',deletingClass='',activeClassId='',activeTab='dashboard',progressVersion=0;
let classViewerId='';
const classTabs=new Map();
function problem(error) {status.textContent=error.message;if(error.status===401){list.replaceChildren();location.replace('/account');}}
function openDialog(id,button){
  returnFocus=button;
  if(classSettings.contains(button)){
    closeClassSettings();
    returnFocus=settingsTrigger;
  }
  document.getElementById(id).showModal();
}
document.querySelectorAll('[data-open]').forEach(button=>button.addEventListener('click',()=>{const menu=button.closest('.today-account');if(menu)menu.open=false;openDialog(button.dataset.open,button);}));
document.addEventListener('click',event=>{const menu=$('.today-account');if(menu&&!menu.contains(event.target))menu.open=false;});
document.addEventListener('keydown',event=>{if(event.key==='Escape')$('.today-account').open=false;});
document.querySelectorAll('dialog').forEach(dialog=>{
  dialog.querySelector('[data-close]').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{if(returnFocus?.isConnected)returnFocus.focus();});
});
const tabs = [
  ['dashboard', 'Class dashboard', 'grid'],
  ['overview', 'Course overview', 'book'],
  ['students', 'Students', 'people'],
  ['calendar', 'Calendar', 'calendar'],
  ['timeline', 'Timeline', 'checklist'],
  ['assignments', 'Assignments', 'document'],
  ['assessment', 'Assessment', 'chart'],
  ['notebooks', 'Notebooks', 'book'],
  ['files', 'Class files', 'folder'],
];
const isClassTab = tab => tab!=='notebooks'&&tabs.some(([id])=>id===tab);
list.innerHTML=`<div id="class-empty" class="empty-classes" hidden><h2>No classes yet</h2><p>Create your first class, or join one with an invite code.</p></div><div id="class-workspace" hidden>
  <h1 class="visually-hidden">Class workspace</h1><div class="class-workspace-heading"><div class="class-selection"><label for="selected-class">Class</label><div class="class-selection-title-row"><select id="selected-class"></select><span data-class-organisation hidden></span></div><div class="class-selection-detail"><p id="selected-class-detail"></p><span class="class-badge" id="class-membership"></span></div></div><div id="selected-class-progress" aria-live="polite"></div><div class="class-header-actions"></div></div>
  <div class="class-workspace-layout">
    <div class="class-workspace-sidebar">
      <div class="class-tab-list" role="tablist" aria-label="Class workspace" aria-orientation="vertical">
        ${tabs.map(([id, label, icon]) => `<button type="button" role="tab" id="class-tab-${id}" aria-controls="class-panel-${id}" aria-selected="${id === 'dashboard'}" tabindex="${id === 'dashboard' ? 0 : -1}" data-class-tab="${id}">${courseIcon(icon)}<span>${label}</span></button>`).join('')}
      </div>
      <details class="class-settings" id="selected-class-settings">
        <summary>${courseIcon('settings')}<span>Class settings</span><span class="class-settings-chevron" aria-hidden="true"></span></summary>
        <div class="class-settings-panel">
          <button type="button" id="class-colours">Class colours</button>
          <div class="class-owner-settings" hidden>
            <button type="button" id="class-teacher-invite">Create teacher invite</button>
            <button type="button" class="danger-text" id="class-delete">Delete class</button>
          </div>
        </div>
      </details>
    </div>
    <div class="class-workspace-content">
  ${tabs.map(([id,label])=>`<section id="class-panel-${id}" role="tabpanel" aria-labelledby="class-tab-${id}" ${id==='dashboard'?'':'hidden'}>${id==='students'?`<div class="roster-heading"><div><h2>Students</h2><p id="roster-count"></p></div><div class="teacher-actions"><button type="button" class="teacher-button" id="class-add-student">+ Add student</button><button type="button" class="teacher-button secondary" id="class-invite-students">Invite students</button></div></div><label class="roster-search" for="student-search">Find a student<input id="student-search" type="search" placeholder="Search by name" autocomplete="off"></label><p class="roster-key">Attendance is based on published lesson assessments. Unrecorded lessons are excluded. Submission and marking queues are available in Assignments.</p><div id="selected-roster" aria-live="polite"></div><div class="teacher-actions roster-footer"><button type="button" class="text-button" id="class-demo-parents">Set up demo parent profiles</button><button type="button" class="text-button" id="class-refresh-roster">Refresh students</button></div>
    <details class="class-student-billing" id="class-student-billing" hidden>
      <summary>Class billing</summary>
      <div><button type="button" class="teacher-button secondary" id="edit-class-billing">Edit timetable billing</button><p data-billing-empty hidden>No class billing arrangement set.</p><ul data-billing-lessons></ul></div>
    </details>`:''}</section>`).join('')}
    </div>
  </div>
</div>`;
const classTabList = list.querySelector('.class-tab-list');
const classSidebar = list.querySelector('.class-workspace-sidebar');
const classSettings = $('#selected-class-settings');
const settingsTrigger = classSettings.querySelector('summary');
const workspaceHeader = $('.workspace-header');
function positionClassSidebar(){
  classSidebar.style.setProperty('--class-sidebar-top',Math.ceil(workspaceHeader.getBoundingClientRect().height+16)+'px');
}
positionClassSidebar();
new ResizeObserver(positionClassSidebar).observe(workspaceHeader);
classSettings.addEventListener('toggle',()=>{
  if(classSettings.open)classSidebar.scrollTop=classSidebar.scrollHeight;
});
function closeClassSettings(){
  classSettings.open=false;
  settingsTrigger.focus({preventScroll:true});
}
document.addEventListener('click',event=>{
  if(classSettings.open&&!classSettings.contains(event.target))classSettings.open=false;
});
classSettings.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&classSettings.open){
    event.preventDefault();
    closeClassSettings();
  }
});
const classDashboard = createClassDashboard({root:$('#class-panel-dashboard'), onAction:classDashboardAction, problem});
const classBilling=$('#class-student-billing');
const billingDate=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
function renderClassBilling(course){
  classBilling.hidden=!course;
  if(!course)return;
  const hasBilling=['packs','monthly'].includes(course.billingMode);
  classBilling.querySelector('[data-billing-empty]').hidden=hasBilling;
  const schedule=hasBilling?billingSchedule(course):null;
  classBilling.querySelector('[data-billing-lessons]').innerHTML=schedule?course.lessons.map((lesson,index)=>{
    const entry=schedule.get(lessonKey(lesson,index));
    const date=entry.date?' · '+billingDate.format(new Date(entry.date+'T12:00:00Z')):'';
    return `<li><span>Lesson ${index+1}${escape(date)}</span><strong>${escape(entry.label)}</strong></li>`;
  }).join(''):'';
}
$('#edit-class-billing').onclick=async event=>{
  const classId=activeClassId;
  await openCourseTab(classId,event.currentTarget);
  if(activeClassId===classId&&activeTab==='overview')coursePlanner.editBilling();
};
function renderClassProgress({classId,course,now,error}){
  if(classId!==activeClassId)return;
  if(course){const row=classrooms.find(c=>c.id===classId);if(row)row.classPalette=course.classPalette||null;renderClassHeading();}
  progressVersion++;
  $('#selected-class-progress').innerHTML=error?'<p class="class-progress-message">Course progress unavailable.</p>':course?unitMeter(course,now):'<p class="class-progress-message">Save a timetable to see course progress.</p>';
  classDashboard.showCourse({course,now,error});
  renderClassBilling(course);
}
async function loadClassProgress(classId){
  const version=++progressVersion;
  try{
    const data=await api('/api/classes/'+encodeURIComponent(classId)+'/overview');
    if(version===progressVersion)renderClassProgress({classId,course:data.course,now:data.serverNow || Date.now()});
  }catch(error){
    if(version!==progressVersion)return;
    renderClassProgress({classId,error});
    if(error.status===401)problem(error);
  }
}
async function refreshClassDashboard(classId){
  const requests=[loadClassProgress(classId),loadRoster(classId)];
  if(currentView==='classes')requests.push(classDashboard.loadReview(classId));
  await Promise.all(requests);
}
async function classDashboardAction(action,value,button){
  const classId=activeClassId;
  if(action==='retry-course')return loadClassProgress(classId);
  if(action==='retry-roster')return loadRoster(classId);
  if(action==='retry-review')return classDashboard.loadReview(classId);
  if(action==='lesson')return openCourseTab(classId,button,Number(value));
  const tab=action==='add-student'?'students':action==='review'?'assignments':action;
  await showClassTab(tab,button);
  if(classId!==activeClassId||tab!==activeTab)return;
  $('#class-tab-'+tab).focus({preventScroll:true});
  if(action==='add-student')$('#class-add-student').click();
  if(action==='review')await assignments.open(classId,value);
}
const coursePlanner=createCoursePlanner({list,root:$('#class-panel-overview'),getClasses:()=>classrooms,status,problem,onCourseLoaded:renderClassProgress,onSaved:progress=>{renderClassProgress(progress);calendar.refresh();classCalendar.refresh();today.refresh();}});
const classFiles=createClassFiles({root:$('#class-panel-files'),teacher:true,onPlan:async id=>{await openCourseTab(id);coursePlanner.prepare();}});
const assignments=createAssignments({root:$('#class-panel-assignments'),teacher:true});
const newClassSetup=createClassSetup({root:$('#create-class-schedule'),onReady:ready=>{$('#create-form [type=submit]').disabled=!ready;}});
const teacherTimeline=createMemberCourse({
  teacher:true,root:$('#class-panel-timeline'),onEditLesson:openCourseTab,
  onOpenAssignment:async(classId,assignmentId,lessonId)=>{
    if(!await showClassTab('assignments')||classId!==activeClassId||activeTab!=='assignments')return;
    await assignments.openFromTimeline(classId,assignmentId,lessonId);
  },
});
const demoTimeline=createMemberCourse({teacher:true});
const calendar=createTeacherCalendar({root:$('#teacher-calendar'),getClasses:()=>classrooms,openCourse:openCourseTab,problem});
const classCalendar=createTeacherCalendar({root:$('#class-panel-calendar'),getClasses:()=>classrooms,getClassId:()=>activeClassId,openCourse:openCourseTab,problem});
const today=createTeacherToday({root:$('#teacher-today'),getClasses:()=>classrooms,prepareClass:openCourseTab,openClass:async(id,button)=>{if(!await selectClass(id))return;showView('classes');await showClassTab('dashboard',button);$('#selected-class').focus();},problem});
const assessmentWorkspace=createAssessmentWorkspace({root:$('#teacher-assessment'),getClasses:()=>classrooms,onDemoInstalled:()=>loadClasses(true),openReporting:async(id,button)=>{await openCourseTab(id,button);coursePlanner.editReporting();},openStandards:async(id,button)=>{await openCourseTab(id,button);coursePlanner.editStandards();},openTimeline:async(id,button)=>{if(!await selectClass(id))return;showView('classes');await showClassTab('timeline',button);}});
const classAssessment=createAssessmentWorkspace({root:$('#class-panel-assessment'),getClassId:()=>activeClassId,getClasses:()=>classrooms,onDemoInstalled:()=>loadClasses(true),openReporting:async(id,button)=>{await openCourseTab(id,button);coursePlanner.editReporting();},openStandards:async(id,button)=>{await openCourseTab(id,button);coursePlanner.editStandards();},openTimeline:async(id,button)=>{if(!await selectClass(id))return;showView('classes');await showClassTab('timeline',button);}});
function renderClasses(){
  $('#selected-class').innerHTML=classrooms.map(c=>`<option value="${escape(c.id)}">${escape(c.name)}</option>`).join('');
  $('#class-empty').hidden=Boolean(classrooms.length);$('#class-workspace').hidden=!classrooms.length;
  if(classrooms.some(c=>c.id===activeClassId)){
    $('#selected-class').value=activeClassId;renderClassHeading();
    if(activeTab==='dashboard')refreshClassDashboard(activeClassId);
    else{loadRoster(activeClassId);if(activeTab==='overview' && !coursePlanner.isOpen())showClassTab('overview');}
  }else{
    coursePlanner.reset();classDashboard.clear();teacherTimeline.clear();activeClassId='';
    const requested=new URLSearchParams(location.search).get('class'),remembered=lastClassLocation(classViewerId);
    const id=[requested,remembered?.classId].find(id=>classrooms.some(c=>c.id===id))||classrooms[0]?.id;
    if(id){
      if(remembered?.classId===id&&isClassTab(remembered.tab))classTabs.set(id,remembered.tab);
      selectClass(id);
    }
  }
  if(currentView==='classes')showView('classes');
}
function renderClassHeading(){
  const c=classrooms.find(c=>c.id===activeClassId);if(!c)return;
  applyClassPalette($('#class-workspace'),c.classPalette,c.id);applyClassPalette(document.querySelector('[data-teacher-view=classes]'),c.classPalette,c.id);$('#selected-class').value=c.id;$('#selected-class-detail').textContent=c.subject || 'Class workspace';
  $('#class-membership').textContent=c.membership==='owner'?'Class owner':'Teacher';
  $('#class-add-student').dataset.addStudent=c.id;
  Object.assign($('#class-invite-students').dataset,{shareKind:'class',class:c.id});
  $('#class-demo-parents').dataset.demoParents=c.id;$('#class-refresh-roster').dataset.retryRoster=c.id;
  $('#class-teacher-invite').dataset.invite=c.id;$('#class-delete').dataset.deleteClass=c.id;
  classSettings.querySelector('.class-owner-settings').hidden=c.membership!=='owner';
}
$('#class-colours').onclick=async event=>{
  const button=event.currentTarget,classId=activeClassId;
  if(!coursePlanner.canLeave())return;
  closeClassSettings();
  button.disabled=true;
  try{
    const result=await editClassPalette(classId,settingsTrigger);
    if(!result)return;
    const row=classrooms.find(c=>c.id===classId);
    if(row)row.classPalette=result.classPalette;
    if(classId===activeClassId){
      renderClassHeading();
      coursePlanner.reset();
      if(activeTab==='overview')await showClassTab('overview');
    }
    calendar.refresh();classCalendar.refresh();
  }catch(error){problem(error);}finally{button.disabled=false;}
};
async function selectClass(id){
  if(id===activeClassId)return true;
  if(classFiles.isBusy()){status.textContent='Wait for the file upload or sharing change to finish.';return false;}
  if(!classAssessment.canLeave()||!coursePlanner.canLeave()){$('#selected-class').value=activeClassId;return false;}
  classSettings.open=false;
  classBilling.open=false;classBilling.hidden=true;
  coursePlanner.reset();classDashboard.clear();teacherTimeline.clear();classCalendar.clear();classFiles.clear();assignments.clear();classAssessment.clear();
  progressVersion++;activeClassId=id;loadOrganisationBranding(currentView==='classes'?id:'');$('#selected-class-progress').innerHTML='<p class="class-progress-message">Loading course progress…</p>';$('#student-search').value='';$('#selected-roster').textContent='Loading students…';$('#roster-count').textContent='';renderClassHeading();
  const query=new URLSearchParams(location.search),requestedTab=query.get('tab');
  await showClassTab(query.get('class')===id&&isClassTab(requestedTab)?requestedTab:classTabs.get(id)||'dashboard');
  if(activeClassId!==id)return false;
  if(!['overview','dashboard','students'].includes(activeTab))loadClassProgress(id);
  if(!['students','dashboard'].includes(activeTab))loadRoster(id);
  return true;
}
async function showClassTab(tab,button,lessonIndex,goalEdit){
  if(!activeClassId)return;if(activeTab==='assessment'&&!classAssessment.canLeave())return;if(classFiles.isBusy()){status.textContent='Wait for the file upload or sharing change to finish.';return;}if(tab==='notebooks'){
    if(!coursePlanner.canLeave())return;
    coursePlanner.reset();
    const query=new URLSearchParams({classId:activeClassId,returnClass:activeClassId,returnTab:activeTab});
    location.assign('/notebooks?'+query);
    return;
  }
  activeTab=tab;classTabs.set(activeClassId,tab);
  for (const [id] of tabs) {
    const selected = id === tab;
    const tabButton = $('#class-tab-' + id);
    tabButton.setAttribute('aria-selected', String(selected));
    tabButton.tabIndex = selected ? 0 : -1;
    $('#class-panel-' + id).hidden = !selected;
  }
  if(currentView==='classes'){
    const url=new URL(location.href);
    url.searchParams.set('class',activeClassId);url.searchParams.set('tab',tab);history.replaceState(null,'',url);
    rememberClassLocation(classViewerId,activeClassId,tab);
  }
  if(tab==='dashboard')await refreshClassDashboard(activeClassId);
  if(tab==='assessment')await classAssessment.refresh();
  if(tab==='assignments')return assignments.load(activeClassId);
  if(tab==='students')await Promise.all([loadRoster(activeClassId),loadClassProgress(activeClassId)]);
  if(tab==='overview')await coursePlanner.open(activeClassId,button,lessonIndex,goalEdit);
  if(tab==='files')await classFiles.open(activeClassId);
  if(tab==='calendar')await classCalendar.refresh();
  if(tab==='timeline')await teacherTimeline.open(activeClassId,null,button);
}
async function openCourseTab(id,button,lessonIndex,goalEdit){
  if(!await selectClass(id))return;showView('classes');await showClassTab('overview',button,lessonIndex,goalEdit);if(!Number.isInteger(lessonIndex)&&!goalEdit)$('#selected-class').focus();
}
$('#selected-class').onchange=event=>selectClass(event.target.value);
classTabList.addEventListener('click', event => {
  const button = event.target.closest('[data-class-tab]');
  if (button) showClassTab(button.dataset.classTab, button);
});
classTabList.addEventListener('keydown', event => {
  const button = event.target.closest('[data-class-tab]');
  if (!button || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const index = tabs.findIndex(([id]) => id === button.dataset.classTab);
  let next;
  if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = tabs.length - 1;
  else next = (index + (event.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length;
  const target = $('#class-tab-' + tabs[next][0]);
  classTabList.querySelector('[tabindex="0"]').tabIndex = -1;
  target.tabIndex = 0;
  target.focus();
});
classTabList.addEventListener('focusout', event => {
  if (classTabList.contains(event.relatedTarget)) return;
  for (const button of classTabList.querySelectorAll('[data-class-tab]')) {
    button.tabIndex = button.getAttribute('aria-selected') === 'true' ? 0 : -1;
  }
});
$('#student-search').oninput=()=>renderRoster(activeClassId);
async function loadTrash(){
  $('#retry-trash').hidden=true;$('#trash-list').textContent='Loading deleted classes…';
  try{
    const result=await api('/api/classes/trash');
    $('#trash-list').innerHTML=result.classes.length?result.classes.map(c=>`<article class="trash-class"><div><h2>${escape(c.name)}</h2><p>${escape(c.subject)}</p></div><button type="button" class="teacher-button secondary" data-restore-class="${escape(c.id)}">Restore class</button></article>`).join(''):'<div class="calendar-empty">Trash is empty.</div>';
  }catch(error){$('#trash-list').textContent=error.message;$('#retry-trash').hidden=false;if(error.status===401)problem(error);}
}
function showView(view){
  if(view!==currentView&&((currentView==='assessment'&&!assessmentWorkspace.canLeave())||(currentView==='classes'&&activeTab==='assessment'&&!classAssessment.canLeave())))return;
  if(view!=='classes')classSettings.open=false;
  if(view!=='assessment')document.title='Teacher dashboard | Ink Wire Education';
  $('.teacher-heading h1').textContent=view==='today'?'Ready for your next class':view==='calendar'?'Class calendar':view==='trash'?'Deleted classes':view==='assessment'?'Assessment':'Classes';
  $('#teacher-heading-description').textContent=view==='today'?'A clear plan for your teaching day.':view==='classes'?'Your students, lesson plans and class notebooks.':view==='calendar'?'Your lessons, across all classes.':view==='assessment'?'Learning evidence, skills and curriculum standards.':'Restore classes and their course plans.';
  const inClasses=view==='classes'&&classrooms.length>0,createButton=document.querySelector('[data-open="create-class"]');
  (inClasses?$('.class-header-actions'):$('.lms-heading-tools')).append(createButton);
  $('#teacher-today').hidden=view!=='today';$('#teacher-assessment').hidden=view!=='assessment';$('.lms-heading-tools').hidden=view==='assessment'||view==='calendar';$('.teacher-heading').hidden=view==='calendar'||inClasses;
  document.body.dataset.assessmentActive=String(view==='assessment');document.body.dataset.calendarActive=String(view==='calendar');
  currentView=view;loadOrganisationBranding(view==='classes'?activeClassId:'');list.hidden=view!=='classes';$('#teacher-calendar').hidden=view!=='calendar';$('#class-trash').hidden=view!=='trash';
  document.querySelectorAll('[data-teacher-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.teacherView===view)));
  const utility=$('.teacher-trash-utility'),inTrash=view==='trash';
  utility.dataset.teacherView=inTrash?'today':'trash';utility.setAttribute('aria-label',inTrash?'Home':'Trash');utility.title=inTrash?'Home':'Trash';utility.removeAttribute('aria-pressed');
  utility.querySelector('path').setAttribute('d',inTrash?'m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z':'M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6');
  const url=new URL(location.href);if(view==='today')url.searchParams.delete('view');else url.searchParams.set('view',view);history.replaceState(null,'',url);
  if(view==='calendar')calendar.refresh();if(view==='trash')loadTrash();if(view==='assessment')assessmentWorkspace.refresh();
}
document.querySelectorAll('[data-teacher-view]').forEach(b=>b.onclick=()=>{
  showView(b.dataset.teacherView);
  if(b.dataset.teacherView==='classes'&&currentView==='classes'&&activeClassId)showClassTab(activeTab,b);
});
$('#retry-trash').onclick=loadTrash;
$('#class-trash').addEventListener('click',async event=>{
  const button=event.target.closest('[data-restore-class]');if(!button||button.disabled)return;button.disabled=true;
  try{await api('/api/classes/'+button.dataset.restoreClass+'/restore',{});await loadClasses();status.textContent='Class restored with its course plan and roster.';}catch(error){problem(error);}finally{button.disabled=false;}
});
$('#delete-class-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=event.target.querySelector('[type=submit]'),error=event.target.querySelector('.form-error');if(button.disabled)return;button.disabled=true;error.hidden=true;
  try{await api('/api/classes/'+deletingClass+'/delete',{});rosters.delete(deletingClass);coursePlanner.reset();$('#delete-class').close();await loadClasses();status.textContent='Class moved to Trash. You can restore it from Trash.';}
  catch(e){error.textContent=e.message;error.hidden=false;}finally{button.disabled=false;}
});
function renderRoster(classId){
  if(classId!==activeClassId)return;
  const students=rosters.get(classId)||[],query=$('#student-search').value.trim().toLocaleLowerCase(),filtered=students.filter(s=>s.name.toLocaleLowerCase().includes(query));
  $('#roster-count').textContent=`${students.length} student${students.length===1?'':'s'} · ${students.filter(s=>s.parents.length).length} with a parent linked`;
  const target=$('#selected-roster');
  if(!students.length){target.innerHTML='<p class="roster-empty">No students yet. Add a student or share the class join code.</p>';return;}
  if(!filtered.length){target.innerHTML='<p class="roster-empty">No students match your search.</p>';return;}
  target.innerHTML=`<div class="student-table-scroll" role="region" aria-label="Student quick facts" tabindex="0"><table class="student-table"><caption class="visually-hidden">Students and course progress</caption><thead><tr><th scope="col">Student</th><th scope="col">Courses you teach</th><th scope="col">Attendance<small>This class</small></th><th scope="col">Homework<small>Completion rate</small></th><th scope="col">Student account</th><th scope="col">Parent account</th><th scope="col">Actions</th></tr></thead><tbody>${filtered.map(s=>{
    const a=s.attendance,attendance=a?.recorded?`<strong class="roster-rate">${a.rate}%</strong><small>${a.present} / ${a.recorded} recorded lessons · ${a.absent} absent</small>`:'<span class="roster-muted">Not recorded yet</span>';
    return `<tr data-student-row="${escape(s.id)}"><th scope="row"><span class="profile-name"><img class="profile-face" src="/api/profiles/learners/${encodeURIComponent(s.id)}/image" alt="" loading="lazy"><a class="roster-student-profile" href="/teacher?${new URLSearchParams({view:'assessment',class:classId,learner:s.id})}">${escape(s.name)}</a></span></th><td>${(s.courses||[]).map(c=>`<span class="course-tag">${escape(c.name)}</span>`).join('')||escape(classrooms.find(c=>c.id===classId)?.name||'')}</td><td>${attendance}</td><td><span class="roster-muted">Not tracked yet</span></td><td><span class="connection-pill ${s.connected?'linked':''}">${s.connected?'Connected':'Not connected'}</span></td><td><span class="connection-pill ${s.parents.length?'linked':''}">${s.parents.length?`${s.parents.length} linked`:'Not linked'}</span>${s.parents.length?`<small>${s.parents.map(p=>escape(p.name)).join(', ')}</small>`:''}${s.demoParent?'<small class="demo-parent-label">Demo preview available</small>':''}</td><td><details class="student-row-actions"><summary>Manage<span class="visually-hidden"> ${escape(s.name)}</span></summary><div>${s.connected?'':`<button type="button" class="text-button" data-share-kind="student" data-learner="${escape(s.id)}" data-class="${classId}">Invite student</button>`}<button type="button" class="text-button" data-share-kind="family" data-learner="${escape(s.id)}" data-class="${classId}">${s.parents.length?'Invite another parent':'Invite parent'}</button>${s.demoParent?`<button type="button" class="text-button" data-demo-parent="${escape(s.id)}" data-class="${classId}">Open demo parent dashboard</button>`:''}${s.parents.map(p=>`<button type="button" class="text-button" data-disconnect="${escape(p.id)}" data-learner="${escape(s.id)}" data-class="${classId}">Disconnect ${escape(p.name)}</button>`).join('')}<button type="button" class="text-button danger-text" data-remove="${escape(s.id)}" data-class="${classId}">Remove from class</button></div></details></td></tr>`;
  }).join('')}</tbody></table></div><p class="table-scroll-hint">On smaller screens, scroll across the table for all columns.</p>`;
}
let rosterRequest=0;
async function loadRoster(classId){
  const token=++rosterRequest;$('#selected-roster').setAttribute('aria-busy','true');
  try{
    const {students}=await api('/api/enrollment/classes/'+classId+'/roster');if(token!==rosterRequest || classId!==activeClassId)return;
    rosters.set(classId,students);renderRoster(classId);classDashboard.showRoster(students);
  }catch(error){if(token!==rosterRequest || classId!==activeClassId)return;$('#selected-roster').innerHTML='<p>Could not load students.</p><button type="button" class="text-button" data-retry-roster="'+classId+'">Try again</button>';classDashboard.showRoster([],error);problem(error);}
  finally{if(token===rosterRequest && classId===activeClassId)$('#selected-roster').setAttribute('aria-busy','false');}
}
async function loadClasses(force=false){
  if(loading||(!force && coursePlanner.hasUnsavedChanges()))return;loading=true;retry.hidden=true;status.textContent='Loading your classes…';
  try{
    const result=await api('/api/classes');
    if(classViewerId&&result.userId&&classViewerId!==result.userId){location.reload();return;}
    classViewerId=result.userId||'';
    classrooms=result.classes;
    renderClasses();calendar.refresh();today.refresh();const query=new URLSearchParams(location.search),notificationClass=query.get('notificationClass');if(!notificationEntryHandled&&notificationClass){notificationEntryHandled=true;if(classrooms.some(c=>c.id===notificationClass)){const index=query.get('notificationLesson');await openCourseTab(notificationClass,null,index!==null&&/^\d+$/.test(index)?Number(index):undefined);}const url=new URL(location.href);url.searchParams.delete('notificationClass');url.searchParams.delete('notificationLesson');history.replaceState(null,'',url);}if(currentView==='trash')await loadTrash();if(currentView==='assessment')assessmentWorkspace.refresh();status.textContent='';}
  catch(error){problem(error);retry.hidden=false;}finally{loading=false;}
}
for(const [id,route]of[['create-form','/api/classes'],['join-form','/api/classes/join']]){
  const form=document.getElementById(id);
  form.addEventListener('submit',async event=>{
    event.preventDefault();const submit=form.querySelector('[type="submit"]'),error=form.querySelector('.form-error');if(submit.disabled)return;submit.disabled=true;error.hidden=true;
    const body=Object.fromEntries(new FormData(form));if(id==='create-form'){createRequestId ||= requestId();body.requestId=createRequestId;}
    try{if(id==='create-form')body.course=newClassSetup.build(body.name);const result=await api(route,body);form.closest('dialog').close();form.reset();if(id==='create-form'){createRequestId='';newClassSetup.fill();}await loadClasses(true);await selectClass(result.classroom.id);showView('classes');await showClassTab(id==='create-form'?'overview':'dashboard');$('#selected-class').focus();status.textContent=id==='create-form'?'Class and timetable created. Add students, upload a unit plan, or add learning goals to each session.':'You have joined the class.';}
    catch(problem){error.textContent=problem.message;error.hidden=false;}finally{submit.disabled=id==='create-form'&&!newClassSetup.isReady();}
  });
}
function showInvitation(invitation){
  sharing.invitation=invitation;
  const kind=invitation.kind;
  $('#learning-invite-title').textContent=kind==='family'?'Invite a parent':kind==='student'?'Invite student':'Invite students';
  $('#learning-invite-subtitle').textContent=invitation.studentName || classrooms.find(c=>c.id===sharing.classId)?.name || '';
  $('#learning-invite-description').textContent=kind==='family'?'Connect a parent to this student across their classes. Share privately with one parent.':kind==='student'?'Connect the student’s account to this roster entry. Share privately with the student or their parent.':'Students join this class after signing in or creating a Student account. For a student already on your roster, use their individual invitation.';
  $('#learning-code').value=invitation.code.match(/.{4}/g).join('-');$('#learning-link').value=invitation.link;
  $('#learning-expiry').textContent='Expires '+new Date(invitation.expiresAt).toLocaleString()+'.'+(kind==='class'?'':' One account per invitation.');
  $('#learning-copy-status').textContent='';$('#download-qr').href=window.InkWireQR($('#invite-qr'),invitation.link);
  $('#download-qr').download='inkwire-'+kind+'-invitation.png';
  $('#invite-email-form').reset();$('#invite-email-status').textContent='';$('#send-invite-email').disabled=false;
  $('#invite-email-preview').href='/email-preview?kind='+(kind==='family'?'parent':'student');
  $('#invite-email-context').textContent=(kind==='family'?'Parent invitation for ':kind==='student'?'Student invitation for ':'Class invitation for ')+(invitation.studentName || classrooms.find(c=>c.id===sharing.classId)?.name || '')+'.';

}
async function generateShare(reset=false){
  const invitation=await api('/api/enrollment/classes/'+sharing.classId+'/invite',{kind:sharing.kind,learnerId:sharing.learnerId,action:reset?'reset':'open'});showInvitation(invitation);
}
list.addEventListener('click',async event=>{
  const button=event.target.closest('button');if(!button||button.disabled)return;button.disabled=true;
  try{
    if(button.dataset.deleteClass){if(!coursePlanner.canLeave())return;deletingClass=button.dataset.deleteClass;$('#delete-class-name').textContent=classrooms.find(c=>c.id===deletingClass)?.name||'';$('#delete-class-form .form-error').hidden=true;openDialog('delete-class',button);}
    if(button.dataset.demoParent)await demoTimeline.open(button.dataset.class,button.dataset.demoParent,button,{demo:true});
    if(button.dataset.demoParents){await api('/api/lesson-feedback/classes/'+button.dataset.demoParents+'/demo-parents',{});await loadRoster(button.dataset.demoParents);status.textContent='Demo parent profiles are ready for every student currently on this roster. These previews are visible only to class teachers.';}
    if(button.dataset.retryRoster)await loadRoster(button.dataset.retryRoster);
    if(button.dataset.addStudent){
      addingClass=button.dataset.addStudent;addRequestId='';$('#add-student-form').reset();$('#new-student-name').hidden=false;$('#student-name').required=true;$('#add-student-form .form-error').hidden=true;
      const {learners}=await api('/api/enrollment/learners');const already=new Set((rosters.get(addingClass)||[]).map(s=>s.id));
      $('#existing-learner').innerHTML='<option value="">Add a new student</option>'+learners.filter(l=>!already.has(l.id)).map(l=>`<option value="${escape(l.id)}">${escape(l.name)} · already in your classes</option>`).join('');
      openDialog('add-student',button);
    }
    if(button.dataset.shareKind){sharing={classId:button.dataset.class,kind:button.dataset.shareKind,learnerId:button.dataset.learner};await generateShare();openDialog('learning-invite',button);}
    if(button.dataset.remove&&confirm('Remove this student from this class? Their account and parent connections will remain.')){
      await api('/api/enrollment/classes/'+button.dataset.class+'/remove',{learnerId:button.dataset.remove});await loadRoster(button.dataset.class);
    }
    if(button.dataset.disconnect&&confirm('Disconnect this parent from the student? This removes their access to the student across all classes.')){
      await api('/api/enrollment/classes/'+button.dataset.class+'/disconnect',{learnerId:button.dataset.learner,parentId:button.dataset.disconnect});await loadRoster(button.dataset.class);
    }
    if(button.dataset.invite){
      const classId=button.dataset.invite;
      const invitation=await api('/api/classes/'+classId+'/invite',{});
      if(classId!==activeClassId||currentView!=='classes')return;
      $('#created-code').value=invitation.code.match(/.{4}/g).join('-');$('#invite-class-name').textContent=classrooms.find(c=>c.id===classId)?.name||'';$('#invite-expiry').textContent='Expires '+new Date(invitation.expiresAt).toLocaleString()+'.';$('#copy-status').textContent='';openDialog('teacher-invite',button);
    }
  }catch(error){problem(error);}finally{button.disabled=false;}
});
$('#existing-learner').addEventListener('change',()=>{const existing=Boolean($('#existing-learner').value);$('#new-student-name').hidden=existing;$('#student-name').required=!existing;});
$('#add-student-form').addEventListener('submit',async event=>{
  event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]'),error=form.querySelector('.form-error');if(button.disabled)return;button.disabled=true;error.hidden=true;addRequestId ||= requestId();
  try{await api('/api/enrollment/classes/'+addingClass+'/students',{...Object.fromEntries(new FormData(form)),requestId:addRequestId});form.closest('dialog').close();await loadRoster(addingClass);status.textContent='Student added. Invite their student and parent accounts from the roster.';}
  catch(problem){error.textContent=problem.message;error.hidden=false;}finally{button.disabled=false;}
});
$('#copy-code').addEventListener('click',()=>copy($('#created-code').value,$('#created-code'),$('#copy-status')));
for(const kind of ['code','link'])$('#copy-learning-'+kind).addEventListener('click',()=>copy($('#learning-'+kind).value,$('#learning-'+kind),$('#learning-copy-status')));
for(const [id,action]of[['reset-learning-invite','reset'],['disable-learning-invite','disable']])$('#'+id).addEventListener('click',async event=>{
  if(!confirm(action==='reset'?'Replace this invitation? The previous code and QR will stop working.':'Close this invitation? Existing class members and parent connections keep their access.'))return;
  const button=event.currentTarget;button.disabled=true;
  try{if(action==='reset')await generateShare(true);else{await api('/api/enrollment/classes/'+sharing.classId+'/invite',{kind:sharing.kind,learnerId:sharing.learnerId,action:'disable'});$('#learning-invite').close();status.textContent='Invitation closed. You can create another when needed.';}}
  catch(error){$('#learning-copy-status').textContent=error.message;}finally{button.disabled=false;}
});
signOut($('[data-session-signout]'),status);
retry.addEventListener('click',()=>loadClasses());window.addEventListener('pageshow',()=>loadClasses());window.addEventListener('pagehide',()=>{assessmentWorkspace.clear();classAssessment.clear();today.clear();rosters.clear();classDashboard.clear();coursePlanner.reset();teacherTimeline.clear();classCalendar.clear();classFiles.clear();assignments.clear();calendar.clear();$('#selected-roster').replaceChildren();$('#trash-list').replaceChildren();document.querySelectorAll('dialog[open]').forEach(d=>d.close());});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!document.querySelector('dialog[open]'))loadClasses();});
loadClasses();

$('#invite-email-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=$('#send-invite-email'),output=$('#invite-email-status'),context=sharing;
  if(button.disabled || !context?.invitation)return;
  const email=$('#invite-email-address').value.trim();button.disabled=true;output.textContent='Sending invitation…';
  try{
    const result=await api('/api/enrollment/classes/'+context.classId+'/invite',{kind:context.kind,learnerId:context.learnerId,action:'send-email',code:context.invitation.code,email});
    if(sharing===context)output.textContent='Invitation sent to '+result.email+'.';
  }catch(error){if(sharing===context)output.textContent=error.message;}
  finally{if(sharing===context)button.disabled=false;}
});

// Notebook navigation returns to the same named dashboard view.
const entryQuery=new URLSearchParams(location.search),entryView=entryQuery.get('view');
showView(['classes','calendar','trash','assessment'].includes(entryView)?entryView:'today');
if(entryQuery.get('join')==='1'){document.querySelector('[data-open="join-class"]').click();const url=new URL(location.href);url.searchParams.delete('join');history.replaceState(null,'',url);}

window.addEventListener('popstate',()=>{const view=new URLSearchParams(location.search).get('view');showView(['classes','calendar','trash','assessment'].includes(view)?view:'today');});

const teacherTools=document.createElement('details');teacherTools.innerHTML='<summary>Teacher tools</summary><div data-transcript-tool></div>';document.querySelector('.lms-heading-tools').append(teacherTools);createTranscriptSummary({root:teacherTools.querySelector('[data-transcript-tool]')});
