import assert from 'node:assert/strict';
import {test} from 'node:test';
import {withLiveLaunch} from '../cloudflare/live-lesson-launch.mjs';

const classId='10000000-0000-4000-8000-000000000001';
const env={
  LIVE_CLASSROOM_ORIGIN:'https://live.example.invalid',
  LIVE_CLASSROOM_CLASSES:{english:{classId,lessons:{review:'lesson-one'}}}
};
const meeting={meetingId:'12345678901',joinURL:'https://zoom.us/j/12345678901',passcode:'sample'};

test('launches the mapped LIVE room with the source LMS lesson for the picker',()=>{
  const result=withLiveLaunch(env,meeting,'english','review');
  const url=new URL(result.liveTeachingURL);
  assert.equal(url.origin,env.LIVE_CLASSROOM_ORIGIN);
  assert.equal(url.pathname,'/teaching-canvas.html');
  assert.deepEqual(Object.fromEntries(url.searchParams),{classId,lessonId:'lesson-one',lmsLessonId:'review'});
  assert.equal(result.joinURL,meeting.joinURL);
});

test('other lessons, ended meetings and unavailable configuration keep their ordinary Zoom actions',()=>{
  assert.equal(withLiveLaunch(env,meeting,'english','other'),meeting);
  assert.equal(withLiveLaunch({},meeting,'english','review'),meeting);
  assert.equal(withLiveLaunch({...env,LIVE_CLASSROOM_CLASSES:'{'},meeting,'english','review'),meeting);
  assert.equal(withLiveLaunch({...env,LIVE_CLASSROOM_ORIGIN:'http://wrong.example'},meeting,'english','review'),meeting);
  const ended={...meeting,state:'ended'};
  assert.equal(withLiveLaunch(env,ended,'english','review'),ended);
});
