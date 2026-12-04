const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/assignment-fixture.cjs');
async function send(f,who,url,body,status=200){const r=await f.assignment(who,url,body===undefined?undefined:{requestId:randomUUID(),...body});const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data;}
async function draft(f,options={}){const id=randomUUID();await send(f,'teacher','/classes/'+f.classId,{action:'save',id,title:'Read and respond',instructions:'Explain the turning point.',type:'written',...options});return id;}
async function activate(f,id){return send(f,'teacher',`/classes/${f.classId}/${id}`,{action:'activate',revision:1,learners:[f.learnerId,f.otherLearner]});}
async function startAndWrite(f,id,who='student',value='My first answer'){
 const aid=`/classes/${f.classId}/${id}`;await send(f,who,aid,{action:'start'});const work=await send(f,who,aid+'/work'),pid=work.workspacePages[0];
 const {seedState,encodeState}=await import('../src/notebook-sync.mjs');const update=encodeState(seedState({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:value}]}]}));
 const saved=await send(f,who,aid+'/work/pages/'+pid,{update});return {pid,version:saved.version};
}
async function submit(f,id,pages,who='student'){return send(f,who,`/classes/${f.classId}/${id}`,{action:'submit',pages});}
async function detail(f,id,who='teacher'){return send(f,who,`/classes/${f.classId}/${id}`);}
function interruptIndexOnce(f){
 const put=f.env.WORKSHEETS.put.bind(f.env.WORKSHEETS);let fail=true;
 f.env.WORKSHEETS.put=async(key,...args)=>{if(fail&&key===`assignments/${f.classId}/index.json`){fail=false;return null;}return put(key,...args);};
}
test('written submissions resume the same request after the snapshot succeeds and index CAS fails',async()=>{
 const f=await fixture();try{
  const id=await draft(f);await activate(f,id);const page=await startAndWrite(f,id),route=`/classes/${f.classId}/${id}`;
  const body={action:'submit',requestId:randomUUID(),pages:[{id:page.pid,version:page.version}]};interruptIndexOnce(f);
  await send(f,'student',route,body,409);const key=`assignments/${f.classId}/${id}/${f.learnerId}/${body.requestId}/pages/${page.pid}.json`,original=new TextDecoder().decode(f.objects.get(key).bytes);
  await send(f,'student',route,body);await send(f,'student',route,body);
  const row=(await detail(f,id)).recipients.find(r=>r.learnerId===f.learnerId);
  assert.equal(row.status,'submitted');assert.equal(row.attempts.length,1);assert.equal(new TextDecoder().decode(f.objects.get(key).bytes),original);
 }finally{f.db.close();}
});
test('a partially published review resumes once, preserving its original annotations',async()=>{
 const f=await fixture();try{
  const id=await draft(f);await activate(f,id);const page=await startAndWrite(f,id);await submit(f,id,[{id:page.pid,version:page.version}]);
  const row=(await detail(f,id)).recipients.find(r=>r.learnerId===f.learnerId),route=`/classes/${f.classId}/${id}`;
  const body={action:'review',requestId:randomUUID(),learnerId:row.learnerId,attempt:row.attempt,reviewVersion:row.reviewVersion,status:'reviewed',feedback:'Use the evidence.',pageVersions:{[page.pid]:1}};
  interruptIndexOnce(f);await send(f,'teacher',route,body,409);
  await send(f,'teacher',route,{...body,feedback:'Different review with the same ID'},409);
  await send(f,'teacher',route,body);await send(f,'teacher',route,body);
  const reviewed=(await detail(f,id)).recipients.find(r=>r.learnerId===f.learnerId);assert.equal(reviewed.status,'reviewed');assert.equal(reviewed.attempts[0].events.length,1);assert.equal(reviewed.feedback,'Use the evidence.');
 }finally{f.db.close();}
});
test('multi-page submission retries preserve already copied PDF bytes and reject a changed selection',async()=>{
 const f=await fixture();try{
  const id=await draft(f);await activate(f,id);const page=await startAndWrite(f,id),pid=randomUUID(),asset=randomUUID();
  const {seedState}=await import('../src/notebook-sync.mjs'),document={type:'doc',content:[{type:'pdfPrintout',attrs:{assetId:asset,page:0,x:24,y:24,width:595,height:842,originalWidth:595,originalHeight:842,background:true}}]};
  f.db.prepare("INSERT INTO notebook_pages VALUES(?,?,?,?,?,'note',?,?,1,?)").run(f.classId,f.learnerId,pid,'printouts','Evidence',JSON.stringify(document),seedState(document),Date.now());
  await f.env.WORKSHEETS.put(`notebook-pdfs/${f.classId}/${f.learnerId}/${pid}/${asset}.pdf`,'%PDF-fixture');
  const route=`/classes/${f.classId}/${id}`,body={action:'submit',requestId:randomUUID(),pages:[{id:page.pid,version:page.version},{id:pid,version:1}]};
  const put=f.env.WORKSHEETS.put.bind(f.env.WORKSHEETS);let fail=true;
  f.env.WORKSHEETS.put=async(key,...args)=>{if(fail&&key.endsWith('/pages/'+pid+'.json')){fail=false;throw Error('Injected storage interruption');}return put(key,...args);};
  await send(f,'student',route,body,500);await send(f,'student',route,{...body,pages:body.pages.slice(0,1)},409);
  await send(f,'student',route,body);const row=(await detail(f,id)).recipients.find(r=>r.learnerId===f.learnerId);assert.equal(row.attempts[0].pages.length,2);
  const copied=await f.assignment('parent',`${route}/submissions/${f.learnerId}/${body.requestId}/pages/${pid}/assets/${asset}`);assert.equal(await copied.text(),'%PDF-fixture');
 }finally{f.db.close();}
});
test('draft privacy, explicit activation, teacher membership, role and account isolation',async()=>{
 const f=await fixture(),id=await draft(f);assert.equal((await send(f,'student','/classes/'+f.classId)).assignments.length,0);await detail(f,id,'teacher');await send(f,'parent',`/classes/${f.classId}/${id}`,undefined,404);await send(f,'otherTeacher','/classes/'+f.classId,undefined,404);
 await send(f,'student',`/classes/${f.classId}/${id}`,{action:'activate',revision:1,learners:[f.learnerId]},404);await activate(f,id);
 const family=await detail(f,id,'parent');assert.equal(family.recipients.length,1);assert.equal(family.recipients[0].learnerId,f.learnerId);assert.equal(family.assignment.createdBy,undefined);assert.equal(family.assignment.counts,undefined);assert.equal(family.assignment.classId,f.classId);
 await send(f,'parent',`/classes/${f.classId}/${id}`,{action:'start'},403);await send(f,'student',`/classes/${f.classId}/${id}`,{action:'start',expectedUserId:'another'},401);
 f.db.close();
});
test('autosaving is separate from submission, marking snapshots preserve originals and revision history',async()=>{
 const f=await fixture(),id=await draft(f);await activate(f,id);const page=await startAndWrite(f,id);let d=await detail(f,id);assert.equal(d.assignment.counts.submitted,0);assert.equal(d.assignment.counts.outstanding,2);
 await submit(f,id,[{id:page.pid,version:page.version}]);d=await detail(f,id);const row=d.recipients.find(r=>r.learnerId===f.learnerId),attempt=row.attempt,base=`/classes/${f.classId}/${id}/submissions/${f.learnerId}/${attempt}/pages/${page.pid}`;
 assert.equal(d.assignment.counts.submitted,1);const original=await send(f,'student',base);const {seedState,encodeState,decodeState,mergeState}=await import('../src/notebook-sync.mjs');const update=encodeState(seedState({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Teacher annotation'}]}]}));
 await send(f,'student',base,{update},403);const marked=await send(f,'teacher',base,{update});assert.equal((await send(f,'student',base)).page.syncState,original.page.syncState,'draft annotations private');
 await send(f,'teacher',`/classes/${f.classId}/${id}`,{action:'review',learnerId:f.learnerId,attempt,reviewVersion:row.reviewVersion,status:'reviewed',feedback:'Good work.',pageVersions:{[page.pid]:marked.version}});
 assert.equal((await send(f,'parent',base)).page.syncState,marked.syncState);assert.equal((await detail(f,id)).assignment.counts.reviewed,1);
 await submit(f,id,[{id:page.pid,version:page.version}],'student').then(()=>assert.fail('should reject'),err=>assert.match(err.message,/already submitted/));
 d=await detail(f,id);const reviewed=d.recipients.find(r=>r.learnerId===f.learnerId);await send(f,'teacher',`/classes/${f.classId}/${id}`,{action:'review',learnerId:f.learnerId,attempt,reviewVersion:reviewed.reviewVersion,status:'revision',feedback:'Add a quotation.',pageVersions:{[page.pid]:marked.version}});
 await submit(f,id,[{id:page.pid,version:page.version}]);d=await detail(f,id);const revised=d.recipients.find(r=>r.learnerId===f.learnerId);assert.equal(revised.attempts.length,2);assert.equal(revised.attempts[0].events.length,2);assert.equal(d.assignment.counts.submitted,1);assert.equal(d.assignment.counts.reviewed,0);
 const live=await send(f,'student',`/classes/${f.classId}/${id}/work/pages/${page.pid}`);assert.equal(mergeState(decodeState(live.page.syncState),encodeState(new Uint8Array([0,0]))).document.content.some(n=>JSON.stringify(n).includes('Teacher annotation')),false);f.db.close();
});
test('grouped pages count students once; stale pages, stale feedback and CSRF rejected',async()=>{
 const f=await fixture(),id=await draft(f);await activate(f,id);const p=await startAndWrite(f,id);await send(f,'student',`/classes/${f.classId}/${id}`,{action:'submit',pages:[{id:p.pid,version:0}]},409);
 const url=`/classes/${f.classId}/${id}`;const r=await f.assignment('student',url,{requestId:randomUUID(),action:'submit',pages:[{id:p.pid,version:p.version}]},{Origin:'https://evil.invalid'});assert.equal(r.status,403);
 await submit(f,id,[{id:p.pid,version:p.version}]);const d=await detail(f,id),row=d.recipients[0];await send(f,'teacher',url,{action:'review',learnerId:row.learnerId,attempt:row.attempt,reviewVersion:row.reviewVersion,status:'reviewed',pageVersions:{}},409);assert.equal((await detail(f,id)).assignment.counts.reviewed,0);f.db.close();
});
test('idempotent requests and compare-and-swap avoid duplicate assignments and lost updates',async()=>{
 const f=await fixture(),id=randomUUID(),requestId=randomUUID(),body={action:'save',id,requestId,title:'Reading',instructions:'Chapter one',type:'reading'};await send(f,'teacher','/classes/'+f.classId,body);await send(f,'teacher','/classes/'+f.classId,body);assert.equal((await send(f,'teacher','/classes/'+f.classId)).assignments.length,1);
 await send(f,'teacher','/classes/'+f.classId,{...body,requestId:randomUUID()},409);await activate(f,id);const submit={action:'submit',confirmed:true,requestId:randomUUID()};await send(f,'student',`/classes/${f.classId}/${id}`,submit);await send(f,'student',`/classes/${f.classId}/${id}`,submit);assert.equal((await detail(f,id)).recipients[0].attempts.length,1);f.db.close();
});
test('withdrawn learners cannot access snapshots and family never sees classmates',async()=>{
 const f=await fixture(),id=await draft(f);await activate(f,id);const p=await startAndWrite(f,id);await submit(f,id,[{id:p.pid,version:p.version}]);const d=await detail(f,id),r=d.recipients.find(r=>r.learnerId===f.learnerId),base=`/classes/${f.classId}/${id}/submissions/${f.learnerId}/${r.attempt}/pages/${p.pid}`;
 await send(f,'otherStudent',base,undefined,404);await send(f,'otherParent',base,undefined,404);f.db.prepare('DELETE FROM class_students WHERE class_id=? AND learner_id=?').run(f.classId,f.learnerId);await send(f,'student',base,undefined,404);await send(f,'parent',base,undefined,404);assert.equal((await detail(f,id)).assignment.counts.total,1);f.db.close();
});
test('queue is chronological for unmarked students and counts never count notebook pages',async()=>{
 const {assignmentCounts,markingQueue,nextUnmarked}=await import('../dist/assignment-model.mjs');const recipients=[{learnerId:'a',name:'A',status:'submitted',submittedAt:20},{learnerId:'b',name:'B',status:'submitted',submittedAt:10},{learnerId:'c',name:'C',status:'reviewed',submittedAt:1},{learnerId:'d',name:'D',status:'revision',submittedAt:5}];
 assert.deepEqual(markingQueue(recipients).map(r=>r.learnerId),['b','a','c']);assert.equal(nextUnmarked(markingQueue(recipients),0),1);assert.deepEqual(markingQueue(recipients,'outstanding').map(r=>r.learnerId),['d']);assert.deepEqual(assignmentCounts({recipients},recipients.map(r=>({id:r.learnerId}))),{total:4,submitted:3,outstanding:1,inProgress:1,notStarted:0,reviewed:1,unmarked:2});
});
test('teacher lesson choices prefer teaching evidence and explicitly fall back to the timetable',async()=>{
 const f=await fixture();
 try{
  const {defaults}=await import('../dist/course-model.mjs');
  const lessons=[
   {id:'held',title:'Recorded lesson',date:'2026-01-01'},
   {id:'past',title:'Timetable fallback',date:'2026-01-10'},
   {id:'cancelled',title:'Cancelled lesson',date:'2026-01-12',status:'cancelled'},
   {id:'future',title:'Future lesson',date:'2030-01-12'}
  ];
  const course={...defaults('Literature'),timeZone:'Asia/Bangkok',startTime:'14:00',lessonMinutes:60,lessons};
  f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(f.classId,JSON.stringify(course),'teacher');
  const route='/classes/'+f.classId;
  const initial=await send(f,'teacher',route);
  assert.deepEqual(initial.suggestedLesson,{id:'past',confirmed:false});
  assert.deepEqual(initial.lessons.map(l=>[l.id,l.number]),lessons.map((l,i)=>[l.id,i+1]));
  const record=f.db.prepare("INSERT INTO lesson_feedback(class_id,lesson_id,draft,published,updated_by,updated_at) VALUES(?,?,'{}','{}','teacher',0)");
  for(const id of ['held','future','cancelled'])record.run(f.classId,id);
  assert.deepEqual((await send(f,'teacher',route)).suggestedLesson,{id:'held',confirmed:true});
  const family=await send(f,'parent',route);
  assert.equal(family.suggestedLesson,undefined);
  assert.equal(family.lessons,undefined);
 }finally{f.db.close();}
});
test('AI receives only saved lesson content and source quotes must match the unit plan',async()=>{
 const {assignmentPlanningInput,validateSuggestions}=await import('../cloudflare/assignment-suggestions.mjs');const course={title:'Unit',sourceNotes:'PRIVATE',learners:[{name:'Private learner'}],lessons:[{id:'chapter-1',title:'Start',reading:'Read chapter one.',homework:'Explain the change.',privateNotes:'PRIVATE'}]};const input=JSON.stringify(assignmentPlanningInput(course));assert.equal(input.includes('PRIVATE'),false);assert.equal(input.includes('Private learner'),false);
 const item={lesson:1,type:'reading',title:'Reading',instructions:'Read chapter one.',sourceQuote:'Read chapter one.'};assert.equal(validateSuggestions({assignments:[item]},course)[0].lessonId,'chapter-1');assert.throws(()=>validateSuggestions({assignments:[{...item,sourceQuote:'Read chapter six.'}]},course),/ground/);
});
test('next unmarked skips the selected student but handles a returned student leaving the queue',async()=>{const {nextUnmarked}=await import('../dist/assignment-model.mjs');assert.equal(nextUnmarked([{status:'submitted'}],0),-1);assert.equal(nextUnmarked([{status:'submitted'}],-1),0);});
test('multi-page submissions preserve private PDF assets and count as one student',async()=>{
 const f=await fixture(),id=await draft(f);await activate(f,id);const first=await startAndWrite(f,id),pid=randomUUID(),asset=randomUUID();const {seedState}=await import('../src/notebook-sync.mjs');const document={type:'doc',content:[{type:'pdfPrintout',attrs:{assetId:asset,page:0,x:24,y:24,width:595,height:842,originalWidth:595,originalHeight:842,background:true}}]};
 f.db.prepare("INSERT INTO notebook_pages VALUES(?,?,?,?,?,'note',?,?,1,?)").run(f.classId,f.learnerId,pid,'printouts','Evidence PDF',JSON.stringify(document),seedState(document),Date.now());const key=`notebook-pdfs/${f.classId}/${f.learnerId}/${pid}/${asset}.pdf`;await f.env.WORKSHEETS.put(key,'%PDF-test-original');
 await submit(f,id,[{id:first.pid,version:first.version},{id:pid,version:1}]);const d=await detail(f,id),row=d.recipients.find(r=>r.learnerId===f.learnerId);assert.equal(row.attempts[0].pages.length,2);assert.equal(d.assignment.counts.submitted,1);
 await f.env.WORKSHEETS.put(key,'%PDF-source-changed');const route=`/classes/${f.classId}/${id}/submissions/${f.learnerId}/${row.attempt}/pages/${pid}/assets/${asset}`;const pdf=await f.assignment('parent',route);assert.equal(pdf.status,200);assert.equal(await pdf.text(),'%PDF-test-original');assert.equal((await f.assignment('otherStudent',route)).status,404);f.db.close();
});
test('concurrent saves conflict instead of overwriting another teacher assignment',async()=>{const f=await fixture();const route='/classes/'+f.classId,body=()=>({requestId:randomUUID(),id:randomUUID(),action:'save',title:'Draft',instructions:'Read',type:'reading'});const results=await Promise.all([f.assignment('teacher',route,body()),f.assignment('invitedTeacher',route,body())]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal((await send(f,'teacher',route)).assignments.length,1);f.db.close();});
test('AI generation saves dormant drafts, deduplicates lesson suggestions and never sends roster/private notes',async()=>{
 const f=await fixture();f.env.OPENAI_PLANNING_ENABLED='true';f.env.OPENAI_API_KEY='test-only-not-a-real-key';const course={title:'Unit plan',sourceNotes:'PRIVATE-UNIT-NOTES',lessons:[{id:'one',title:'Start',reading:'Read chapter one.',homework:'Explain the change.'}]};f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(f.classId,JSON.stringify(course),'teacher');
 const original=global.fetch;let body;global.fetch=async(url,options)=>{assert.equal(url,'https://api.openai.com/v1/responses');body=JSON.parse(options.body);return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({assignments:[{lesson:1,title:'Read chapter one',instructions:'Read chapter one and prepare a question.',type:'reading',sourceQuote:'Read chapter one.'}]})}]}]});};
 try{await send(f,'teacher','/classes/'+f.classId,{action:'suggest'});assert.equal(body.store,false);assert.equal(body.input.includes('PRIVATE-UNIT-NOTES'),false);assert.equal(body.input.includes(f.learnerId),false);const result=await send(f,'teacher','/classes/'+f.classId);assert.equal(result.assignments.length,1);assert.equal(result.assignments[0].state,'draft');assert.equal(result.assignments[0].dueAt,null);assert.equal((await send(f,'student','/classes/'+f.classId)).assignments.length,0);f.db.prepare('UPDATE ai_planning_limits SET next_at=0').run();await send(f,'teacher','/classes/'+f.classId,{action:'suggest'});assert.equal((await send(f,'teacher','/classes/'+f.classId)).assignments.length,1);}finally{global.fetch=original;f.db.close();}
});
