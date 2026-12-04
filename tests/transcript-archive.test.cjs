const {test}=require('node:test'),assert=require('node:assert/strict'),{readFileSync}=require('node:fs'),vm=require('node:vm');
function fixture(api){
 const nodes=new Map(),root={html:'',set innerHTML(v){this.html=v;},querySelector(key){if(!nodes.has(key))nodes.set(key,{hidden:true,disabled:false,textContent:'',setAttribute(){},removeAttribute(){}});return nodes.get(key);}};
 const code=readFileSync('dist/lesson-transcript-archive.js','utf8').replace(/^import .*;\n/,'').replace(/export /g,'');
 const context={api};vm.createContext(context);vm.runInContext(code+'\nthis.create=createLessonTranscriptArchive;',context);
 return {root,nodes,archive:context.create({root}),get:root.querySelector.bind(root)};
}
test('empty recording dialog offers the Zoom transcript button without manual upload controls',async()=>{
 const calls=[],f=fixture(async(path,body)=>{calls.push(body);return body?{transcript:{filename:'lesson.txt',downloadURL:'/download'},summaryStatus:'ready'}:{userId:'teacher',meeting:{inherited:true,meetingId:'12345678901',revision:4}};});
 f.archive.open({zoomPath:'/meeting',checkedZoom:true,zoom:{userId:'teacher',meeting:{inherited:true,meetingId:'12345678901',revision:4}}});
 const button=f.get('[data-transcript-zoom]');assert.equal(button.hidden,false);assert.match(f.root.html,/Get lesson transcript/);assert.match(f.root.html,/svg class="zoom-video-icon"/);
 await button.onclick();assert.equal(calls.length,2);assert.equal(calls[1].action,'save-transcript');assert.equal(calls[1].revision,0);assert.equal(calls[1].importSummary,true);
 assert.equal(button.hidden,true);assert.equal(f.get('[data-transcript-download]').hidden,false);assert.match(f.get('[data-transcript-message]').textContent,/recap is available on the timeline/);
});
test('a filed transcript leaves a manual check for the missing recap, including after re-opening the lesson',async()=>{
 const file={filename:'lesson.txt',downloadURL:'/class-file'};
 const meeting={meetingId:'12345678901',managed:true,autoRecap:true,revision:4,recapStatus:'waiting'};
 const f=fixture(async(path,body)=>body?{transcript:file,summaryStatus:'ready'}:{userId:'teacher',meeting});
 f.archive.open({saved:file,zoomPath:'/meeting'});await f.archive.checkZoom();
 const button=f.get('[data-transcript-zoom]');assert.equal(button.hidden,false);
 assert.equal(f.get('[data-zoom-check-label]').textContent,'Check Zoom again');
 assert.equal(f.get('[data-transcript-download]').href,file.downloadURL);
 await button.onclick();assert.equal(button.hidden,true);
});
test('a recap-only recovery keeps the transcript action available',async()=>{
 const meeting={meetingId:'12345678901',managed:true,autoRecap:true,revision:3,recapStatus:'waiting'};
 const f=fixture(async(path,body)=>body?{transcript:null,summaryStatus:'ready',transcriptMessage:'No downloadable transcript yet.'}:{userId:'teacher',meeting});
 f.archive.open({zoomPath:'/meeting',zoom:{userId:'teacher',meeting}});
 await f.get('[data-transcript-zoom]').onclick();
 assert.equal(f.get('[data-transcript-download]').hidden,true);
 assert.equal(f.get('[data-transcript-zoom]').hidden,false);
 assert.equal(f.get('[data-zoom-check-label]').textContent,'Check Zoom again');
 assert.match(f.get('[data-transcript-message]').textContent,/No downloadable transcript yet/);
});
test('a Zoom failure leaves recovery retryable and refreshes the current linked revision',async()=>{
 let count=0;const f=fixture(async(path,body)=>{if(!body)return {userId:'teacher',meeting:{meetingId:'12345678901',revision:7}};assert.equal(body.revision,7);if(!count++)throw Error('Zoom has no retained transcript yet.');return {transcript:{filename:'recovered.txt',downloadURL:'/download'}};});
 f.archive.open({zoomPath:'/meeting',zoom:{userId:'teacher',meeting:{inherited:true,meetingId:'12345678901',revision:1}}});
 const button=f.get('[data-transcript-zoom]');await button.onclick();assert.equal(button.hidden,false);assert.equal(button.disabled,false);assert.match(f.get('[data-transcript-message]').textContent,/no retained transcript/);
 await button.onclick();assert.equal(f.get('[data-transcript-download]').hidden,false);
});
