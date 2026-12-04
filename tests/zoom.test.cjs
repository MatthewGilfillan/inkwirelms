const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
test('past lesson recovery binds its exact instance after missed webhooks and retrieves transcript plus Zoom summary',async()=>{
 const f=await fixture(),original=global.fetch;try{
  scheduleFriday(f,'2026-11-27');await f.credentials();global.fetch=async()=>Response.json({id:'12345678901',host_id:'zoom-host'});assert.equal((await weeklyAutomation(f,{autoQuiz:false})).status,200);
  const calls=[];global.fetch=async url=>{const u=String(url);calls.push(u);
   if(u.includes('/instances?'))return Response.json({meetings:[{uuid:'nov27',start_time:'2026-11-27T09:45:00Z'},{uuid:'nov28',start_time:'2026-11-28T09:45:00Z'}]});
   if(u==='https://api.zoom.us/v2/past_meetings/nov27')return Response.json({uuid:'nov27',id:'12345678901',host_id:'zoom-host',start_time:'2026-11-27T09:45:00Z'});
   if(u.endsWith('/nov27/recordings'))return new Response('',{status:404});
   if(u.endsWith('/nov27/transcript'))return Response.json({meeting_id:'nov27',host_id:'zoom-host',account_id:'zoom-account',can_download:true,download_url:'https://zoom.us/rec/transcript/nov27'});
   if(u==='https://zoom.us/rec/transcript/nov27')return new Response('Teacher: We discussed character choices using evidence from the text.');
   if(u.endsWith('/nov27/meeting_summary'))return Response.json({meeting_uuid:'nov27',meeting_id:'12345678901',meeting_host_id:'zoom-host',summary_content:'We used textual evidence to explain character choices.'});
   throw Error('Unexpected test request '+u);
  };
  const result=await f.meeting('teacher',{action:'save-transcript',revision:0,importSummary:true});assert.equal(result.summaryStatus,'ready');assert.match(result.transcript.filename,/2026-11-27/);
  const row=f.db.prepare('SELECT * FROM zoom_lessons').get();assert.equal(row.meeting_uuid,'nov27');assert.equal(row.meeting_state,'ended');assert.equal(row.recap_status,'ready');assert.match(row.recap_summary,/textual evidence/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,0);assert.equal(f.db.prepare('SELECT student_download FROM class_files').get().student_download,0);assert.ok(calls.every(u=>!u.includes('/nov28/')));
  await f.meeting('student',{action:'save-transcript',revision:row.revision},403);
 }finally{global.fetch=original;f.db.close();}
});
test('past transcript recovery rejects wrong dates, ambiguous instances, wrong hosts and missing scopes',async()=>{
 for(const mode of ['wrong-date','ambiguous','wrong-host','scope']){
  const f=await fixture(),original=global.fetch;try{
   scheduleFriday(f,'2026-11-27');await f.credentials();global.fetch=async()=>Response.json({id:'12345678901',host_id:'zoom-host'});await weeklyAutomation(f,{autoQuiz:false});
   global.fetch=async url=>{
    if(String(url).includes('/instances?'))return mode==='scope'?new Response('',{status:403}):Response.json({meetings:mode==='wrong-date'?[{uuid:'next-day',start_time:'2026-11-28T09:45:00Z'}]:mode==='ambiguous'?[{uuid:'one',start_time:'2026-11-27T09:45:00Z'},{uuid:'two',start_time:'2026-11-27T10:00:00Z'}]:[{uuid:'one',start_time:'2026-11-27T09:45:00Z'}]});
    return Response.json({uuid:'one',id:'12345678901',host_id:'another-host',start_time:'2026-11-27T09:45:00Z'});
   };
   const result=await f.meeting('teacher',{action:'save-transcript',revision:0},409);assert.match(result.message,mode==='scope'?/permission/:mode==='wrong-date'?/No completed/:mode==='ambiguous'?/More than one/:/different meeting or host/);
   assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,0);assert.equal(f.db.prepare('SELECT count(*) n FROM class_files').get().n,0);
  }finally{global.fetch=original;f.db.close();}
 }
});
test('a Zoom summary must match the exact host and occurrence before it can be used',async()=>{
 const f=await fixture(),original=global.fetch;try{
  await f.credentials();const {fetchZoomSummary}=await import('../cloudflare/zoom-transcripts.mjs');
  global.fetch=async()=>Response.json({meeting_uuid:'different',meeting_host_id:'zoom-host',meeting_id:'12345678901',summary_content:'Wrong class summary'});
  await assert.rejects(()=>fetchZoomSummary(f.env,{connection_user_id:'teacher',meeting_uuid:'wanted',meeting_id:'12345678901',zoom_user_id:'zoom-host'}),/instance mismatch/);
 }finally{global.fetch=original;f.db.close();}
});

test('reconnecting resumes the backed-off recap for the taught occurrence once', async () => {
 for (const goal of ['', 'Compare the narrator and the protagonist.']) {
  const f = await fixture(), original = global.fetch;
  try {
   scheduleFriday(f);
   f.course.lessons.push({...f.course.lessons[0], id:'saturday', date:'2030-01-05', goal});
   f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course), f.classId);
   await f.credentials();
   global.fetch = async () => Response.json({id:'12345678901', host_id:'zoom-host'});
   assert.equal((await weeklyAutomation(f, {weekday:5, autoQuiz:false})).status, 200);
   assert.equal((await weeklyAutomation(f, {weekday:6, autoQuiz:false})).status, 200);

   Object.assign(f.env, {OPENAI_PLANNING_ENABLED:'true', OPENAI_API_KEY:'fixture'});
   const saturday = {uuid:'saturday-occurrence', start_time:'2030-01-05T09:45:00Z'};
   await f.webhook('meeting.started', saturday);
   await f.env.WORKSHEETS.put(`lesson-sessions/${f.classId}/saturday.json`, JSON.stringify({phase:'ended'}));
   await f.webhook('meeting.ended', saturday);
   await f.webhook('recording.transcript_completed', saturday);
   global.fetch = async () => new Response('', {status:404});
   await f.events.processZoomRecaps(f.env);
   const job = () => f.db.prepare('SELECT status,attempts,available_at FROM zoom_recap_jobs').get();
   assert.equal(job().attempts, 1);
   assert.equal(job().status, 'pending');
   assert.ok(job().available_at > Date.now());
   f.path = `/api/zoom/classes/${f.classId}/lessons/saturday`;
   assert.equal((await f.meeting()).meeting.recapStatus, 'waiting');

   global.fetch = async url => {
    assert.equal(String(url), 'https://zoom.us/oauth/revoke');
    return new Response(null, {status:204});
   };
   await f.connection('teacher', {action:'disconnect'});
   assert.equal((await f.meeting()).meeting.zoomDisconnected, true);
   f.db.prepare('UPDATE zoom_recap_jobs SET available_at=0').run();
   await f.events.processZoomRecaps(f.env);
   assert.equal(job().attempts, 1, 'disconnection should not spend a retry');
   f.db.prepare('UPDATE zoom_recap_jobs SET available_at=?').run(Date.now()+3600000);

   const auth = await (await f.connection('teacher', {action:'connect'})).json();
   const state = new URL(auth.url).searchParams.get('state');
   let aiCalls = 0;
   const spokenGoal = 'support inferences with evidence from the text';
   global.fetch = async url => {
    switch (String(url)) {
     case 'https://zoom.us/oauth/token':
      return Response.json({access_token:'fixture', refresh_token:'fixture', expires_in:3600});
     case 'https://api.zoom.us/v2/users/me':
      return Response.json({id:'zoom-host', account_id:'zoom-account'});
     case 'https://api.zoom.us/v2/meetings/saturday-occurrence/recordings':
      return Response.json({uuid:saturday.uuid, host_id:'zoom-host', recording_files:[
       {recording_type:'audio_transcript', status:'completed', download_url:'https://zoom.us/rec/download/saturday'}
      ]});
     case 'https://zoom.us/rec/download/saturday':
      return new Response('WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nTeacher: Our goal is to '+spokenGoal+'.');
     case 'https://api.openai.com/v1/responses':
      aiCalls++;
      return Response.json({status:'completed', model:'test', output:[{type:'message', content:[
       {type:'output_text', text:JSON.stringify({summary:'We used evidence to explain our inferences.', homework:null, students:[], learningGoals:[{text:spokenGoal,evidence:spokenGoal}]})}
      ]}]});
     default:
      throw Error('Unexpected fixture request: '+url);
    }
   };
   await f.connection('teacher', undefined, 303, '/api/zoom/callback?'+new URLSearchParams({state, code:'fixture'}));
   assert.equal((await f.meeting()).meeting.zoomDisconnected, false);
   assert.ok(job().available_at <= Date.now(), 'reconnection should make the job immediately eligible');
   await f.events.processZoomRecaps(f.env);
   await f.webhook('recording.transcript_completed', saturday);
   await f.events.processZoomRecaps(f.env);

   const recap = (await f.meeting('student')).meeting;
   assert.equal(recap.recapStatus, 'ready');
   assert.match(recap.recapSummary, /evidence/);
   assert.equal(recap.learningGoals, goal ? '' : spokenGoal);
   assert.equal(aiCalls, 1);
   assert.equal(job().status, 'done');
   assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n, 1);
   const course = JSON.parse(f.db.prepare('SELECT content FROM course_overviews WHERE class_id=?').get(f.classId).content);
   assert.equal(course.lessons.find(lesson => lesson.id==='saturday').goal, goal);
   f.path = `/api/zoom/classes/${f.classId}/lessons/lesson-one`;
   assert.ok(!(await f.meeting('student')).meeting.recapSummary);
  } finally {
   global.fetch = original;
   f.db.close();
  }
 }
});
const {fixture:base,origin}=require('./helpers/assignment-fixture.cjs');
const helpers={readJSON:async(r,max)=>{const text=await r.text();if(text.length>max)throw Error('Too large');return JSON.parse(text);},json:(v,s=200)=>Response.json(v,{status:s}),fail:(message,s=400)=>Response.json({message},{status:s})};
async function fixture(){
 const f=await base(),connection=await import('../cloudflare/zoom-connection.mjs'),meetings=await import('../cloudflare/zoom-meetings.mjs'),events=await import('../cloudflare/zoom-events.mjs');Object.assign(f.env,{ZOOM_ENABLED:'true',ZOOM_CLIENT_ID:'client',ZOOM_CLIENT_SECRET:'client-secret',ZOOM_TOKEN_KEY:'ab'.repeat(32),ZOOM_WEBHOOK_SECRET:'webhook-secret'});
 const {defaults,generateLessons}=await import('../dist/course-model.mjs');f.course={...defaults('Reading'),weeks:1,startDate:'2030-01-07'};f.course.lessons=generateLessons(f.course);f.course.lessons[0].id='lesson-one';f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(f.classId,JSON.stringify(f.course),'teacher');
 f.path=`/api/zoom/classes/${f.classId}/lessons/lesson-one`;f.req=(path,body,headers={})=>new Request(origin+path,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 f.meeting=async(who='teacher',body,status=200,headers={})=>{const response=await meetings.handleZoomMeetings(f.req(f.path,body&&{expectedUserId:f.users[who].id,revision:0,...body},headers),f.env,f.users[who],helpers),value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value;};
 f.connection=async(who='teacher',body,status=200,path='/api/zoom/connection')=>{const response=await connection.handleZoomConnection(f.req(path,body&&{expectedUserId:f.users[who].id,...body}),f.env,f.users[who],helpers);assert.equal(response.status,status,await response.clone().text());return response;};
 f.credentials=async(expiresAt=Date.now()+3600000)=>{const credentials=await connection.encryptZoomTokens(f.env,'teacher',{accessToken:'access-secret',refreshToken:'refresh-secret',expiresAt});f.db.prepare('INSERT INTO zoom_connections(user_id,zoom_user_id,account_id,display_name,credentials) VALUES(?,?,?,?,?)').run('teacher','zoom-host','zoom-account','Ms Test',credentials);};
 f.create=async(autoRecap=true)=>{await f.credentials();const original=global.fetch;global.fetch=async(url)=>{assert.equal(String(url),'https://api.zoom.us/v2/users/me/meetings');return Response.json({id:12345678901,uuid:'exact-instance',host_id:'zoom-host',join_url:'https://us02web.zoom.us/j/12345678901?pwd=join-token',password:'abc123',start_url:'https://zoom.us/s/12345678901?zak=HOST_SECRET'});};try{return await f.meeting('teacher',{action:'create',autoRecap});}finally{global.fetch=original;}};
 f.webhook=async(event,object={},extra={},signatureOverride)=>{const body={event,event_ts:Date.now(),payload:{account_id:'zoom-account',object:{id:'12345678901',uuid:'exact-instance',host_id:'zoom-host',...object},...extra}},raw=JSON.stringify(body),ts=String(Math.floor(Date.now()/1000)),sig='v0='+await events.zoomHMAC(f.env.ZOOM_WEBHOOK_SECRET,`v0:${ts}:${raw}`);return events.handleZoomWebhook(new Request(origin+'/api/zoom/webhook',{method:'POST',headers:{'x-zm-request-timestamp':ts,'x-zm-signature':signatureOverride||sig},body:raw}),f.env);};
 f.events=events;return f;
}
test('manual meeting setup validates participant links and isolates classes and families',async()=>{const f=await fixture();try{
 await f.meeting('student',{action:'save',meetingId:'12345678901'},403);await f.meeting('otherTeacher',undefined,404);await f.meeting('otherParent',undefined,404);
 for(const joinURL of ['https://zoom.us.evil.test/j/12345678901','javascript:alert(1)','https://zoom.us/s/12345678901?zak=host','https://user:pass@zoom.us/j/12345678901'])await f.meeting('teacher',{action:'save',joinURL},400);
 await f.meeting('teacher',{action:'save',joinURL:'https://zoom.us/j/12345678901',meetingId:'98765432100'},400);
 const saved=await f.meeting('teacher',{action:'save',meetingId:'123 4567 8901',passcode:'secret'});assert.equal(saved.meeting.meetingId,'12345678901');assert.equal((await f.meeting('student')).meeting.passcode,'secret');assert.equal((await f.meeting('parent')).meeting.recapDraft,undefined);
 await f.meeting('teacher',{action:'save',meetingId:'12345678901'},409);await f.meeting('teacher',{action:'save',revision:1,meetingId:'12345678901'},403,{Origin:'https://evil.test'});
}finally{f.db.close();}});
test('OAuth state is one-use, bound to the signed-in teacher, and credentials stay encrypted',async()=>{const f=await fixture(),original=global.fetch;try{
 const result=await (await f.connection('teacher',{action:'connect'})).json(),url=new URL(result.url),state=url.searchParams.get('state');assert.equal(url.origin,'https://zoom.us');assert.ok(state);assert.notEqual(f.db.prepare('SELECT state_hash FROM zoom_oauth_states').get().state_hash,state);
 const callback='/api/zoom/callback?'+new URLSearchParams({state,code:'valid-code'});await f.connection('otherTeacher',undefined,400,callback);
 global.fetch=async(url,options)=>{assert.equal(options.redirect,'manual');return String(url).includes('/oauth/token')?Response.json({access_token:'access-secret',refresh_token:'refresh-secret',expires_in:3600}):Response.json({id:'zoom-host',account_id:'zoom-account',display_name:'Ms Test'});};
 await f.connection('teacher',undefined,303,callback);await f.connection('teacher',undefined,400,callback);
 const row=f.db.prepare('SELECT * FROM zoom_connections').get();assert.ok(!row.credentials.includes('access-secret'));assert.ok(!row.credentials.includes('refresh-secret'));const status=await (await f.connection()).json();assert.equal(status.connected,true);assert.equal(status.credentials,undefined);await f.connection('student',undefined,403);
}finally{global.fetch=original;f.db.close();}});
test('expired OAuth state and account switches cannot attach a Zoom account',async()=>{const f=await fixture();try{
 const result=await (await f.connection('teacher',{action:'connect'})).json(),state=new URL(result.url).searchParams.get('state');f.db.prepare('UPDATE zoom_oauth_states SET expires_at=0').run();await f.connection('teacher',undefined,400,'/api/zoom/callback?'+new URLSearchParams({state,code:'code'}));await f.connection('teacher',{action:'connect',expectedUserId:'otherTeacher'},401);
}finally{f.db.close();}});
test('Zoom OAuth and API requests reject redirects without forwarding credentials',async()=>{const f=await fixture(),original=global.fetch;try{
 const {zoomTokenExchange,zoomAPI}=await import('../cloudflare/zoom-connection.mjs');const calls=[];
 const redirect=async(url,options)=>{assert.equal(options.redirect,'manual');calls.push(String(url));return new Response(null,{status:302,headers:{Location:'https://untrusted.test/collect'}});};
 global.fetch=redirect;await assert.rejects(()=>zoomTokenExchange(f.env,{grant_type:'authorization_code',code:'test-code'}),/authorization could not complete/);assert.deepEqual(calls,['https://zoom.us/oauth/token']);
 calls.length=0;const result=await (await f.connection('teacher',{action:'connect'})).json(),state=new URL(result.url).searchParams.get('state');
 global.fetch=async(url,options)=>{assert.equal(options.redirect,'manual');if(String(url).endsWith('/oauth/token')){calls.push(String(url));return Response.json({access_token:'access-secret',refresh_token:'refresh-secret',expires_in:3600});}return redirect(url,options);};
 await f.connection('teacher',undefined,502,'/api/zoom/callback?'+new URLSearchParams({state,code:'test-code'}));assert.deepEqual(calls,['https://zoom.us/oauth/token','https://api.zoom.us/v2/users/me']);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM zoom_connections').get().n,0);
 await f.credentials();global.fetch=redirect;calls.length=0;await assert.rejects(()=>zoomAPI(f.env,'teacher','/meetings/12345678901'),/could not complete/);assert.deepEqual(calls,['https://api.zoom.us/v2/meetings/12345678901']);
 calls.length=0;await f.connection('teacher',{action:'disconnect'},502);assert.deepEqual(calls,['https://zoom.us/oauth/revoke']);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM zoom_connections').get().n,1,'A failed revocation must not silently delete the connection');
}finally{global.fetch=original;f.db.close();}});
test('refresh tokens rotate once and simultaneous refresh requests cannot race',async()=>{const f=await fixture(),original=global.fetch;try{
 await f.credentials(0);let count=0,release;global.fetch=async()=>{count++;await new Promise(r=>release=r);return Response.json({access_token:'new-access',refresh_token:'new-refresh',expires_in:3600});};const {zoomAccessToken}=await import('../cloudflare/zoom-connection.mjs'),first=zoomAccessToken(f.env,'teacher');while(!release)await new Promise(r=>setTimeout(r,1));await assert.rejects(()=>zoomAccessToken(f.env,'teacher'),/refreshing/);release();assert.equal(await first,'new-access');assert.equal(await zoomAccessToken(f.env,'teacher'),'new-access');assert.equal(count,1);
}finally{global.fetch=original;f.db.close();}});
test('creating a meeting uses lesson timing and returns no host URL or tokens',async()=>{const f=await fixture();try{
 const result=await f.create();assert.equal(result.meeting.managed,true);assert.equal(result.meeting.autoRecap,true);assert.ok(!JSON.stringify(result).includes('HOST_SECRET'));await f.meeting('teacher',{action:'create',revision:2},409);
 const {handleLessonFeedback}=await import('../cloudflare/lesson-feedback.mjs'),response=await handleLessonFeedback(f.req(`/api/lesson-feedback/classes/${f.classId}/overview`),f.env,f.users.student,helpers),timeline=await response.json();assert.equal(timeline.course.lessons[0].zoom.meetingId,'12345678901');assert.ok(!JSON.stringify(timeline).includes('access-secret'));assert.ok(!JSON.stringify(timeline).includes('connection_user_id'));
}finally{f.db.close();}});
test('signed webhooks bind the exact host, account and occurrence and enqueue once',async()=>{const f=await fixture();try{
 await f.create();assert.equal((await f.webhook('meeting.started',{}, {},'v0=bad')).status,401);await f.webhook('recording.transcript_completed',{uuid:'other-instance'});await f.webhook('recording.transcript_completed',{host_id:'other-host'});assert.equal(f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,0);
 await f.webhook('recording.transcript_completed');await f.webhook('recording.transcript_completed');assert.equal(f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,1);
 await f.webhook('meeting.ended');await f.webhook('meeting.started');assert.equal((await f.meeting()).meeting.state,'ended');
 const challenge=await f.webhook('endpoint.url_validation',{}, {plainToken:'challenge'});assert.deepEqual(await challenge.json(),{plainToken:'challenge',encryptedToken:await f.events.zoomHMAC(f.env.ZOOM_WEBHOOK_SECRET,'challenge')});
}finally{f.db.close();}});
test('End lesson can end the connected Zoom meeting while preserving explicit lesson state',async()=>{const f=await fixture(),original=global.fetch;try{
 await f.create(false);const {handleLessonSessions}=await import('../cloudflare/lesson-sessions.mjs');const call=body=>handleLessonSessions(f.req(`/api/lesson-sessions/classes/${f.classId}/lessons/lesson-one`,{expectedUserId:'teacher',requestId:randomUUID(),...body}),f.env,f.users.teacher);await call({action:'start',revision:0});let ended=0;global.fetch=async(url,options)=>{if(String(url).endsWith('/status')){assert.equal(options.method,'PUT');assert.deepEqual(JSON.parse(options.body),{action:'end'});ended++;return new Response(null,{status:204});}return Response.json({uuid:'exact-instance',status:'started'});};const response=await call({action:'end',revision:1,endZoom:true});assert.equal(response.status,200);assert.equal((await response.json()).session.phase,'ended');assert.equal(ended,1);
}finally{global.fetch=original;f.db.close();}});
test('automatic recap after Zoom finishes publishes a summary and supported goals without changing grades or homework',async()=>{const f=await fixture(),original=global.fetch;try{
 f.course.lessons[0].goal='';f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course),f.classId);
 await f.create();await f.webhook('recording.transcript_completed');Object.assign(f.env,{OPENAI_PLANNING_ENABLED:'true',OPENAI_API_KEY:'fake-key'});let aiCalls=0;global.fetch=async(url)=>{
  if(String(url).includes('/recordings'))return Response.json({uuid:'exact-instance',recording_files:[{recording_type:'audio_transcript',status:'completed',download_url:'https://zoom.us/rec/download/transcript'}]});
  if(String(url).includes('/rec/download/'))return new Response('WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nTeacher: Which line helps us explain why the character leaves?');
  if(String(url).includes('api.openai.com')){aiCalls++;return Response.json({status:'completed',model:'test',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({summary:'**Class learning**\nWe discussed character actions and textual evidence.',homework:null,students:[],learningGoals:[{text:"explain character actions using textual evidence",evidence:"Which line helps us explain why the character leaves?"},{text:"invented learning goal",evidence:"This excerpt does not occur in the transcript."}]})}]}]});}throw Error('Unexpected URL '+url);
 };await f.events.processZoomRecaps(f.env);assert.equal((await f.meeting('student')).meeting.recapStatus,'ready');assert.equal((await f.meeting('student')).meeting.learningGoals,'explain character actions using textual evidence');assert.match((await f.meeting('student')).meeting.recapSummary,/textual evidence/);assert.equal(f.db.prepare('SELECT count(*) AS n FROM lesson_feedback').get().n,0);assert.equal(f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,'done');await f.events.processZoomRecaps(f.env);assert.equal(aiCalls,1);assert.equal(f.db.prepare('SELECT count(*) n FROM class_files WHERE transcript_lesson_id IS NOT NULL AND student_download=0 AND ai_enabled=0').get().n,1);assert.ok([...f.objects.values()].some(v=>new TextDecoder().decode(v.bytes).includes('Teacher:')));
 }finally{global.fetch=original;f.db.close();}});
test('teachers can correct recaps and disable future AI processing without losing the saved result',async()=>{const f=await fixture();try{
 await f.create();f.db.prepare("UPDATE zoom_lessons SET recap_status='ready',recap_summary='Initial AI recap' WHERE class_id=?").run(f.classId);await f.meeting('student',{action:'correct-recap',revision:2,summary:'Changed'},403);const corrected=await f.meeting('teacher',{action:'correct-recap',revision:2,summary:'Teacher checked: '.repeat(500)});assert.ok(corrected.meeting.recapSummary.length>6000);await f.meeting('teacher',{action:'recap-setting',revision:corrected.meeting.revision,autoRecap:false});const result=(await f.meeting('student')).meeting;assert.equal(result.autoRecap,false);assert.equal(result.recapSummary,corrected.meeting.recapSummary);await f.webhook('recording.transcript_completed');assert.equal(f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,0);
}finally{f.db.close();}});
test('recap downloads reject an untrusted transcript URL and stay retryable',async()=>{const f=await fixture(),original=global.fetch;try{
 await f.create();await f.webhook('recording.transcript_completed');Object.assign(f.env,{OPENAI_PLANNING_ENABLED:'true',OPENAI_API_KEY:'fake'});await f.env.WORKSHEETS.put(`lesson-sessions/${f.classId}/lesson-one.json`,JSON.stringify({phase:'ended'}));let requests=0;global.fetch=async()=>{requests++;return Response.json({uuid:'exact-instance',recording_files:[{recording_type:'audio_transcript',status:'completed',download_url:'https://evil.test/transcript'}]});};await f.events.processZoomRecaps(f.env);assert.equal(requests,1);assert.equal(f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,'pending');assert.equal((await f.meeting()).meeting.recapSummary,'');
}finally{global.fetch=original;f.db.close();}});
test('a trusted Zoom transcript URL cannot redirect a bearer token to another host',async()=>{const f=await fixture(),original=global.fetch;try{
 await f.create();await f.webhook('recording.transcript_completed');Object.assign(f.env,{OPENAI_PLANNING_ENABLED:'true',OPENAI_API_KEY:'fake'});await f.env.WORKSHEETS.put(`lesson-sessions/${f.classId}/lesson-one.json`,JSON.stringify({phase:'ended'}));const requests=[];
 global.fetch=async(url,options)=>{assert.equal(options.redirect,'manual');requests.push(String(url));if(String(url).includes('/recordings'))return Response.json({uuid:'exact-instance',recording_files:[{recording_type:'audio_transcript',status:'completed',download_url:'https://zoom.us/rec/download/transcript'}]});return new Response(null,{status:302,headers:{Location:'https://untrusted.test/transcript'}});};
 await f.events.processZoomRecaps(f.env);assert.deepEqual(requests,['https://api.zoom.us/v2/meetings/exact-instance/recordings','https://zoom.us/rec/download/transcript']);assert.equal(f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,'pending');assert.equal((await f.meeting()).meeting.recapSummary,'');
}finally{global.fetch=original;f.db.close();}});
test('weekly Zoom meetings follow scheduled weekdays, respect overrides and isolate classes',async()=>{const f=await fixture();try{
 const {handleWeeklyZoom}=await import('../cloudflare/zoom-weekly.mjs'),{zoomLessonMap}=await import('../cloudflare/zoom-meetings.mjs');const path=`/api/zoom/classes/${f.classId}/weekly`;
 async function weekly(who,body,status=200){const response=await handleWeeklyZoom(f.req(path,body&&{expectedUserId:f.users[who].id,revision:0,...body}),f.env,f.users[who],helpers),value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value;}
 await weekly('student',undefined,403);await weekly('otherTeacher',undefined,404);await weekly('teacher',{action:'save',weekday:7,meetingId:'12345678901'},400);await weekly('teacher',{action:'save',weekday:5,meetingId:'12345678901',passcode:'fri'});await weekly('teacher',{action:'save',weekday:6,meetingId:'98765432100',passcode:'sat'});await weekly('teacher',{action:'save',weekday:5,meetingId:'12345678901'},409);
 const lessons=[{id:'fri',date:'2030-01-04'},{id:'sat',date:'2030-01-05'},{id:'none',date:'2030-01-06'},{id:'cancelled',date:'2030-01-04',status:'cancelled'},{id:'no-date',date:''}];let map=await zoomLessonMap(f.env,f.classId,false,lessons);assert.equal(map.get('fri').passcode,'fri');assert.equal(map.get('sat').passcode,'sat');assert.equal(map.has('cancelled'),false);assert.equal(map.has('none'),false);assert.equal(map.has('no-date'),false);
 lessons[0].date='2030-01-05';map=await zoomLessonMap(f.env,f.classId,false,lessons);assert.equal(map.get('fri').passcode,'sat','A lesson moved to Saturday follows the Saturday meeting');assert.equal((await zoomLessonMap(f.env,f.otherClass,false,lessons)).size,0);
 f.db.prepare('INSERT INTO zoom_lessons(class_id,lesson_id,meeting_id,join_url,passcode,updated_by,updated_at) VALUES(?,?,?,?,?,?,0)').run(f.classId,'sat','11111111111','https://zoom.us/j/11111111111','override','teacher');map=await zoomLessonMap(f.env,f.classId,false,lessons);assert.equal(map.get('sat').passcode,'override');assert.equal(map.get('sat').inherited,undefined);
 await weekly('teacher',{action:'remove',weekday:5,revision:1});assert.equal((await weekly('teacher')).meetings.length,1);
}finally{f.db.close();}});

async function weeklyAutomation(f,{weekday=5,autoQuiz=true}={}){
 const {handleWeeklyZoom}=await import('../cloudflare/zoom-weekly.mjs');
 return handleWeeklyZoom(f.req(`/api/zoom/classes/${f.classId}/weekly`,{expectedUserId:'teacher',action:'save',revision:0,weekday,meetingId:'12345678901',autoRecap:true,autoQuiz}),f.env,f.users.teacher,helpers);
}
function scheduleFriday(f,date='2030-01-04'){
 f.course.timeZone='Asia/Shanghai';f.course.lessons=[{...f.course.lessons[0],date,startTime:'17:45',lessonMinutes:60}];
 f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course),f.classId);
}
test('weekly automation verifies the connected host before opting a recurring meeting in',async()=>{
 const f=await fixture(),original=global.fetch;try{
  assert.equal((await weeklyAutomation(f)).status,409);await f.credentials();
  global.fetch=async()=>Response.json({id:'12345678901',host_id:'someone-else'});assert.equal((await weeklyAutomation(f)).status,409);
  global.fetch=async()=>Response.json({id:'12345678901',host_id:'zoom-host'});const response=await weeklyAutomation(f);assert.equal(response.status,200);const value=await response.json();assert.equal(value.meetings[0].autoQuiz,true);assert.equal(value.meetings[0].autoRecap,true);assert.ok(!JSON.stringify(value).includes('connection_user_id'));
 }finally{global.fetch=original;f.db.close();}
});
test('recurring webhooks bind distinct instances to the correct class timezone without marking lessons taught',async()=>{
 const f=await fixture(),original=global.fetch;try{
  scheduleFriday(f);f.course.lessons.push({...f.course.lessons[0],id:'next-friday',date:'2030-01-11'});f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course),f.classId);
  await f.credentials();global.fetch=async()=>Response.json({id:'12345678901',host_id:'zoom-host'});await weeklyAutomation(f);
  await f.webhook('meeting.started',{uuid:'jan4',start_time:'2030-01-04T09:45:00Z'}, {account_id:'wrong-account'});assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,0);
  await f.webhook('meeting.started',{uuid:'jan4',start_time:'2030-01-04T09:45:00Z'});await f.webhook('meeting.ended',{uuid:'jan4',start_time:'2030-01-04T09:45:00Z'});
  await f.webhook('meeting.started',{uuid:'jan11',start_time:'2030-01-11T09:45:00Z'});
  const rows=f.db.prepare('SELECT lesson_id,meeting_uuid,meeting_state FROM zoom_lessons ORDER BY lesson_id').all();assert.deepEqual(rows.map(r=>({...r})),[{lesson_id:'lesson-one',meeting_uuid:'jan4',meeting_state:'ended'},{lesson_id:'next-friday',meeting_uuid:'jan11',meeting_state:'live'}]);
  assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_recap_jobs').get().n,1);assert.equal(f.objects.has(`lesson-sessions/${f.classId}/lesson-one.json`),false);
  await f.webhook('meeting.started',{uuid:'jan4-late',start_time:'2030-01-04T09:45:00Z'});assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,2);
 }finally{global.fetch=original;f.db.close();}
});
test('unclear recurring times and explicit overrides do not receive another lesson’s transcript',async()=>{
 const f=await fixture(),original=global.fetch;try{
  scheduleFriday(f);await f.credentials();global.fetch=async()=>Response.json({id:'12345678901',host_id:'zoom-host'});await weeklyAutomation(f);
  for(const start_time of [undefined,'invalid','2030-01-04T21:45:00Z'])await f.webhook('meeting.started',{uuid:'unmatched',start_time});assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,0);
  f.course.lessons.push({...f.course.lessons[0],id:'ambiguous'});f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course),f.classId);
  await f.webhook('meeting.started',{uuid:'unclear',start_time:'2030-01-04T09:45:00Z'});assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_lessons').get().n,0);
  f.course.lessons.pop();f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course),f.classId);await f.meeting('teacher',{action:'save',meetingId:'98765432100'});
  await f.webhook('meeting.started',{uuid:'overridden',start_time:'2030-01-04T09:45:00Z'});assert.equal(f.db.prepare('SELECT meeting_id FROM zoom_lessons').get().meeting_id,'98765432100');assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_recap_jobs').get().n,0);
 }finally{global.fetch=original;f.db.close();}
});
test('retained transcript events use their own payload fields and revive a late failed job once',async()=>{
 const f=await fixture(),original=global.fetch;try{
  scheduleFriday(f);await f.credentials();global.fetch=async()=>Response.json({id:'12345678901',host_id:'zoom-host'});await weeklyAutomation(f);
  const object={meeting_id:12345678901,meeting_uuid:'retained-occurrence',meeting_start_time:'2030-01-04T09:45:00Z',attach_type:'durable_transcript'};
  await f.webhook('meeting.aic_transcript_completed',object);assert.equal(f.db.prepare('SELECT meeting_uuid FROM zoom_lessons').get().meeting_uuid,'retained-occurrence');
  f.db.prepare("UPDATE zoom_recap_jobs SET status='failed',attempts=12").run();await f.webhook('meeting.aic_transcript_completed',object);assert.equal(f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,'pending');
  f.db.prepare("UPDATE zoom_recap_jobs SET status='done'").run();await f.webhook('meeting.aic_transcript_completed',object);assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_recap_jobs').get().n,1);assert.equal(f.db.prepare('SELECT status FROM zoom_recap_jobs').get().status,'done');
 }finally{global.fetch=original;f.db.close();}
});
const generatedQuiz={quiz:{title:'Reading recap',reflectionPrompt:'',questions:[{prompt:'What makes an inference convincing?',options:['Evidence from the text','A guess with no support'],correctIndex:0,explanation:'Textual evidence supports an inference.'}]},reviewNotes:'Check against the class text.',sources:['Transcript: discussion of supporting an inference with evidence.']};
async function quizPipeline(f){
 f.course.lessons.push({...f.course.lessons[0],id:'lesson-two',date:'2030-01-14'});f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course),f.classId);
 await f.create();f.db.prepare("UPDATE zoom_lessons SET auto_quiz=1,quiz_status='waiting'").run();await f.webhook('recording.transcript_completed');Object.assign(f.env,{OPENAI_PLANNING_ENABLED:'true',OPENAI_API_KEY:'fake-key'});await f.env.WORKSHEETS.put(`lesson-sessions/${f.classId}/lesson-one.json`,JSON.stringify({phase:'ended'}));
}
function pipelineFetch(onAI=()=>{}){return async(url,options)=>{
 const value=String(url);if(!value.includes('api.openai.com'))assert.equal(options.redirect,'manual');
 if(value.endsWith('/recordings'))return Response.json({uuid:'exact-instance',recording_files:[{recording_type:'audio_transcript',status:'completed',download_url:'https://zoom.us/rec/download/transcript'}]});
 if(value.includes('/rec/download/'))return new Response('WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nTeacher: We supported our inferences with evidence from the text.');
 if(value.includes('api.openai.com')){await onAI(options);return Response.json({status:'completed',model:'test',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({summary:'We practised supporting inferences with textual evidence.',homework:null,students:[],nextQuiz:generatedQuiz})}]}]});}throw Error('Unexpected URL '+url);
};}
test('automatic quiz is saved privately for the next scheduled lesson and replay cannot replace it',async()=>{
 const f=await fixture(),original=global.fetch;try{
  await quizPipeline(f);let count=0;global.fetch=pipelineFetch(()=>count++);await f.events.processZoomRecaps(f.env);
  const draft=f.db.prepare('SELECT * FROM quiz_drafts').get();assert.equal(draft.lesson_id,'lesson-two');assert.equal(JSON.parse(draft.content).quiz.title,'Reading recap');assert.equal(f.db.prepare('SELECT count(*) n FROM lesson_quizzes').get().n,0);
  assert.equal((await f.meeting()).meeting.quizStatus,'draft_ready');assert.equal((await f.meeting('student')).meeting.quizStatus,undefined);assert.equal((await f.meeting('parent')).meeting.autoQuiz,undefined);
  await f.webhook('recording.transcript_completed');await f.events.processZoomRecaps(f.env);assert.equal(count,1);assert.equal(f.db.prepare('SELECT revision FROM quiz_drafts').get().revision,1);
 }finally{global.fetch=original;f.db.close();}
});
test('teacher work, started lessons and opt-outs made during AI processing are preserved',async()=>{
 for(const mode of ['assigned','draft','started','opt-out','account-change','course-change']){
  const f=await fixture(),original=global.fetch;try{
   await quizPipeline(f);global.fetch=pipelineFetch(async()=>{
    if(mode==='assigned')f.db.prepare('INSERT INTO lesson_quizzes(class_id,lesson_id,title,questions,updated_by,updated_at) VALUES(?,?,?,?,?,0)').run(f.classId,'lesson-two','Teacher quiz','[]','teacher');
    if(mode==='draft')f.db.prepare('INSERT INTO quiz_drafts VALUES(?,?,1,1,0,?,?,?,?,0)').run(f.classId,'lesson-two',JSON.stringify(generatedQuiz),'Reviewed','Teacher draft','teacher');
    if(mode==='started')await f.env.WORKSHEETS.put(`lesson-sessions/${f.classId}/lesson-two.json`,JSON.stringify({phase:'running'}));
    if(mode==='opt-out')f.db.prepare('UPDATE zoom_lessons SET auto_recap=0,auto_quiz=0,revision=revision+1').run();
    if(mode==='account-change')f.db.prepare("UPDATE zoom_connections SET zoom_user_id='new-host'").run();
    if(mode==='course-change')f.db.prepare('UPDATE course_overviews SET revision=revision+1').run();
   });await f.events.processZoomRecaps(f.env);
   assert.equal(f.db.prepare('SELECT count(*) n FROM quiz_drafts').get().n,mode==='draft'?1:0,mode);
   if(mode==='assigned')assert.equal(f.db.prepare('SELECT title FROM lesson_quizzes').get().title,'Teacher quiz');
   if(mode==='draft')assert.equal(f.db.prepare('SELECT source FROM quiz_drafts').get().source,'Teacher draft');
   if(['opt-out','account-change','course-change'].includes(mode))assert.equal(f.db.prepare('SELECT recap_summary FROM zoom_lessons').get().recap_summary,'');
  }finally{global.fetch=original;f.db.close();}
 }
});
test('retained transcript API is an exact-occurrence fallback with strict download and identity checks',async()=>{
 const f=await fixture(),original=global.fetch;try{
  await f.credentials();const {fetchZoomTranscript}=await import('../cloudflare/zoom-transcripts.mjs'),meeting={connection_user_id:'teacher',meeting_uuid:'a/b==',zoom_user_id:'zoom-host',account_id:'zoom-account'};
  for(const failure of ['', 'uuid','host','account','download','redirect']){
   const calls=[];global.fetch=async(url,options)=>{assert.equal(options.redirect,'manual');calls.push(String(url));if(String(url).endsWith('/recordings'))return new Response('',{status:404});if(String(url).endsWith('/transcript'))return Response.json({meeting_id:failure==='uuid'?'wrong':meeting.meeting_uuid,host_id:failure==='host'?'wrong':'zoom-host',account_id:failure==='account'?'wrong':'zoom-account',can_download:true,download_url:failure==='download'?'https://untrusted.test/file':'https://zoom.us/rec/download/file'});return failure==='redirect'?new Response(null,{status:302,headers:{Location:'https://untrusted.test/file'}}):new Response('WEBVTT\nTeacher: We discussed the character and evidence.');};
   if(failure)await assert.rejects(()=>fetchZoomTranscript(f.env,meeting));else assert.equal((await fetchZoomTranscript(f.env,meeting)).source,'meeting');
   assert.equal(calls[1],'https://api.zoom.us/v2/meetings/a%252Fb%253D%253D/transcript');assert.ok(calls.every(url=>!url.includes('untrusted.test')));
  }
 }finally{global.fetch=original;f.db.close();}
});
test('teacher transcript viewing uses the exact ended occurrence without persisting text or granting family access',async()=>{
 const f=await fixture(),original=global.fetch;try{
  await f.create();await f.meeting('teacher',{action:'read-transcript',revision:2},409);await f.webhook('meeting.ended');
  const revision=(await f.meeting()).meeting.revision;assert.equal((await f.meeting()).meeting.canReadTranscript,true);assert.equal((await f.meeting('student')).meeting.canReadTranscript,undefined);
  for(const who of ['student','parent'])await f.meeting(who,{action:'read-transcript',revision},403);
  await f.meeting('otherTeacher',{action:'read-transcript',revision},404);
  await f.meeting('teacher',{action:'read-transcript',revision},403,{Origin:'https://other.invalid'});
  await f.meeting('teacher',{action:'read-transcript',revision,expectedUserId:'otherTeacher'},401);
  const calls=[],text='WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nTeacher: Test transcript private to this lesson.';
  global.fetch=async(url)=>{calls.push(String(url));if(String(url).endsWith('/recordings'))return Response.json({uuid:'exact-instance',host_id:'zoom-host',share_url:'https://zoom.us/rec/share/test',recording_files:[{recording_type:'audio_transcript',status:'completed',download_url:'https://zoom.us/transcript-download'}]});return new Response(text);};
  const {handleZoomMeetings}=await import('../cloudflare/zoom-meetings.mjs');const response=await handleZoomMeetings(f.req(f.path,{action:'read-transcript',revision,expectedUserId:'teacher'}),f.env,f.users.teacher,helpers);assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');const result=await response.json();assert.equal(result.text,text);assert.equal(result.recordingURL,'https://zoom.us/rec/share/test');assert.deepEqual(calls,['https://api.zoom.us/v2/meetings/exact-instance/recordings','https://zoom.us/transcript-download']);assert.ok(!JSON.stringify(result).includes('access-secret'));assert.equal(f.objects.size,0);assert.equal(f.db.prepare('SELECT recap_summary FROM zoom_lessons').get().recap_summary,'');
  global.fetch=async()=>Response.json({uuid:'another-instance',host_id:'zoom-host'});await f.meeting('teacher',{action:'read-transcript',revision},409);
  global.fetch=async()=>Response.json({uuid:'exact-instance',host_id:'wrong-host'});await f.meeting('teacher',{action:'read-transcript',revision},409);
  f.db.prepare('DELETE FROM zoom_connections').run();await f.meeting('teacher',{action:'read-transcript',revision},409);
 }finally{global.fetch=original;f.db.close();}
});
test('Zoom recording completion publishes the share link, and explicit transcript saving stays private and idempotent',async()=>{
 const f=await fixture(),original=global.fetch;
 try{
  await f.create(false);
  await f.webhook('meeting.ended');
  const recording='https://zoom.us/rec/share/class-test';
  await f.webhook('recording.completed',{uuid:'unrelated',share_url:recording});
  assert.equal((await f.meeting()).meeting.recordingURL,'');
  assert.equal((await f.webhook('recording.completed',{share_url:recording})).status,204);
  assert.equal((await f.meeting()).meeting.recordingURL,recording);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM zoom_recap_jobs').get().n,0);
  const revision=(await f.meeting()).meeting.revision, text='Teacher: This synthetic transcript is for a single lesson.';
  await f.meeting('student',{action:'save-transcript',revision},403);
  await f.meeting('otherTeacher',{action:'save-transcript',revision},404);
  let reads=0;
  global.fetch=async url=>{
   reads++;
   if(String(url).endsWith('/recordings'))return Response.json({uuid:'exact-instance',host_id:'zoom-host',recording_files:[
     {recording_type:'audio_transcript',status:'completed',download_url:'https://zoom.us/test-file'}
   ]});
   assert.equal(String(url),'https://zoom.us/test-file');
   return new Response(text);
  };
  const saved=await f.meeting('teacher',{action:'save-transcript',revision});
  assert.deepEqual(await f.meeting('teacher',{action:'save-transcript',revision}),saved);
  assert.equal(reads,2);
  assert.equal(f.objects.size,1);
  const {handleClassFiles}=await import('../cloudflare/class-files.mjs');
  const list='/api/class-files/classes/'+f.classId, request=(path,who,body)=>handleClassFiles(f.req(path,body),f.env,f.users[who],helpers);
  const files=(await (await request(list,'teacher')).json()).files;
  assert.equal(files.length,1);
  assert.equal(files[0].transcript,true);
  assert.equal(files[0].aiSupported,false);
  assert.equal(await (await request(saved.transcript.downloadURL,'teacher')).text(),text);
  for(const role of ['student','parent']){
   assert.deepEqual((await (await request(list,role)).json()).files,[]);
   assert.equal((await request(saved.transcript.downloadURL,role)).status,404);
  }
  assert.equal((await request(list,'teacher',{action:'sharing',id:files[0].id,revision:1,aiEnabled:true,studentDownload:true})).status,403);
 }finally{global.fetch=original;f.db.close();}
});

function zoomArtifacts(available, calls, uuid = 'exact-instance') {
 const text = 'Teacher: We practised answering questions using evidence from the lesson.';
 return async url => {
  const path = new URL(url).pathname;
  calls.push(path);
  if (path === '/v2/meetings/'+uuid+'/recordings') return new Response(null,{status:404});
  if (path === '/v2/meetings/'+uuid+'/transcript') return available.transcript
   ? Response.json({meeting_id:uuid,host_id:'zoom-host',account_id:'zoom-account',can_download:true,download_url:'https://zoom.us/rec/download/'+uuid})
   : new Response(null,{status:404});
  if (path === '/rec/download/'+uuid) return new Response(text);
  if (path === '/v2/my_notes/notes') return Response.json({notes:[]});
  if (path === '/v2/meetings/'+uuid+'/meeting_summary') return available.recap
   ? Response.json({meeting_uuid:uuid,meeting_id:'12345678901',meeting_host_id:'zoom-host',summary_content:'We practised using evidence.'})
   : new Response(null,{status:404});
  throw Error('Unexpected Zoom fixture request '+path);
 };
}

test('manual and scheduled checks file the exact My Notes speech when the cloud recording has no transcript', async () => {
 for (const automatic of [false, true]) {
  const f = await fixture(), original = global.fetch;
  try {
   await f.create(automatic);
   await f.webhook('meeting.ended');
   const calls = [], artifacts = zoomArtifacts({recap:true}, calls);
   let noteReads = 0;
   global.fetch = async (url, options) => {
    const target = new URL(url);
    if (target.pathname === '/v2/my_notes/notes') {
     assert.equal(target.searchParams.get('meeting_id'), 'exact-instance');
     return Response.json({notes:[{note_id:'synthetic-note'}]});
    }
    if (target.pathname === '/v2/my_notes/notes/synthetic-note/content') {
     assert.equal(target.searchParams.get('include'), 'transcript');
     noteReads++;
     return Response.json({note_id:'synthetic-note', manual_note_content:'Private teacher notes.', generated_note_content:'Generated notes.',
      transcript:{speakers:[{speaker_id:'a',display_name:'Teacher'}], items:[
       {speaker_id:'a',start_time:'00:01:02.000',end_time:'00:01:05.000',text:'Read the opening paragraph.'},
       {speaker_id:'b',start_time:'00:01:06.250',end_time:'00:01:08.500',text:'The narrator returns home.'}
      ]}});
    }
    return artifacts(url, options);
   };
   const check = async () => f.meeting('teacher',{action:'save-transcript',importSummary:true,revision:(await f.meeting()).meeting.revision});
   if (automatic) {
    f.db.prepare('UPDATE zoom_recap_jobs SET available_at=0').run();
    await f.events.processZoomRecaps(f.env);
   } else await check();
   const {handleClassFiles} = await import('../cloudflare/class-files.mjs');
   const list = await handleClassFiles(f.req('/api/class-files/classes/'+f.classId),f.env,f.users.teacher,helpers);
   const {files} = await list.json();
   assert.equal(files.length,1);
   assert.ok(files[0].transcript);
   const saved = await handleClassFiles(f.req(files[0].downloadURL),f.env,f.users.teacher,helpers);
   assert.equal(await saved.text(),'00:01:02.000 --> 00:01:05.000\nTeacher: Read the opening paragraph.\n\n00:01:06.250 --> 00:01:08.500\nThe narrator returns home.');
   assert.equal(f.db.prepare('SELECT transcript_source FROM zoom_lessons').get().transcript_source,'my_notes');
   await check();
   assert.equal(noteReads,1);
  } finally {global.fetch=original;f.db.close();}
 }
});

test('My Notes requires an exact occurrence and note, preserves access errors, and never files generated prose as speech', async () => {
 const f=await fixture(), original=global.fetch;
 try {
  await f.credentials();
  const {fetchMyNotesTranscript}=await import('../cloudflare/zoom-my-notes.mjs');
  const meeting={connection_user_id:'teacher',meeting_id:'12345678901',meeting_uuid:'A+/B=='};
  for (const mode of ['no-notes','ambiguous','different-note','no-speech','scope','limited','incomplete','oversized']) {
   const calls=[];
   global.fetch=async raw=>{
    const url=new URL(raw);calls.push(url.pathname);
    if(url.pathname==='/v2/my_notes/notes'){
     assert.equal(url.searchParams.get('meeting_id'),meeting.meeting_uuid);
     if(mode==='scope'||mode==='limited')return new Response(null,{status:mode==='scope'?403:429});
     return Response.json({notes:mode==='no-notes'?[]:mode==='ambiguous'?[{note_id:'one'},{note_id:'two'}]:[{note_id:'one'}]});
    }
    assert.equal(url.pathname,'/v2/my_notes/notes/one/content');
    if(mode==='different-note')return Response.json({note_id:'two'});
    if(mode==='no-speech')return Response.json({note_id:'one',generated_note_content:'Recap only.'});
    return Response.json({note_id:'one',transcript:{items:[{speaker_id:'a',start_time:'00:00:01.000',
     end_time:mode==='incomplete'?'invalid':'00:00:20.000',text:mode==='oversized'?'é'.repeat(265000):'Spoken example.'}]}});
   };
   const fetchNote=()=>fetchMyNotesTranscript(f.env,meeting);
   if(['no-notes','no-speech'].includes(mode))assert.equal(await fetchNote(),null);
   else if(mode==='scope')await assert.rejects(fetchNote,error=>error.zoomStatus===403&&error.myNotesMessage);
   else if(mode==='limited')await assert.rejects(fetchNote,error=>error.zoomStatus===429);
   else await assert.rejects(fetchNote,mode==='ambiguous'?/multiple/:mode==='different-note'?/identity mismatch/:mode==='oversized'?/512 KiB/:/Incomplete/);
   if(['ambiguous','scope','limited','no-notes'].includes(mode))assert.equal(calls.length,1);
  }
  global.fetch=()=>{throw Error('A recurring number cannot select a note.');};
  assert.equal(await fetchMyNotesTranscript(f.env,{...meeting,meeting_uuid:meeting.meeting_id}),null);
 } finally {global.fetch=original;f.db.close();}
});

test('My Notes accepts both encodings of the same Zoom occurrence and never substitutes a recurring meeting number', async () => {
 const f=await fixture(), original=global.fetch;
 try {
  await f.credentials();
  const {fetchMyNotesTranscript,sameZoomOccurrence}=await import('../cloudflare/zoom-my-notes.mjs');
  const hex='00112233-4455-6677-8899-aabbccddeeff', base64=Buffer.from(hex.replaceAll('-',''),'hex').toString('base64');
  assert.ok(sameZoomOccurrence(hex.toUpperCase(),base64));
  assert.ok(sameZoomOccurrence(hex,hex.toUpperCase()));
  assert.ok(sameZoomOccurrence(base64,hex));
  assert.equal(sameZoomOccurrence(base64,hex.replace('ff','00')),false);
  const lookedUp=[];
  global.fetch=async raw=>{
   const url=new URL(raw);
   if(url.pathname==='/v2/my_notes/notes'){
    const id=url.searchParams.get('meeting_id');lookedUp.push(id);
    return id===hex?Response.json({notes:[{note_id:'fixture'}]}):new Response(null,{status:400});
   }
   assert.equal(url.pathname,'/v2/my_notes/notes/fixture/content');
   return Response.json({note_id:'fixture',transcript:{items:[{start_time:'00:00:05.000',end_time:'00:00:09.000',text:'An example of a simile.'}]}});
  };
  const text=await fetchMyNotesTranscript(f.env,{connection_user_id:'teacher',meeting_uuid:base64,meeting_id:'12345678901'});
  assert.match(text,/An example of a simile/);
  assert.deepEqual(lookedUp,[base64,hex]);
 } finally {global.fetch=original;f.db.close();}
});

test('automatic checks save whichever Zoom artifact is available without AI, then check only the missing one', async () => {
 for (const first of ['transcript','recap']) {
  const f=await fixture(), original=global.fetch;
  try {
   await f.create(); await f.webhook('meeting.ended'); await f.webhook('recording.transcript_completed');
   const calls=[], available={[first]:true}; global.fetch=zoomArtifacts(available,calls);
   await f.events.processZoomRecaps(f.env);
   const file=()=>f.db.prepare('SELECT id,filename,zoom_occurrence_uuid FROM class_files WHERE class_id=? AND transcript_lesson_id=?').get(f.classId,'lesson-one');
   const originalFile=file();
   assert.equal(Boolean(originalFile),first==='transcript');
   assert.equal((await f.meeting()).meeting.recapStatus,first==='recap'?'ready':'waiting');
   assert.equal((await f.meeting()).followUp.status,'pending');
   const callCount=calls.length; await f.events.processZoomRecaps(f.env); assert.equal(calls.length,callCount);
   available.transcript=available.recap=true; calls.length=0;
   f.db.prepare('UPDATE zoom_recap_jobs SET available_at=0').run();
   await f.events.processZoomRecaps(f.env);
   if (first==='transcript') { assert.deepEqual(calls,['/v2/meetings/exact-instance/meeting_summary']);assert.equal(file().id,originalFile.id); }
   else assert.ok(calls.every(path=>!path.endsWith('/meeting_summary')));
   assert.equal(file().zoom_occurrence_uuid,'exact-instance');
   assert.equal((await f.meeting()).followUp.status,'done');assert.equal((await f.meeting('student')).followUp,undefined);
   const {handleClassFiles}=await import('../cloudflare/class-files.mjs');
   const files=(classId,role)=>handleClassFiles(f.req('/api/class-files/classes/'+classId),f.env,f.users[role],helpers).then(r=>r.json());
   const [entry]=(await files(f.classId,'invitedTeacher')).files;
   assert.ok(entry.transcript);assert.equal(entry.id,file().id);assert.match(entry.filename,/Zoom transcript\.txt$/);
   assert.deepEqual((await files(f.otherClass,'otherTeacher')).files,[]);assert.deepEqual((await files(f.classId,'parent')).files,[]);
   const {handleLessonFeedback}=await import('../cloudflare/lesson-feedback.mjs');
   const timeline=await handleLessonFeedback(f.req('/api/lesson-feedback/classes/'+f.classId+'/lessons/lesson-one'),f.env,f.users.teacher,helpers);
   assert.equal((await timeline.json()).transcript.downloadURL,entry.downloadURL);
   const saved=await handleClassFiles(f.req(entry.downloadURL),f.env,f.users.teacher,helpers);
   assert.match(await saved.text(),/using evidence/);
   const wrongClass=await handleClassFiles(f.req(entry.downloadURL.replace(f.classId,f.otherClass)),f.env,f.users.otherTeacher,helpers);
   assert.equal(wrongClass.status,404);
   calls.length=0;await f.webhook('recording.transcript_completed');await f.events.processZoomRecaps(f.env);
   assert.deepEqual(calls,[]);assert.equal(f.objects.size,1);
  } finally {global.fetch=original;f.db.close();}
 }
});

test('manual follow-up can recover a missing recap with automatic checks off, then preserve a teacher correction',async()=>{
 const f=await fixture(),original=global.fetch;
 try {
  await f.create(false);await f.webhook('meeting.ended');
  const calls=[],available={transcript:true};global.fetch=zoomArtifacts(available,calls);
  const check=async()=>f.meeting('teacher',{action:'save-transcript',importSummary:true,revision:(await f.meeting()).meeting.revision});
  const first=await check();assert.ok(first.transcript);assert.equal(first.summaryStatus,'waiting');assert.equal(first.followUp,null);
  available.recap=true;calls.length=0;const second=await check();assert.deepEqual(second.transcript,first.transcript);
  assert.deepEqual(calls,['/v2/meetings/exact-instance/meeting_summary']);assert.equal(second.summaryStatus,'ready');
  const revision=(await f.meeting()).meeting.revision;
  await f.meeting('teacher',{action:'correct-recap',revision,summary:'Teacher reviewed the class recap.'});
  calls.length=0;await check();assert.deepEqual(calls,[]);assert.equal((await f.meeting('parent')).meeting.recapSummary,'Teacher reviewed the class recap.');
  assert.equal(f.db.prepare('SELECT count(*) n FROM zoom_recap_jobs').get().n,0);
 }finally{global.fetch=original;f.db.close();}
});

test('a missed recurring webhook triggers a scheduled historical check, with backoff and exact lesson matching',async t=>{
 const f=await fixture(),original=global.fetch;
 let clock=Date.parse('2026-11-26T08:00:00Z');
 t.mock.method(Date,'now',()=>clock);
 try {
  const {checkScheduledZoomLessons}=await import('../cloudflare/zoom-scheduled-followup.mjs');
  scheduleFriday(f,'2026-11-27');await f.credentials(clock+10*86400000);
  global.fetch=async()=>Response.json({id:'12345678901',host_id:'zoom-host'});await weeklyAutomation(f,{autoQuiz:false});
  const calls=[],available={transcript:true,recap:true},artifacts=zoomArtifacts(available,calls,'friday-lesson');
  let started=false;
  global.fetch=async url=>{
   const path=new URL(url).pathname;
   if(path.endsWith('/instances')){calls.push(path);return Response.json({meetings:started?[{uuid:'friday-lesson',start_time:'2026-11-27T09:45:00Z'}]:[]});}
   if(path==='/v2/past_meetings/friday-lesson'){calls.push(path);return Response.json({uuid:'friday-lesson',id:'12345678901',host_id:'zoom-host',start_time:'2026-11-27T09:45:00Z'});}
   return artifacts(url);
  };
  clock=Date.parse('2026-11-27T10:30:00Z');await checkScheduledZoomLessons(f.env);assert.deepEqual(calls,[]);
  clock=Date.parse('2026-11-27T10:50:01Z');await Promise.all([checkScheduledZoomLessons(f.env),checkScheduledZoomLessons(f.env)]);
  assert.equal(calls.length,1);assert.equal((await f.meeting()).meeting.inherited,true);assert.ok((await f.meeting()).followUp.nextAt>clock);
  await checkScheduledZoomLessons(f.env);assert.equal(calls.length,1);
  started=true;clock+=5*60000;await checkScheduledZoomLessons(f.env);await f.events.processZoomRecaps(f.env);
  assert.equal((await f.meeting()).meeting.recapStatus,'ready');
  assert.equal(f.db.prepare('SELECT zoom_occurrence_uuid FROM class_files WHERE class_id=? AND transcript_lesson_id=?').get(f.classId,'lesson-one').zoom_occurrence_uuid,'friday-lesson');
  const complete=calls.length;await checkScheduledZoomLessons(f.env);await f.events.processZoomRecaps(f.env);assert.equal(calls.length,complete);
 }finally{global.fetch=original;f.db.close();}
});

test('the follow-up migration reopens only recently incomplete opted-in lessons and preserves their class files',async()=>{
 const f=await fixture();
 try{
  await f.create();
  const today=f.db.prepare("SELECT date('now') AS value").get().value;
  const cases=[
   ['missing','failed','waiting',today,1,0],['complete','done','ready',today,1,0],
   ['off','failed','waiting',today,0,0],['old','failed','waiting','2020-01-01',1,0],
   ['leased','failed','waiting',today,1,Date.now()+600000],['cancelled','failed','waiting',today,1,0]
  ];
  f.db.exec('DROP TABLE zoom_occurrence_checks; ALTER TABLE class_files DROP COLUMN zoom_occurrence_uuid');
  f.course.lessons=cases.map(([id,,,date])=>({...f.course.lessons[0],id,date,status:id==='cancelled'?'cancelled':'scheduled'}));
  f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course),f.classId);
  for(const [id,status,recap,,optIn,lease] of cases){
   f.db.prepare("INSERT INTO zoom_lessons(class_id,lesson_id,connection_user_id,meeting_id,meeting_uuid,join_url,meeting_state,auto_recap,recap_status,recap_summary,updated_by,updated_at) VALUES(?,?,'teacher','12345678901',?,'','ended',?,?,'Existing recap','teacher',0)").run(f.classId,id,id,optIn,recap);
   f.db.prepare('INSERT INTO zoom_recap_jobs(class_id,lesson_id,meeting_uuid,status,attempts,available_at,lease_until) VALUES(?,?,?,?,12,0,?)').run(f.classId,id,id,status,lease);
  }
  f.db.prepare("INSERT INTO class_files(id,class_id,filename,kind,mime,bytes,storage_key,ready,created_by,created_at,transcript_lesson_id) VALUES('saved',?,'lesson.txt','resource','text/plain',40,'existing',1,'teacher',0,'complete')").run(f.classId);
  f.db.exec(require('node:fs').readFileSync('cloudflare/migrations/0032_zoom_lesson_followup.sql','utf8'));
  for(const [id,status] of cases)assert.equal(f.db.prepare('SELECT status FROM zoom_recap_jobs WHERE lesson_id=?').get(id).status,id==='missing'?'pending':status,id);
  assert.equal(f.db.prepare("SELECT attempts FROM zoom_recap_jobs WHERE lesson_id='missing'").get().attempts,0);
  assert.equal(f.db.prepare("SELECT storage_key FROM class_files WHERE id='saved'").get().storage_key,'existing');
  assert.ok(f.db.prepare("SELECT recap_summary FROM zoom_lessons WHERE lesson_id='complete'").get().recap_summary==='Existing recap');
 }finally{f.db.close();}
});

test('the AI recap fallback reuses only a transcript verified for the same Zoom occurrence',async()=>{
 const f=await fixture(),original=global.fetch;
 try{
  await f.create();await f.webhook('recording.transcript_completed');
  global.fetch=zoomArtifacts({transcript:true},[]);await f.events.processZoomRecaps(f.env);
  assert.equal(f.db.prepare('SELECT zoom_occurrence_uuid FROM class_files').get().zoom_occurrence_uuid,'exact-instance');
  Object.assign(f.env,{OPENAI_PLANNING_ENABLED:'true',OPENAI_API_KEY:'fictional'});
  const calls=[];global.fetch=async(url,options)=>{
   const path=new URL(url).pathname;calls.push(path);
   if(path.endsWith('/meeting_summary'))return new Response(null,{status:403});
   if(path==='/v1/responses'){assert.match(options.body,/evidence from the lesson/);return pipelineFetch()(url,options);}
   throw Error('Unexpected repeat transcript download');
  };
  f.db.prepare('UPDATE zoom_recap_jobs SET available_at=0').run();await f.events.processZoomRecaps(f.env);
  assert.equal((await f.meeting()).meeting.recapStatus,'ready');assert.deepEqual(calls,['/v2/meetings/exact-instance/meeting_summary','/v1/responses']);
 }finally{global.fetch=original;f.db.close();}
});

test('a native Zoom recap preserves the existing generation of evidence-backed learning goals',async()=>{
 const f=await fixture(),original=global.fetch;
 try{
  f.course.lessons[0].goal='';f.db.prepare('UPDATE course_overviews SET content=? WHERE class_id=?').run(JSON.stringify(f.course),f.classId);
  await f.create();await f.webhook('recording.transcript_completed');
  Object.assign(f.env,{OPENAI_PLANNING_ENABLED:'true',OPENAI_API_KEY:'fictional'});
  const evidence='using evidence from the lesson',artifacts=zoomArtifacts({transcript:true,recap:true},[]);
  global.fetch=async url=>new URL(url).pathname==='/v1/responses'
   ? Response.json({status:'completed',model:'fixture',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({summary:'Generated recap',homework:null,students:[],learningGoals:[{text:'Support answers with evidence',evidence}]})}]}]})
   : artifacts(url);
  await f.events.processZoomRecaps(f.env);
  const meeting=(await f.meeting()).meeting;assert.equal(meeting.recapSummary,'We practised using evidence.');assert.equal(meeting.learningGoals,'Support answers with evidence');
 }finally{global.fetch=original;f.db.close();}
});
