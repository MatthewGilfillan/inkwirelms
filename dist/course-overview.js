import {displayTimeZoneLabel} from './display-time-zone.mjs';
import {escape} from './workspace-shared.js';
import {courseSummary} from './course-model.mjs';
import {lessonKey} from './lesson-feedback-model.mjs';
import {billingSchedule,lessonTiming} from './schedule-model.mjs';

// Small outline icons stay crisp at every screen size. Text carries their meaning.
const paths = {
  book: '<path d="M12 6C9 3 5 3 2 3v16c4 0 7 1 10 3 3-2 6-3 10-3V3c-3 0-7 0-10 3Zm0 0v16M5 7l4 1M5 11l4 1M5 15l4 1m6-8 4-1m-4 5 4-1m-4 5 4-1"/>',
  video: '<rect x="2" y="6" width="14" height="13" rx="2"/><path d="m16 10 6-4v13l-6-4"/>',
  quiz: '<circle cx="12" cy="12" r="10"/><path d="M9 8a3 3 0 0 1 6 0c0 2-3 2-3 5m0 4h.01"/>',
  pencil: '<path d="m15 4 5 5M4 15 15 4a3.5 3.5 0 0 1 5 5L9 20l-7 2 2-7Zm0 0 5 5"/>',
  checklist: '<path d="M3 5h9M3 12h9M3 19h9m4-15 2 2 4-4m-6 9 2 2 4-4m-6 9 2 2 4-4"/>',
  chart: '<path d="M3 3v18h19M7 16v-4m5 4V7m5 9v-6"/>',
  document: '<path d="M14 2H4v20h16V8l-6-6Zm0 0v6h6M8 12h8m-8 4h8"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M7 2v5m10-5v5M3 10h18M7 14h2m4 0h2m-8 4h2m4 0h2"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1.1 1.5v.2a2 2 0 1 1-4 0v-.2A1.7 1.7 0 0 0 8.9 19a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8A1.7 1.7 0 0 0 3 13.7h-.2a2 2 0 1 1 0-4H3a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3A1.7 1.7 0 0 0 10 2.8v-.2a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1.1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8 1.7 1.7 0 0 0 1.5 1.1h.2a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.5 1.3Z"/>',
  people: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2m1-16a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2"/>',
  'folder-plus': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M12 11v6m-3-3h6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
};
export function courseIcon(name) {
  return `<svg class="course-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name] || paths.document}</svg>`;
}
const activity = (icon,label,text) => text ? `<li class="overview-activity">${courseIcon(icon)}<div><span class="overview-activity-label">${escape(label)}</span><p>${escape(text)}</p></div></li>` : '';

export function courseOverviewHTML(course,{draft=false}={}) {
  if (!course) return `<div class="overview-empty">${courseIcon('book')}<h3>Your course starts here.</h3><p>Create a unit plan from a teaching format, your own resources, or an existing outline. Your lessons will appear here once you save it.</p></div>`;
  const billing=billingSchedule(course);
  return `<header class="overview-intro">${draft?'<span class="class-badge">Unsaved draft · preview</span>':''}<h3>${escape(course.title)}</h3><p class="overview-course-meta">${escape(courseSummary(course))} · ${escape(displayTimeZoneLabel(course.timeZone))}</p>${course.description?`<p class="overview-description">${escape(course.description)}</p>`:''}</header>
  <ol class="course-overview-lessons">${course.lessons.map((lesson,i)=>{
    const id=lessonKey(lesson,i),timing=lessonTiming(course,lesson),cancelled=lesson.status==='cancelled';
    const date=timing.date ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(timing.date+'T12:00:00Z')) : 'Date to be set';
    return `<li class="overview-lesson ${cancelled?'is-cancelled':''}" data-overview-lesson="${i}">
      <span class="overview-number" aria-hidden="true">${String(i+1).padStart(2,'0')}</span>
      <div class="overview-lesson-content"><div class="overview-lesson-heading"><h3><span class="visually-hidden">Lesson ${i+1}: </span>${escape(lesson.title)}</h3><button type="button" class="overview-edit-icon" data-overview-edit="${i}" aria-label="Edit lesson ${i+1}" title="Edit lesson ${i+1}">${courseIcon('pencil')}</button></div>
      ${lesson.section?`<p class="overview-section">${escape(lesson.section)}</p>`:''}${cancelled?'<span class="overview-cancelled">Cancelled</span>':''}
      ${lesson.goal?`<p class="overview-goal">${escape(lesson.goal)}</p>`:''}
      <ul class="overview-activities">
      <li class="overview-activity">${courseIcon('quiz')}<div><button type="button" class="overview-activity-link" data-overview-quiz="${escape(id)}" ${draft?'disabled':''}>Pre-lesson quiz</button><span class="overview-item-meta" data-overview-quiz-status="${escape(id)}">View / set up quiz</span></div></li>
      <li class="overview-activity">${courseIcon('video')}<div><span>Lesson ${i+1} · Live class</span><span class="overview-item-meta">${escape(date)}${timing.startTime?' · '+escape(timing.startTime):''} · ${timing.lessonMinutes} min</span>${lesson.rescheduledFrom?`<p class="overview-rescheduled">Rescheduled from ${escape(lesson.rescheduledFrom.date)} · ${escape(lesson.rescheduledFrom.startTime)}</p>`:''}${billing.get(id)?.label?`<p class="overview-billing">${escape(billing.get(id).label)}</p>`:''}</div></li>
      <li class="overview-activity overview-feedback">${courseIcon('chart')}<div><button type="button" class="overview-activity-link" data-feedback-open="${escape(id)}" disabled>Lesson feedback</button><span class="overview-item-meta" data-feedback-unlock></span><button type="button" class="overview-activity-link" data-feedback-open="${escape(id)}" data-feedback-mode="transcript" disabled>Transcript &amp; summary</button><span class="overview-item-meta" data-feedback-unlock></span></div></li>
      ${activity('book','Reading before class',lesson.reading)}
      ${activity('checklist','Lesson activities',lesson.activities)}
      ${activity('pencil','Homework & writing',lesson.homework)}
      </ul></div></li>`;
  }).join('')}</ol>`;
}
