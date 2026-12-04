const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fixture,origin}=require('./helpers/assignment-fixture.cjs');
const helpers={json:(v,status=200)=>Response.json(v,{status}),fail:(message,status=400,code)=>Response.json({message,code},{status}),readJSON:r=>r.json()};
async function courseFixture(){
 const f=await fixture(),{defaults,generateLessons,validateCourse}=await import('../dist/course-model.mjs');
 const c={...defaults('Recorded course'),weeks:1,startDate:'2026-11-02'};c.lessons=generateLessons(c);f.course=validateCourse(c);
 f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(f.classId,JSON.stringify(f.course),'teacher');
 f.publish=()=>f.db.prepare("INSERT INTO lesson_feedback(class_id,lesson_id,draft,published,updated_by,updated_at) VALUES(?,?,'{}','{}','teacher',0)").run(f.classId,f.course.lessons[0].id||'legacy-1');
 const {handleCourseOverview}=await import('../cloudflare/course-overviews.mjs');
 f.save=course=>handleCourseOverview(new Request(origin+`/api/classes/${f.classId}/overview`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({revision:1,course})}),f.env,f.users.teacher,f.classId,helpers);return f;
}
test('published lesson timezone cannot shift its historical instant; ordinary content edits remain allowed',async()=>{
 const f=await courseFixture();try{
  f.publish();const r=await f.save({...f.course,timeZone:'UTC'});assert.equal(r.status,409);assert.equal((await r.json()).code,'LESSON_ALREADY_REPORTED');
  assert.equal(JSON.parse(f.db.prepare('SELECT content FROM course_overviews').get().content).timeZone,f.course.timeZone);
  assert.equal((await f.save({...f.course,title:'Revised title'})).status,200);
 }finally{f.db.close();}
});
test('atomic course save rejects timezone changes if feedback is published after preliminary validation',async()=>{
 const f=await courseFixture();try{
  const prepare=f.env.DB.prepare.bind(f.env.DB);let published=false;
  f.env.DB.prepare=sql=>{if(!published&&sql.startsWith('UPDATE course_overviews SET content')){published=true;f.publish();}return prepare(sql);};
  assert.equal((await f.save({...f.course,timeZone:'UTC'})).status,409);assert.equal(f.db.prepare('SELECT revision FROM course_overviews').get().revision,1);
 }finally{f.db.close();}
});
test('course timezone can still change before feedback is published',async()=>{const f=await courseFixture();try{assert.equal((await f.save({...f.course,timeZone:'UTC'})).status,200);}finally{f.db.close();}});
function pending(f,{id=randomUUID(),classId=f.classId,createdAt=0,lockUntil=0,provider=null}={}){
 const key=`class-files/${classId}/${id}`;
 f.db.prepare("INSERT INTO class_files(id,class_id,filename,kind,mime,bytes,storage_key,created_by,created_at,ready,lock_until,provider_file_id) VALUES(?,?,?,'resource','text/plain',4,?,'teacher',?,0,?,?)").run(id,classId,'interrupted.txt',key,createdAt,lockUntil,provider);return {id,key};
}
async function upload(f){
 const {handleClassFiles}=await import('../cloudflare/class-files.mjs'),form=new FormData();form.append('file',new File(['New resource'],'new.txt',{type:'text/plain'}));form.append('kind','resource');form.append('aiEnabled','false');form.append('studentDownload','false');
 return handleClassFiles(new Request(origin+'/api/class-files/classes/'+f.classId,{method:'POST',headers:{Origin:origin},body:form}),f.env,f.users.teacher,helpers);
}
test('expired empty reservations no longer invisibly exhaust the class file quota',async()=>{
 const f=await fixture();try{f.env.WORKSHEETS.delete=async key=>f.objects.delete(key);for(let i=0;i<32;i++)pending(f);
  const r=await upload(f);assert.equal(r.status,201,await r.clone().text());assert.equal((await r.json()).files.length,1);assert.equal(f.db.prepare('SELECT count(*) n FROM class_files').get().n,1);
 }finally{f.db.close();}
});
test('recovery keeps interrupted uploaded bytes private and leaves recent, leased and other-class reservations alone',async()=>{
 const f=await fixture();try{
  const saved=pending(f),recent=pending(f,{createdAt:Date.now()}),active=pending(f,{lockUntil:Date.now()+3600000}),other=pending(f,{classId:f.otherClass});
  await f.env.WORKSHEETS.put(saved.key,'work');const {recoverClassFiles}=await import('../cloudflare/class-files.mjs');await recoverClassFiles(f.env,f.classId);
  const row=id=>f.db.prepare('SELECT * FROM class_files WHERE id=?').get(id);
  assert.equal(row(saved.id).ready,1);assert.equal(row(saved.id).student_download,0);assert.equal(row(saved.id).ai_enabled,0);assert.equal(row(saved.id).revision,2);
  for(const p of [recent,active,other])assert.equal(row(p.id).ready,0);assert.ok(f.objects.has(saved.key));
 }finally{f.db.close();}
});
test('provider cleanup failures keep the reservation and provider ID recoverable',async()=>{
 const f=await fixture(),original=global.fetch;try{
  const p=pending(f,{provider:'file-fixture'});global.fetch=async()=>new Response('',{status:503});
  const {recoverClassFiles}=await import('../cloudflare/class-files.mjs');await recoverClassFiles(f.env,f.classId);
  const row=f.db.prepare('SELECT * FROM class_files WHERE id=?').get(p.id);assert.equal(row.provider_file_id,'file-fixture');assert.equal(row.ready,0);assert.equal(row.lock_until,0);
  global.fetch=async()=>new Response(null,{status:204});await recoverClassFiles(f.env,f.classId);assert.equal(f.db.prepare('SELECT id FROM class_files WHERE id=?').get(p.id),undefined);
 }finally{global.fetch=original;f.db.close();}
});
