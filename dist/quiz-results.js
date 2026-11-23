import {escape} from './workspace-shared.js';
import {ratingFields,homeworkStatuses} from './lesson-feedback-model.mjs';
import {courseIcon} from './course-overview.js?v=20261123-class-settings';
export function quizScoreHTML(result){
  if(!result?.latest)return `<p class="quiz-score quiz-score-pending">${result?.inProgress?'In progress · not submitted':'Not submitted'}</p>`;
  if(result.latest.total===0)return '<p class="quiz-score"><strong>Response submitted</strong> · Not graded</p>';
  const {latest,best,attemptCount}=result,first=result.first || latest;
  return `<div class="quiz-score"><strong>${first.score}/${first.total} <span>· ${first.percentage}%</span></strong><p>First score${attemptCount>1?` · ${attemptCount-1} replay${attemptCount>2?'s':''} · Latest: ${latest.score}/${latest.total} (${latest.percentage}%) · Best: ${best.score}/${best.total} (${best.percentage}%)`:''}${result.inProgress?' · Replay in progress':''}</p></div>`;
}
export function teacherStudentHTML(lesson,rosterIds=new Set()){
  const students=new Map((lesson.quiz?.results || []).map(s=>[s.learnerId,{learnerId:s.learnerId,name:s.name,quiz:s}]));
  for(const a of lesson.report?.assessments || [])students.set(a.learnerId,{...students.get(a.learnerId),...a,assessment:a});
  if(!students.size)return '<p>No student results yet.</p>';
  const rows=[...students.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(student=>{
    const assessment=student.assessment,absent=assessment?.attendance==='absent';
    const edit=assessment?.attendance==='present'&&rosterIds.has(student.learnerId)?`<button type="button" class="timeline-rating-edit" data-edit-lesson-ratings="${escape(student.learnerId)}" aria-label="Edit ratings for ${escape(student.name)}" title="Edit lesson ratings">${courseIcon('pencil')}</button>`:'';
    const details=[
      lesson.quiz?`<div><strong>Pre-lesson quiz</strong>${quizScoreHTML(student.quiz)}</div>`:'',
      assessment?.quote?`<div><strong>Student contribution</strong><p>${escape(assessment.quote)}</p></div>`:'',
      assessment?.parentComment?`<div><strong>Note for home</strong><p>${escape(assessment.parentComment)}</p></div>`:''
    ].filter(Boolean).join('');
    const ratings=Object.entries(ratingFields).map(([key,label])=>{
      const score=assessment?.ratings?.[key],valid=!absent&&Number.isInteger(score)&&score>=1&&score<=5;
      const value=valid?`<span class="timeline-rating" aria-label="${label}: ${score} out of 5"><span class="timeline-rating-stars" aria-hidden="true">${'★'.repeat(score)}<span>${'☆'.repeat(5-score)}</span></span><b aria-hidden="true">${score}<small>/5</small></b></span>`:`<span class="timeline-rating-empty" aria-label="${label}: ${absent?'not assessed — absent':'not assessed'}">${absent?'—':'Not assessed'}</span>`;
      const homework=key==='prepared'&&homeworkStatuses[assessment?.homeworkStatus]?`<span class="timeline-assessment-homework">Homework: ${escape(homeworkStatuses[assessment.homeworkStatus])}</span>`:'';
      return `<td>${value}${homework}</td>`;
    }).join('');
    return `<tr data-assessed-student="${escape(student.learnerId)}"><th scope="row"><div class="timeline-assessment-student"><span>${escape(student.name)}</span>${assessment?`<span class="timeline-attendance" data-attendance="${absent?'absent':'present'}">${absent?'Absent':'Present'}</span>`:''}${edit}</div>${details?`<details class="timeline-student-notes"><summary>${lesson.quiz?'Quiz & notes':'Notes'}</summary>${details}</details>`:''}</th>${ratings}</tr>`;
  }).join('');
  return `<div class="timeline-assessment-scroll" tabindex="0" role="region" aria-label="Student assessments; scroll horizontally to see all ratings"><table class="timeline-assessment-table"><caption>Teacher assessment for this lesson · ratings out of 5</caption><thead><tr><th scope="col">Student</th>${Object.values(ratingFields).map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
