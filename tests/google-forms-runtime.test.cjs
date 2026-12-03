const {test}=require('node:test'),assert=require('node:assert/strict'),esbuild=require('esbuild');
const {Miniflare,convertV4MiniflareOptions}=require('miniflare');
test('Forms import succeeds in the configured Workers runtime with a private fake Google service',async()=>{
 const {outputFiles}=await esbuild.build({stdin:{resolveDir:process.cwd(),sourcefile:'forms-runtime-regression.mjs',contents:`
  import {handleGoogleFormsImports} from './cloudflare/google-forms-imports.mjs';
  export default {async fetch(){
   const DB={prepare(){return {bind(){return this;},async first(){return {id:'fixture',form_id:'test-form',phase:'pending'};},async run(){return {};}};}};
   return handleGoogleFormsImports(new Request('https://inkwire-education.com/api/google-forms-imports/complete',{method:'POST',headers:{Origin:'https://inkwire-education.com','Content-Type':'application/json'},body:JSON.stringify({ticket:'a'.repeat(64),accessToken:'fixture-not-a-google-token'})}),{APP_ORIGIN:'https://inkwire-education.com',DB},null,{readJSON:r=>r.json()});
  }};`},bundle:true,write:false,format:'esm',platform:'browser'});
 const form={info:{title:'Fixture form'},items:[{title:'Choose one',questionItem:{question:{choiceQuestion:{type:'RADIO',options:[{value:'One'},{value:'Two'}]}}}}]};
 const mf=new Miniflare(convertV4MiniflareOptions({workers:[
  {name:'import',modules:true,compatibilityDate:'2026-10-01',script:outputFiles[0].text,outboundService:'google-fixture'},
  {name:'google-fixture',modules:true,compatibilityDate:'2026-10-01',script:`export default {fetch(r){if(r.url!=='https://forms.googleapis.com/v1/forms/test-form'||r.headers.get('Authorization')!=='Bearer fixture-not-a-google-token')return new Response('Unexpected request',{status:400});return Response.json(${JSON.stringify(form)});}};`}
 ]}));
 try{const response=await mf.dispatchFetch('http://fixture.local');assert.equal(response.status,200,await response.clone().text());assert.deepEqual(await response.json(),{ready:true});}finally{await mf.dispose();}
});
