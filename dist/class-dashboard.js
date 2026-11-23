import {api, escape} from './workspace-shared.js';
import {courseIcon} from './course-overview.js';
import {dashboardTime, nextDashboardLesson} from './teacher-today-model.mjs';
import {displayTimeZoneLabel} from './display-time-zone.mjs';

const countLabel = (count, noun) => count + ' ' + noun + (count === 1 ? '' : 's');
const button = (label, action, icon, value = '') => `<button type="button" class="class-dashboard-link"
  data-dashboard-action="${action}" data-value="${escape(value)}">${courseIcon(icon)}<span>${label}</span></button>`;

export function createClassDashboard({root, onAction, problem}) {
  let reviewRequest = 0;
  root.classList.add('class-dashboard');
  root.innerHTML = `
    <h2>Class dashboard</h2>
    <div class="class-dashboard-top">
      <section class="class-dashboard-card class-dashboard-next" aria-label="Next class">
        <h3>${courseIcon('calendar')} Next class</h3>
        <div data-dashboard-next></div>
      </section>
      <section class="class-dashboard-card" aria-label="Quick actions">
        <h3>Quick actions</h3>
        <div class="class-dashboard-actions">
          ${button('Course overview', 'overview', 'book')}
          ${button('Add student', 'add-student', 'people')}
          ${button('Class files', 'files', 'folder')}
          ${button('Assessment', 'assessment', 'chart')}
        </div>
      </section>
    </div>
    <div class="class-dashboard-detail">
      <section class="class-dashboard-card" aria-label="Students and attendance">
        <h3>${courseIcon('people')} Students <span data-dashboard-student-count></span></h3>
        <div data-dashboard-students></div>
        ${button('View all students', 'students', 'people')}
      </section>
      <section class="class-dashboard-card" aria-label="Homework to check">
        <h3>${courseIcon('checklist')} Homework to check <span data-dashboard-review-count></span></h3>
        <div data-dashboard-review></div>
        ${button('View assignments', 'assignments', 'document')}
      </section>
    </div>`;

  const next = root.querySelector('[data-dashboard-next]');
  const students = root.querySelector('[data-dashboard-students]');
  const studentCount = root.querySelector('[data-dashboard-student-count]');
  const review = root.querySelector('[data-dashboard-review]');
  const reviewCount = root.querySelector('[data-dashboard-review-count]');
  root.addEventListener('click', event => {
    const target = event.target.closest('[data-dashboard-action]');
    if (target) onAction(target.dataset.dashboardAction, target.dataset.value, target);
  });

  function showCourse({course, now = Date.now(), error}) {
    if (error) {
      next.innerHTML = '<p class="class-dashboard-note">Could not load the class schedule.</p>' +
        button('Retry schedule', 'retry-course', 'calendar');
      return;
    }
    const lesson = nextDashboardLesson(course, now);
    if (!lesson) {
      next.innerHTML = `<p class="class-dashboard-lesson">No upcoming class scheduled</p>
        ${button('Open course overview', 'overview', 'book')}`;
      return;
    }
    const zone = lesson.timeZone;
    const duration = (lesson.endsAt - lesson.startsAt) / 60000;
    next.innerHTML = `<p class="class-dashboard-lesson">${escape(lesson.title || 'Lesson ' + (lesson.index + 1))}</p>
      <p class="class-dashboard-time"><span>${escape(dashboardTime(lesson, now, zone))}</span><span>${duration} min</span></p>
      <p class="class-dashboard-note">${escape(displayTimeZoneLabel(zone, lesson.startsAt))}</p>
      ${button('Open lesson plan', 'lesson', 'book', lesson.index)}`;
  }

  function showRoster(roster, error) {
    studentCount.textContent = error ? '' : '(' + roster.length + ')';
    if (error) {
      students.innerHTML = '<p class="class-dashboard-note">Could not load student attendance.</p>' +
        button('Retry attendance', 'retry-roster', 'people');
      return;
    }
    if (!roster.length) {
      students.innerHTML = '<p class="class-dashboard-note">No students enrolled yet.</p>';
      return;
    }
    students.innerHTML = `<p class="class-dashboard-note">Attendance from published lesson assessments</p>
      <ul class="class-dashboard-student-list">${roster.slice(0, 6).map(student => {
        const attendance = student.attendance;
        return `<li><strong>${escape(student.name)}</strong>${attendance?.recorded
          ? `<progress max="${attendance.recorded}" value="${attendance.present}" aria-label="${escape(student.name)} attendance"></progress>
            <span><strong>${attendance.rate}%</strong> <small>${attendance.present}/${attendance.recorded}</small></span>`
          : '<span class="class-dashboard-unrecorded">Not recorded yet</span>'}</li>`;
      }).join('')}</ul>`;
  }

  async function loadReview(classId) {
    const request = ++reviewRequest;
    try {
      const {assignments} = await api('/api/assignments/classes/' + encodeURIComponent(classId));
      if (request !== reviewRequest) return;
      const pending = assignments.filter(assignment => assignment.state === 'active' && assignment.counts.unmarked > 0)
        .sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
      const total = pending.reduce((sum, assignment) => sum + assignment.counts.unmarked, 0);
      reviewCount.textContent = total ? String(total) : '';
      review.innerHTML = total ? `<ul class="class-dashboard-review-list">
        ${pending.slice(0, 5).map(assignment => `<li>${button(
          `<strong>${escape(assignment.title)}</strong><small>${countLabel(assignment.counts.unmarked, 'submission')} to check</small>`,
          'review', 'document', assignment.id
        )}</li>`).join('')}</ul>` : '<p class="class-dashboard-note">No submissions waiting for review.</p>';
    } catch (error) {
      if (request !== reviewRequest) return;
      reviewCount.textContent = '';
      review.innerHTML = '<p class="class-dashboard-note">Could not load submissions.</p>' +
        button('Retry homework', 'retry-review', 'document');
      if (error.status === 401) problem(error);
    }
  }

  function clear() {
    reviewRequest++;
    next.innerHTML = '<p class="class-dashboard-note">Loading class schedule…</p>';
    students.innerHTML = '<p class="class-dashboard-note">Loading attendance…</p>';
    review.innerHTML = '<p class="class-dashboard-note">Loading submissions…</p>';
    studentCount.textContent = reviewCount.textContent = '';
  }

  clear();
  return {showCourse, showRoster, loadReview, clear};
}
