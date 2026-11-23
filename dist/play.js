import {api,escape} from './workspace-shared.js';
const root=document.querySelector('#quiz-join-root'),classroom=document.querySelector('[data-classroom]');
const normalise=value=>value.toUpperCase().replace(/[\s-]/g,'');
let code=normalise(new URLSearchParams(location.hash.slice(1)).get('code')||''),account=null,busy=false,version=0;
const valid=()=>/^[A-HJ-NP-Z2-9]{8}$/.test(code),accountURL=student=>'/account'+(student?'?mode=student':'')+'#join=quiz.'+code;
function entry(message=''){
  root.innerHTML=`<p class="quiz-join-eyebrow">READY TO JOIN?</p><h1>Join a quiz</h1><p class="quiz-join-muted">Enter the game code your teacher shared.</p><form><label for="game-code">Game code</label><input id="game-code" name="code" maxlength="20" required autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABCD EFGH" value="${escape(code)}"><button type="submit" class="quiz-join-primary">Join quiz</button></form><p class="quiz-join-muted">Use your class account on any device. Your saved progress comes with you.</p><p role="alert">${escape(message)}</p>`;
  root.querySelector('form').onsubmit=e=>{e.preventDefault();code=normalise(new FormData(e.currentTarget).get('code'));if(!valid()){entry('Enter the eight-character code from your teacher.');$('#game-code').focus();return;}history.replaceState(null,'',location.pathname+'#code='+code);join();};
}
const $=s=>root.querySelector(s);
function otherCode(){code='';history.replaceState(null,'',location.pathname);entry();$('#game-code').focus();}
function signin(){
  classroom.hidden=true;
  root.innerHTML=`<p class="quiz-join-eyebrow">ONE MORE STEP</p><h1>Use your student account</h1><p>Sign in to join this quiz and keep your progress across devices.</p><div class="quiz-join-actions"><a class="quiz-join-primary" href="${accountURL(false)}">Sign in</a><a href="${accountURL(true)}">Use student username</a></div><p class="quiz-join-muted">Use the account your teacher or parent set up for this class.</p><button type="button" data-other-code>Enter another code</button>`;
  $('[data-other-code]').onclick=otherCode;
}
async function join(){
  if(busy)return;if(!valid())return entry(code?'Enter the eight-character code from your teacher.':'');
  busy=true;const current=++version;root.innerHTML='<h1>Joining your quiz</h1><p role="status">Checking your class account…</p>';
  try{
    account=await api('/api/account');if(current!==version)return;
    classroom.hidden=account.role!=='student';
    if(account.role!=='student'){
      root.innerHTML='<h1>Use a student account</h1><p>This link is for students enrolled in the class. Teachers can use Preview game in Quiz studio.</p><button type="button" class="quiz-join-primary" data-switch-account>Switch account</button><button type="button" data-other-code>Enter another code</button><p role="alert" data-join-error></p>';
      $('[data-other-code]').onclick=otherCode;
      $('[data-switch-account]').onclick=async e=>{e.currentTarget.disabled=true;try{await api('/api/accounts/signout',{});location.assign(accountURL(false));}catch(error){$('[data-join-error]').textContent=error.message;e.target.disabled=false;}};
      return;
    }
    const result=await api('/api/quiz-join',{code});if(current!==version)return;
    root.innerHTML=`<p class="quiz-join-eyebrow">YOU’RE IN</p><h1>${escape(result.title)}</h1><p class="quiz-join-muted">Your answers are saved as you go. Reopen to continue or review your results.</p><button type="button" class="quiz-join-primary" data-open-quiz>Open quiz</button><button type="button" data-other-code>Enter another code</button><p data-join-error role="alert"></p>`;
    const {createLessonQuiz}=await import('./lesson-quiz.js?v=20261123-question-types');if(current!==version)return;
    const player=createLessonQuiz();
    // Resolve the code each time it is reopened so an expired or revoked link is not reused.
    $('[data-open-quiz]').onclick=()=>join();$('[data-other-code]').onclick=otherCode;
    await player.open(result.classId,result.lessonId,$('[data-open-quiz]'));
  }catch(error){
    if(current!==version)return;
    if(error.status===401){signin();return;}
    entry(error.message);
  }finally{if(current===version)busy=false;}
}
window.addEventListener('hashchange',()=>location.reload());
if(valid())join();else entry();
