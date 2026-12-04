const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{fixture,origin}=require('../helpers/assignment-fixture.cjs');
test('teacher adds Zoom details and student sees join details without teacher settings',async()=>{
 const f=await fixture(),{handleZoomMeetings}=await import('../../cloudflare/zoom-meetings.mjs'),{handleZoomConnection}=await import('../../cloudflare/zoom-connection.mjs'),{defaults,generateLessons}=await import('../../dist/course-model.mjs');
 const originalFetch=global.fetch;Object.assign(f.env,{ZOOM_ENABLED:'true',ZOOM_CLIENT_ID:'test',ZOOM_CLIENT_SECRET:'test',ZOOM_TOKEN_KEY:'ab'.repeat(32)});const {encryptZoomTokens}=await import('../../cloudflare/zoom-connection.mjs');f.db.prepare('INSERT INTO zoom_connections(user_id,zoom_user_id,account_id,display_name,credentials) VALUES(?,?,?,?,?)').run('teacher','test-host','test-account','Fictional teacher',await encryptZoomTokens(f.env,'teacher',{accessToken:'test-access',refreshToken:'test-refresh',expiresAt:Date.now()+3600000}));global.fetch=async url=>String(url).startsWith('https://api.zoom.us/v2/meetings/')?Response.json({id:new URL(url).pathname.split('/').pop(),host_id:'test-host'}):originalFetch(url);const {handleWeeklyZoom}=await import('../../cloudflare/zoom-weekly.mjs');const course={...defaults('Reading'),weeks:1,startDate:'2030-01-07'};course.lessons=generateLessons(course);course.lessons[0].id='lesson-one';course.lessons[0].date='2030-01-04';f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(f.classId,JSON.stringify(course),'teacher');const helpers={readJSON:r=>r.json()};
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROME_CHANNEL?{channel:process.env.PLAYWRIGHT_CHROME_CHANNEL}:{})}),errors=[];
 async function pageFor(who){const context=await browser.newContext({viewport:{width:1200,height:850}});await context.route('**/api/zoom/**',async route=>{const req=route.request(),url=new URL(req.url()),request=new Request(origin+url.pathname,{method:req.method(),headers:{Origin:origin,'Content-Type':'application/json'},...(req.method()==='POST'?{body:req.postDataBuffer()}:{})}),response=await (url.pathname.endsWith('/weekly')?handleWeeklyZoom:url.pathname.includes('/classes/')?handleZoomMeetings:handleZoomConnection)(request,f.env,f.users[who],helpers);await route.fulfill({status:response.status,body:await response.text()});});
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.route('**/zoom-test.html',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/accounts.css"><link rel="stylesheet" href="/teacher-session.css"><link rel="stylesheet" href="/lms-skin.css"><link rel="stylesheet" href="/timeline.css"><body data-lms-skin data-account-page><main style="max-width:900px;margin:60px auto;padding:24px"><p>FICTIONAL CLASSROOM REVIEW</p><h1>Reading lesson</h1><p>Learning goal: support our ideas with evidence.</p><section id="zoom"></section></main><script type="module">import {mountZoomMeeting} from '/zoom-meetings.js';const root=document.querySelector('#zoom');async function load(){const response=await fetch('/api/zoom/classes/${f.classId}/lessons/lesson-one');const data=await response.json();mountZoomMeeting({root,classId:'${f.classId}',lesson:{id:'lesson-one',zoom:data.meeting},teacher:${who==='teacher'},onChanged:load,onError:message=>{throw Error(message)}});}await load();</script>`}));await page.goto((process.env.INKWIRE_TEST_BASE_URL||'http://localhost:8788')+'/zoom-test.html');return page;
 }
 try{
  // Use real handlers for both roles; no external Zoom credentials or meetings.
  const teacher=await pageFor('teacher');await teacher.evaluate(async cid=>{const {openWeeklyZoom}=await import('/zoom-meetings.js');await openWeeklyZoom({classId:cid});},f.classId);const weekly=teacher.getByRole('dialog',{name:'Weekly Zoom links'});await weekly.locator('[name=weekday]').selectOption('5');await weekly.locator('[name=meetingId]').fill('55555555555');await weekly.locator('[name=passcode]').fill('friday');assert.equal(await weekly.locator('[name=autoQuiz]').isEnabled(),false);await weekly.getByRole('checkbox',{name:'Automatically post a class recap',exact:true}).check();await weekly.getByRole('checkbox',{name:'Also prepare a private quiz draft for the next lesson',exact:true}).check();await weekly.getByRole('button',{name:'Save weekday meeting',exact:true}).click();await weekly.getByText('Friday meeting saved.',{exact:true}).waitFor();assert.equal(f.db.prepare('SELECT auto_quiz FROM zoom_weekly_meetings WHERE weekday=5').get().auto_quiz,1);await weekly.locator('[name=weekday]').selectOption('6');assert.equal(await weekly.locator('[name=autoRecap]').isChecked(),false);assert.equal(await weekly.locator('[name=autoQuiz]').isChecked(),false);await weekly.locator('[name=meetingId]').fill('66666666666');await weekly.locator('[name=passcode]').fill('saturday');await weekly.getByRole('button',{name:'Save weekday meeting',exact:true}).click();await weekly.getByText('Saturday meeting saved.',{exact:true}).waitFor();await weekly.getByRole('button',{name:'Close weekly Zoom links',exact:true}).click();await teacher.reload();await teacher.getByText('Friday class meeting',{exact:true}).waitFor();await teacher.getByRole('button',{name:'Meeting settings',exact:true}).click();const settings=teacher.getByRole('dialog',{name:'Zoom meeting settings'});await settings.locator('[name=joinURL]').fill('https://zoom.us/j/12345678901?pwd=class-link');await settings.locator('[name=passcode]').fill('read123');await settings.getByRole('button',{name:'Save meeting details',exact:true}).click();await settings.waitFor({state:'detached'});await teacher.getByRole('link',{name:'Join Meeting'}).waitFor();
  const student=await pageFor('student'),link=student.getByRole('link',{name:'Join Meeting'});assert.match(await link.getAttribute('href'),/12345678901/);assert.equal(await link.getAttribute('target'),'_blank');assert.match(await student.locator('#zoom').innerText(),/read123/);assert.equal(await student.getByRole('button',{name:'Meeting settings'}).count(),0);assert.equal(await student.getByRole('button',{name:'Connect Zoom',exact:true}).count(),0);assert.deepEqual(errors,[]);await teacher.screenshot({path:'/tmp/inkwire-zoom-timeline.png'});
  f.db.prepare("UPDATE zoom_lessons SET connection_user_id='teacher',meeting_uuid='test-instance',meeting_state='ended',auto_recap=1,recap_status='ready',recap_summary='AI draft for correction' WHERE class_id=?").run(f.classId);await teacher.reload();await teacher.getByRole('button',{name:'Meeting settings',exact:true}).click();const edit=teacher.getByRole('dialog',{name:'Zoom meeting settings'});await edit.getByText('Correct the Class Summary',{exact:true}).click();await edit.locator('[name=summary]').fill('We compared the characters and supported our ideas with evidence.');await edit.getByRole('button',{name:'Save corrected recap',exact:true}).click();await edit.waitFor({state:'detached'});await student.reload();await student.getByText('Class Summary',{exact:true}).last().click();await student.getByText('We compared the characters and supported our ideas with evidence.',{exact:true}).waitFor();
  assert.equal(await teacher.getByRole('link',{name:'Join Meeting',exact:true}).count(),0);
  assert.equal(await teacher.locator('[data-zoom-review]').count(),1);
  assert.equal(await teacher.getByRole('link',{name:'Watch Zoom recording',exact:true}).count(),0);
  f.db.prepare("UPDATE zoom_lessons SET recording_url=? WHERE class_id=?").run('https://zoom.us/rec/share/class-review',f.classId);
  await teacher.reload();
  await teacher.getByRole('button',{name:'Recording, transcript & summary',exact:true}).click();
  await teacher.getByRole('tab',{name:'Recording',exact:true}).click();
  const watch=teacher.getByRole('dialog',{name:'Recording, transcript & summary'}).getByRole('link',{name:'Watch Zoom recording'});
  await watch.waitFor();
  assert.equal(await watch.getAttribute('href'),'https://zoom.us/rec/share/class-review');
  const materials=teacher.getByRole('dialog',{name:'Recording, transcript & summary'});
  await materials.getByRole('tab',{name:'Summary',exact:true}).click();
  await materials.getByText('Correct the Zoom recap',{exact:true}).click();
  await materials.getByLabel('Shared Zoom recap',{exact:true}).fill('The class revised a claim using a second piece of evidence.');
  await materials.getByRole('button',{name:'Save corrected recap',exact:true}).click();
  await materials.getByText('Corrected Zoom recap saved.',{exact:true}).waitFor();
  assert.equal(f.db.prepare('SELECT recap_summary FROM zoom_lessons WHERE class_id=?').get(f.classId).recap_summary,'The class revised a claim using a second piece of evidence.');

  await student.reload();
  await student.getByRole('button',{name:'Recording & recap',exact:true}).click();
  const recap=student.getByRole('dialog',{name:'Recording and recap'});
  assert.equal(await recap.getByRole('link',{name:'Watch Zoom recording'}).getAttribute('href'),'https://zoom.us/rec/share/class-review');
  assert.equal(await recap.getByRole('button',{name:'View transcript',exact:true}).count(),0);assert.deepEqual(errors,[]);
 }finally{global.fetch=originalFetch;await browser.close();f.db.close();}
});

test('teacher files a Zoom transcript, follows up for the recap and opens the same file from Class files',async()=>{
 const f=await fixture(), original=global.fetch;
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROME_CHANNEL?{channel:process.env.PLAYWRIGHT_CHROME_CHANNEL}:{})});
 let server;
 try{
  const {handleZoomMeetings}=await import('../../cloudflare/zoom-meetings.mjs');
  const {encryptZoomTokens}=await import('../../cloudflare/zoom-connection.mjs');
  const {handleClassFiles}=await import('../../cloudflare/class-files.mjs');
  const {handleLessonFeedback}=await import('../../cloudflare/lesson-feedback.mjs');
  const {defaults,generateLessons}=await import('../../dist/course-model.mjs');
  const course={...defaults('Test class'),weeks:1,startDate:'2025-01-10'};
  course.lessons=generateLessons(course);course.lessons[0].id='lesson-one';course.lessons[0].title='Reading evidence';
  f.db.prepare('INSERT INTO course_overviews VALUES(?,1,?,?,0)').run(f.classId,JSON.stringify(course),'teacher');
  Object.assign(f.env,{ZOOM_ENABLED:'true',ZOOM_CLIENT_ID:'fixture',ZOOM_CLIENT_SECRET:'fixture',ZOOM_TOKEN_KEY:'ab'.repeat(32)});
  const token=await encryptZoomTokens(f.env,'teacher',{accessToken:'fixture',refreshToken:'fixture',expiresAt:Date.now()+3600000});
  f.db.prepare('INSERT INTO zoom_connections(user_id,zoom_user_id,account_id,display_name,credentials) VALUES(?,?,?,?,?)').run('teacher','fixture-host','fixture-account','Fixture teacher',token);
  f.db.prepare("INSERT INTO zoom_lessons(class_id,lesson_id,connection_user_id,meeting_id,meeting_uuid,join_url,meeting_state,auto_recap,recap_status,updated_by,updated_at) VALUES(?,'lesson-one','teacher','12345678901','file-occurrence','','ended',1,'waiting','teacher',0)").run(f.classId);
  let recapAvailable=false;
  const speech='Teacher: Identify one quotation that supports your interpretation.';
  global.fetch=async url=>{
   const path=new URL(url).pathname;
   if(path.endsWith('/recordings'))return Response.json({uuid:'file-occurrence',host_id:'fixture-host',recording_files:[{recording_type:'audio_transcript',status:'completed',download_url:'https://zoom.us/rec/download/fixture'}]});
   if(path==='/rec/download/fixture')return new Response(speech);
   if(path.endsWith('/meeting_summary'))return recapAvailable?Response.json({meeting_uuid:'file-occurrence',meeting_id:'12345678901',meeting_host_id:'fixture-host',summary_content:'We chose a quotation and explained its relevance.'}):new Response(null,{status:404});
   throw Error('Unexpected fixture request '+path);
  };
  const context=await browser.newContext({acceptDownloads:true}),page=await context.newPage();
  const helpers={readJSON:r=>r.json(),json:(value,status=200)=>Response.json(value,{status}),fail:(message,status=400)=>Response.json({message},{status})};
  // Serve the actual download over HTTP. Browser request interception does not
  // reliably expose the bytes of an attachment downloaded by navigation.
  server=require('node:http').createServer(async(req,res)=>{
   try {
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/class-archive-test.html'){
     res.writeHead(200,{'Content-Type':'text/html'});res.end('<main><section id="lesson"></section><section id="files"></section></main>');return;
    }
    if(!path.startsWith('/api/')){
     if(!/^\/[a-zA-Z0-9-]+\.m?js$/.test(path)){res.writeHead(404);res.end();return;}
     const asset=await require('node:fs/promises').readFile('dist'+path);
     res.writeHead(200,{'Content-Type':'text/javascript'});res.end(asset);return;
    }
    const handler=path.startsWith('/api/class-files/')?handleClassFiles:path.startsWith('/api/lesson-feedback/')?handleLessonFeedback:handleZoomMeetings;
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const request=new Request(origin+path,{method:req.method,headers:{Origin:origin,'Content-Type':'application/json'},...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})});
    const response=await handler(request,f.env,f.users.teacher,helpers);
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
   }catch(error){res.writeHead(500);res.end(error.message);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  await page.goto('http://127.0.0.1:'+server.address().port+'/class-archive-test.html');
  await page.evaluate(async cid=>{
   const {mountZoomMeeting}=await import('/zoom-meetings.js'),{createClassFiles}=await import('/class-files.js');
   const files=createClassFiles({root:document.querySelector('#files'),teacher:true});
   async function refresh(){
    const data=await (await fetch('/api/zoom/classes/'+cid+'/lessons/lesson-one')).json();
    mountZoomMeeting({root:document.querySelector('#lesson'),classId:cid,lesson:{id:'lesson-one',zoom:data.meeting},teacher:true,onChanged:refresh});
    await files.open(cid);
   }
   await refresh();
  },f.classId);
  const open=page.getByRole('button',{name:'Recording, transcript & summary',exact:true});
  await open.click();
  const dialog=page.getByRole('dialog',{name:'Recording, transcript & summary'});
  await dialog.getByRole('button',{name:'Get lesson transcript'}).click();
  const download=dialog.getByRole('link',{name:'Download transcript'});await download.waitFor();
  const fileURL=await download.getAttribute('href');
  await dialog.getByRole('button',{name:'View transcript'}).click();await dialog.getByText(speech,{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Close recording, transcript & summary'}).click();
  await page.getByRole('button',{name:'Class transcripts',exact:true}).click();
  const classFile=page.locator('#files .class-file').getByRole('link',{name:/Download/});await classFile.waitFor();
  assert.equal(await classFile.getAttribute('href'),fileURL);
  const [downloaded]=await Promise.all([page.waitForEvent('download'),classFile.click()]);
  const chunks=[];for await(const bytes of await downloaded.createReadStream())chunks.push(bytes);
  assert.equal(Buffer.concat(chunks).toString('utf8'),speech);
  recapAvailable=true;await open.click();await dialog.getByRole('button',{name:'Check Zoom again'}).click();
  await dialog.getByText(/The class recap is available on the timeline/).waitFor();
  assert.equal(await download.getAttribute('href'),fileURL);
  assert.equal(f.db.prepare('SELECT count(*) n FROM class_files').get().n,1);
 }finally{global.fetch=original;await browser.close();if(server?.listening)await new Promise(resolve=>server.close(resolve));f.db.close();}
});
