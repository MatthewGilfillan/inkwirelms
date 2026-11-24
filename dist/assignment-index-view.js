import {courseIcon} from './course-overview.js';
import {escape as e} from './workspace-shared.js';

export const assignmentTypes={
  written:{label:'Notebook work',icon:'document',description:'Write a response or submit notebook pages.'},
  reading:{label:'Reading',icon:'book',description:'Set reading and ask students to confirm completion.'}
};
export const assignmentType=type=>Object.hasOwn(assignmentTypes,type)?assignmentTypes[type]:assignmentTypes.written;
export const assignmentFilters=[
  ['all','All'],['review','To review'],['upcoming','Upcoming'],['completed','Completed'],['drafts','Drafts']
];

function complete(a){return a.state==='active'&&a.counts?.total>0&&a.counts.reviewed===a.counts.total;}
export function assignmentMatches(a,filter,now){
  switch(filter){
    case 'review':return a.state==='active'&&a.counts?.unmarked>0;
    case 'upcoming':return a.state==='active'&&a.dueAt>now&&a.counts?.outstanding>0;
    case 'completed':return complete(a);
    case 'drafts':return a.state==='draft';
    default:return true;
  }
}
export function lessonLabel(lesson){return (lesson.number?'Lesson '+lesson.number+' · ':'')+lesson.title;}
const arrow='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
const dateTime=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
export const date=value=>value!=null?dateTime.format(value):'No due date';
export const due=value=>value!=null?'Due '+date(value):'No due date';

export function assignmentCard(a,lesson,now){
  const draft=a.state==='draft',counts=a.counts||{},queue=counts.submitted>0?'submitted':'all';
  const [status,style]=draft?['Draft','draft']:counts.unmarked>0?['To review','review']:complete(a)?['Completed','complete']:['Assigned','assigned'];
  const kind=assignmentType(a.type);
  const destination=draft?`data-edit="${e(a.id)}"`:`data-open="${e(a.id)}" data-filter="${queue}"`;
  const overdue=!draft&&a.dueAt!=null&&a.dueAt<now&&counts.outstanding>0;
  const dueText=overdue?'Overdue · '+date(a.dueAt):due(a.dueAt);
  const countButton=(value,label,filter)=>value?`<button type="button" class="assignment-card-count" data-open="${e(a.id)}" data-filter="${filter}"><strong>${value}</strong><span>${label}</span></button>`:
    `<span class="assignment-card-count"><strong>0</strong><span>${label}</span></span>`;
  return `<article class="assignment-card">
    <div class="assignment-card-top">
      <span class="assignment-type-icon" data-type="${e(a.type)}">${courseIcon(kind.icon)}</span>
      <div class="assignment-card-title">
        <h3><button type="button" class="assignment-title" ${destination}>${e(a.title)}${arrow}</button></h3>
        <p>${e(kind.label)}${lesson?' · '+e(lessonLabel(lesson)):a.lessonId?' · Linked lesson':' · No linked lesson'}</p>
      </div>
      <span class="assignment-card-status" data-status="${style}">${status}</span>
    </div>
    ${a.instructions?`<p class="assignment-card-instructions">${e(a.instructions)}</p>`:''}
    <div class="assignment-card-footer">
      <span class="assignment-card-due" ${overdue?'data-overdue':''}>${courseIcon('calendar')}${e(dueText)}</span>
      ${draft?`<span class="assignment-card-private">${a.sourceKey?'Unit-plan suggestion':'Teacher only'}</span>`:
      `<div class="assignment-card-progress" role="group" aria-label="Student progress">${countButton(counts.submitted,'Submitted','submitted')}${countButton(counts.inProgress,'In progress','in-progress')}${countButton(counts.notStarted,'Not started','not-started')}</div>`}
    </div>
  </article>`;
}

export function reviewAction(assignment){
  const count=assignment.counts.unmarked;
  return `<button type="button" class="assignment-review-action" data-open="${e(assignment.id)}" data-filter="submitted">
    <span class="assignment-type-icon" data-type="reading">${courseIcon('checklist')}</span>
    <span><strong>Review ${count} ${count===1?'submission':'submissions'}</strong><small>${e(assignment.title)}</small></span>${arrow}
  </button>`;
}
