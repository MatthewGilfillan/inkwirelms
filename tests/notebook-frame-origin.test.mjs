import assert from 'node:assert/strict';
import {test} from 'node:test';
import {notebookFrameAncestors} from '../cloudflare/notebook-frame-origin.mjs';
test('only the configured classroom can frame a linked teacher board or requested notebook',()=>{
  const env={LIVE_CLASSROOM_ORIGIN:'https://live.example.test',LIVE_CLASSROOM_CLASSES:{english:{classId:'live'}}};
  const url=new URL('https://lms.example.test/board-embed?classId=english');
  const policy=(path,role='teacher')=>notebookFrameAncestors(env,url,path,role);
  assert.equal(policy('/board-embed'),"'self' https://live.example.test");
  assert.equal(policy('/notebooks'),"'self'");
  url.searchParams.set('liveCanvas','1');assert.equal(policy('/notebooks'),"'self' https://live.example.test");
  assert.equal(policy('/board-embed','student'),"'self'");
  assert.equal(policy('/assignment-page'),"'self'");
  url.searchParams.set('classId','other');assert.equal(policy('/board-embed'),"'self'");
});
