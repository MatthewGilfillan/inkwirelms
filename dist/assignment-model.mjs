export const assignmentStatus={assigned:'Not submitted',submitted:'Submitted',revision:'Revision requested',reviewed:'Reviewed'};
const outstanding=row=>row.status==='assigned'||row.status==='revision';
const notStarted=row=>row.status==='assigned'&&!row.startedAt;

export function assignmentCounts(assignment,roster){
 const ids=new Set(roster.map(s=>s.id)),rows=(assignment.recipients||[]).filter(s=>ids.has(s.learnerId));
 const unfinished=rows.filter(outstanding).length,unstarted=rows.filter(notStarted).length;
 return {total:rows.length,submitted:rows.filter(s=>['submitted','reviewed'].includes(s.status)).length,outstanding:unfinished,inProgress:unfinished-unstarted,notStarted:unstarted,reviewed:rows.filter(s=>s.status==='reviewed').length,unmarked:rows.filter(s=>s.status==='submitted').length};
}
export function markingQueue(recipients,filter='submitted'){
 const matches={
  all:()=>true,
  outstanding,
  'in-progress':r=>outstanding(r)&&!notStarted(r),
  'not-started':notStarted,
  reviewed:r=>r.status==='reviewed',
  submitted:r=>r.status==='submitted'||r.status==='reviewed'
 };
 return recipients.filter(Object.hasOwn(matches,filter)?matches[filter]:matches.submitted)
 .sort((a,b)=>(a.status==='submitted'?0:1)-(b.status==='submitted'?0:1)||(a.submittedAt||a.startedAt||Infinity)-(b.submittedAt||b.startedAt||Infinity)||a.name.localeCompare(b.name)||a.learnerId.localeCompare(b.learnerId));
}
export function nextUnmarked(queue,current){for(let n=1;n<=queue.length;n++){const i=(current+n)%queue.length;if(i!==current&&queue[i].status==='submitted')return i;}return -1;}
