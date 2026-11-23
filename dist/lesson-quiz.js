import {createQuizWorkbench} from './quiz-workbench.js?v=20261123-question-types';
import {createQuizPlayer,createFlashcards} from './quiz-player.js?v=20261123-question-types';
import {api,escape,requestId} from './workspace-shared.js';
import {quizScoreHTML} from './quiz-results.js';
import {ensureQuizStyles} from './quiz-appearance.mjs?v=20261123-question-types';
import {isPoll,gradedCount,quizCountLabel,quizAnswerKey,quizAnswerText,correctQuizAnswer} from './quiz-types.mjs?v=20261123-question-types';
import {watchPollResults} from './quiz-polls.js';
function attemptQuestion(question, review, answer){
  if(isPoll(question))return `<li><h4>${escape(question.prompt)}</h4><p>Poll · Not graded · Your response: ${escape(quizAnswerText(question,answer))}</p></li>`;
  const graded={...question,...review},correct=correctQuizAnswer(graded,answer);
  return `<li><h4>${escape(question.prompt)}</h4>
    <p class="quiz-answer-key">${correct?'✓ Correct':'Review this answer'} · Your answer: ${escape(quizAnswerText(graded,answer))}</p>
    ${correct?'':`<p class="quiz-answer-key">Correct answer: ${escape(quizAnswerText(graded,quizAnswerKey(graded)))}</p>`}
    ${graded.explanation?`<p>${escape(graded.explanation)}</p>`:''}</li>`;
}
let shared;
export function createLessonQuiz(){
  ensureQuizStyles();
  if(shared)return shared;
  const dialog=document.createElement('dialog');dialog.className='lesson-quiz';dialog.setAttribute('aria-labelledby','lesson-quiz-title');
  dialog.innerHTML='<header class="lesson-quiz-header"><div><p class="teacher-eyebrow">BEFORE CLASS</p><h2 id="lesson-quiz-title">Pre-lesson quiz</h2><p data-quiz-lesson></p></div><button type="button" class="teacher-close" aria-label="Close pre-lesson quiz">×</button></header><div class="lesson-quiz-content"><p data-quiz-status role="status"></p><p data-quiz-error role="alert" hidden></p><div data-quiz-body></div></div>';
  document.body.append(dialog);const $=s=>dialog.querySelector(s);
  let route='',classId='',lessonId='',data=null,busy=false,dirty=false,changed=false,opened=false,trigger,epoch=0,workbench=null,player=null,pollWatcher=null;
  function loadPollResults(){
    const requestedRoute=route,version=epoch,revision=data.revision;
    return api(requestedRoute).then(result=>{if(version!==epoch||result.revision!==revision)throw Error('This quiz has changed.');return result.polls||[];});
  }
  function render(){
    $('[data-quiz-lesson]').textContent=data.lessonTitle;
    $('#lesson-quiz-title').textContent=data.teacher?'Set pre-lesson quiz':data.quiz?.title || 'Pre-lesson quiz';
    dialog.classList.toggle('quiz-studio-dialog',Boolean(data.teacher));
    dialog.classList.toggle('quiz-player-dialog',!data.teacher && Boolean(data.active));
    workbench?.destroy();workbench=null;player?.destroy();player=null;pollWatcher?.destroy();pollWatcher=null;
    if(data.teacher){
      $('#lesson-quiz-title').textContent='Quiz studio';
      workbench=createQuizWorkbench({root:$('[data-quiz-body]'),classId,lessonId,data,onBusy:value=>{busy=value;$('.teacher-close').disabled=value;},onDirty:value=>dirty=value,onChanged:()=>changed=true,onStatus:message=>$('[data-quiz-status]').textContent=message,onError:error});
      return;
    }
    if(!data.quiz){$('[data-quiz-body]').textContent='No quiz has been assigned yet.';return;}
    const quiz=data.quiz,graded=gradedCount(quiz.questions),hasPolls=quiz.questions.some(isPoll);
    if(data.active && !data.cancelled){
      $('[data-quiz-body]').replaceChildren();const holder=document.createElement('div');$('[data-quiz-body]').append(holder);
      const attemptId=data.active;
      player=createQuizPlayer({root:holder,quiz,classColours:data.classPalette,classId,progress:data.progress,loadPollResults,onDirty:value=>dirty=value,
        onAnswer:async answer=>{const result=await saveProgress({action:'answer',attemptId,...answer});return result.feedback;},
        onFinish:async({reflection})=>{if(quiz.reflectionPrompt)await saveProgress({action:'reflection',attemptId,reflection});render();$('[data-quiz-status]').textContent=graded?'Quiz complete. Your first score is saved on the course timeline.':'Responses saved. Polls are not graded.';}});
      return;
    }
    $('[data-quiz-body]').innerHTML=`<div class="quiz-result-panel">${data.result.latest?`<h3 class="quiz-completion">${graded?'✦ Preparation complete':'Responses saved'}</h3>${quizScoreHTML(data.result)}`:`<h3>${graded?'Ready for your reading check?':'Share your thoughts'}</h3><p>${quizCountLabel(quiz.questions)}. ${graded?'Use your book and take your time. Your first completed score will be recorded.':'There are no right or wrong answers. Your first response to each poll counts.'}</p>`}${data.cancelled?'<p>This lesson is cancelled. Saved results are available below.</p>':!graded&&data.result.latest?'':data.result.attemptCount>=20?'<p>You have completed all 20 available attempts.</p>':`<button type="button" class="teacher-button" data-start-quiz>${data.result.latest?'Replay quiz':graded?'Start quiz':'Start poll'}</button>`}</div>${hasPolls&&data.result.latest?'<section class="quiz-poll-results" data-student-poll-results></section>':''}${data.review&&graded?'<button type="button" class="teacher-button secondary" data-student-flashcards>Practise flashcards</button><div data-flashcard-practice></div>':''}${data.attempts.map((a,i)=>`<details class="quiz-attempt-review" ${i===0?'open':''}><summary>${a.total?`Attempt ${data.attempts.length-i} · ${a.score}/${a.total} · ${a.percentage}%`:'Response submitted · Not graded'}</summary><ol>${quiz.questions.map((q,n)=>attemptQuestion(q,data.review[n],a.answers[n])).join('')}</ol>${a.reflection?`<h4>Your question for class</h4><p class="feedback-homework">${escape(a.reflection)}</p>`:''}</details>`).join('')}`;
    const pollRoot=$('[data-student-poll-results]');if(pollRoot)pollWatcher=watchPollResults({root:pollRoot,load:loadPollResults});
  }
  function error(message=''){$('[data-quiz-error]').textContent=message;$('[data-quiz-error]').hidden=!message;}
  async function save(body,rethrow=false){
    if(busy)return;busy=true;error();const version=epoch,controls=[...dialog.querySelectorAll('button,input,select,textarea')],disabled=controls.map(el=>el.disabled);controls.forEach(el=>el.disabled=true);$('[data-quiz-status]').textContent='Saving…';
    try{
      const result=await api(route,{...body,revision:data.revision});if(version!==epoch)return;
      data=result;dirty=false;changed=true;render();$('[data-quiz-status]').textContent=body.action==='save'?'Quiz assigned to this lesson.':body.action==='submit'?'Quiz submitted. Your score is saved on the course timeline.':'';
    }catch(e){if(version===epoch){error(e.message);$('[data-quiz-status]').textContent='Your entries are still here. Try again when ready.';}if(rethrow)throw e;}
    finally{if(version===epoch){busy=false;controls.forEach((el,i)=>el.disabled=disabled[i]);$('.teacher-close').disabled=false;}}
  }
  async function saveProgress(body){
    if(busy)throw Error('Please wait for your answer to save.');
    busy=true;$('.teacher-close').disabled=true;error();const version=epoch;
    try{const result=await api(route,{...body,revision:data.revision});if(version===epoch){data=result;dirty=false;changed=true;}return result;}
    finally{if(version===epoch){busy=false;$('.teacher-close').disabled=false;}}
  }
  function finishClose(){
    if(!opened||dialog.open)return;
    opened=false;epoch++;workbench?.destroy();workbench=null;player?.destroy();player=null;pollWatcher?.destroy();pollWatcher=null;data=null;dirty=false;$('[data-quiz-body]').replaceChildren();trigger?.focus();if(changed){changed=false;document.dispatchEvent(new CustomEvent('inkwire:quiz-changed',{detail:{classId,lessonId}}));}
  }
  function close(){if(busy)return;if(dirty && !confirm('Close without submitting your unsaved quiz entries?'))return;dialog.close();finishClose();}
  $('.teacher-close').onclick=close;dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('close',finishClose);
  dialog.addEventListener('input',event=>{if(event.target.closest('[data-quiz-editor],[data-quiz-attempt]'))dirty=true;});
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('button');if(!button || busy)return;
    if(button.hasAttribute('data-student-flashcards')){
      const holder=document.createElement('div');$('[data-flashcard-practice]').replaceChildren(holder);createFlashcards({root:holder,classColours:data.classPalette,classId,quiz:{...data.quiz,questions:data.quiz.questions.map((q,i)=>({...q,...data.review[i]}))}});holder.scrollIntoView({block:'start'});
    }
    if(button.hasAttribute('data-start-quiz'))save({action:'start',attemptId:requestId()});
  });
  window.addEventListener('beforeunload',event=>{if(dialog.open && (busy || dirty)){event.preventDefault();event.returnValue='';}});
  return shared={async open(id,lesson,button){
    if(dialog.open)return;classId=id;lessonId=lesson;trigger=button;changed=false;dirty=false;data=null;opened=true;error();$('[data-quiz-status]').textContent='Loading quiz…';$('[data-quiz-body]').replaceChildren();route=`/api/lesson-quizzes/classes/${id}/lessons/${lesson}`;const version=++epoch;dialog.showModal();
    try{const result=await api(route);if(version!==epoch)return;data=result;render();$('[data-quiz-status]').textContent='';}catch(e){if(version===epoch){error(e.message);$('[data-quiz-status]').textContent='Close and reopen to try again.';}}
  }};
}
