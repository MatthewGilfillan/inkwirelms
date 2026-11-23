import {isPoll,gradedCount} from './quiz-types.mjs';
import {watchPollResults} from './quiz-polls.js';
import {escape} from './workspace-shared.js';
import {applyQuizAppearance} from './quiz-appearance.mjs';

// User-supplied looping soundtrack and separate, quiet synthesised effects.
// Music starts only after the student enables it.
function createAudio(onMusicError){
  let context=null,music=false,effects=true,closed=false,musicRevision=0;
  const track=new Audio('/assets/quiz-lofi-chill.mp3');track.dataset.quizMusic='';track.hidden=true;track.preload='none';track.loop=true;track.volume=.2;
  const failed=()=>{if(closed || !music)return;music=false;track.pause();onMusicError();};
  track.addEventListener('error',failed);
  const visibility=()=>{if(document.hidden)track.pause();else if(music && !closed)track.play().catch(failed);};
  document.addEventListener('visibilitychange',visibility);
  function ready(){
    if(closed)return false;
    try{context ||= new (window.AudioContext || window.webkitAudioContext)();context.resume().catch(()=>{});return true;}catch{return false;}
  }
  function tone(frequency,duration=.14,volume=.045,delay=0){
    if(!context || document.hidden || context.state==='closed')return;
    const start=context.currentTime+delay,osc=context.createOscillator(),gain=context.createGain();osc.type='sine';osc.frequency.value=frequency;
    gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(volume,start+.02);gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
    osc.connect(gain);gain.connect(context.destination);osc.start(start);osc.stop(start+duration+.02);osc.onended=()=>{osc.disconnect();gain.disconnect();};
  }
  return {
    element:track,
    effect(success=false){if(effects && ready()){if(success==='incorrect'){tone(293.66,.2,.035);tone(261.63,.24,.03,.15);}else{tone(success?523.25:392);if(success){tone(659.25,.18,.04,.12);tone(783.99,.25,.04,.24);}}}},
    effects(value){effects=value;if(value)this.effect();},
    async music(value){
      const revision=++musicRevision;music=value;if(!value){track.pause();return true;}
      try{await track.play();return revision===musicRevision && music && !closed;}
      catch{if(revision===musicRevision)failed();return false;}
    },
    volume(value){track.volume=Math.min(1,Math.max(0,value));},
    destroy(){closed=true;music=false;musicRevision++;document.removeEventListener('visibilitychange',visibility);track.pause();track.removeAttribute('src');track.load();track.remove();context?.close().catch(()=>{});context=null;},
  };
}

export function createQuizPlayer({root,quiz,classColours=null,classId='',preview=false,progress=[],onAnswer,onFinish,loadPollResults,onDirty=()=>{}}){
  const feedbacks=Array(quiz.questions.length).fill(null),answers=Array(quiz.questions.length).fill(null);
  for(const saved of progress){feedbacks[saved.questionIndex]=saved;answers[saved.questionIndex]=saved.answerIndex;}
  let index=Math.min(progress.length,quiz.questions.length-1),reflection='',pending=false,alive=true,timer=null,pollWatcher=null,pace=0,deadline=0,music=false,musicRequest=0,effects=true,motion=!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $=s=>root.querySelector(s),events=new AbortController();
  const audio=createAudio(()=>{music=false;if(!alive)return;$('[data-music]').textContent='Music off';$('[data-music]').setAttribute('aria-pressed','false');$('[data-music-status]').textContent='Music could not play. Tap Music to try again.';});
  const listen=(type,fn)=>root.addEventListener(type,fn,{signal:events.signal});
  root.innerHTML=`<section class="quiz-game" data-theme="inkwire"><div class="quiz-game-top"><span class="quiz-game-brand">INK WIRE <small>${preview?'TEACHER PREVIEW':'READ • THINK • DISCOVER'}</small></span><div class="quiz-game-settings"><button type="button" data-music aria-pressed="false">Music off</button><button type="button" data-sounds aria-pressed="true">Sound on</button><button type="button" data-motion aria-pressed="${motion}">Motion ${motion?'on':'off'}</button></div></div><div class="quiz-music-controls"><span>Lofi Chill · looping soundtrack</span><label class="quiz-volume">Volume <input type="range" min="0" max="100" value="20" step="5" data-music-volume aria-label="Music volume"><output data-music-volume-value>20%</output></label></div><p data-music-status role="status"></p><div data-game-stage></div></section>`;
  const game=$('.quiz-game');applyQuizAppearance(game,quiz.appearance,classColours,classId);game.append(audio.element);game.classList.toggle('reduce-motion',!motion);
  function stopTimer(){clearInterval(timer);timer=null;}
  function startTimer(){stopTimer();deadline=Date.now()+pace*1000;const tick=()=>{if(!$('[data-pace-left]'))return;const remaining=Math.max(0,Math.ceil((deadline-Date.now())/1000));$('[data-pace-left]').textContent=pace?(remaining?remaining+'s':'Take your time'):'No time limit';if(!remaining)stopTimer();};tick();if(pace)timer=setInterval(tick,250);}
  function render(){
    stopTimer();pollWatcher?.destroy();pollWatcher=null;const q=quiz.questions[index],poll=isPoll(q),feedback=feedbacks[index],correct=!poll&&feedback?.answerIndex===feedback?.correctIndex,complete=feedbacks.filter(Boolean).length;
    $('[data-game-stage]').innerHTML=`<div class="quiz-game-progress"><span>${poll?'Poll':'Question'} ${index+1} of ${quiz.questions.length}${poll?' · Not graded':''}</span><progress value="${complete}" max="${quiz.questions.length}" aria-label="Answers submitted"></progress><span data-pace-left>${feedback?'Response submitted':'No time limit'}</span></div><h3 class="quiz-game-question" tabindex="-1">${escape(q.prompt)}</h3><div class="quiz-game-answers" role="group" aria-label="Answer choices">${q.options.map((option,n)=>`<button type="button" class="quiz-answer answer-${n%4}${feedback?(poll?(n===feedback.answerIndex?' is-voted':' is-other'):n===feedback.correctIndex?' is-correct':n===feedback.answerIndex?' is-incorrect':' is-other'):''}" data-answer="${n}" aria-pressed="${answers[index]===n}" ${feedback?'disabled':''}><span class="quiz-answer-letter">${'ABCDEF'[n]}</span><span>${escape(option)}</span><span class="quiz-answer-check" aria-hidden="true">${feedback?(poll?(n===feedback.answerIndex?'✓':''):n===feedback.correctIndex?'✓':n===feedback.answerIndex?'×':''):answers[index]===n?'✓':''}</span></button>`).join('')}</div>${feedback?`<section class="quiz-answer-feedback ${poll?'is-poll':correct?'is-correct':'is-incorrect'}" role="status" tabindex="-1"><strong class="quiz-feedback-word"><span aria-hidden="true">${poll?'✓':correct?'✓':'×'}</span> ${poll?'Response saved':correct?'Correct':'Incorrect'}</strong>${poll?'<p>Thanks for sharing your view. Polls are not graded.</p>':`<p><b>Correct answer:</b> ${escape(q.options[feedback.correctIndex])}</p>${feedback.explanation?`<p>${escape(feedback.explanation)}</p>`:''}`}<small>${preview?'Preview only':poll?'Your first response counts in the class results.':complete===quiz.questions.length?'Quiz complete · your score is saved.':'Answer saved.'}</small></section>${poll?'<div data-poll-results></div>':''}`:''}<p data-game-error role="alert"></p><div class="quiz-game-footer"><button type="button" data-previous ${index?'':'disabled'}>Previous</button><label class="quiz-pace">Practice pace<select data-pace ${feedback?'disabled':''}><option value="0">Untimed</option>${[30,60,90].map(n=>`<option value="${n}" ${pace===n?'selected':''}>${n} seconds</option>`).join('')}</select></label>${feedback?`<button type="button" class="game-next" data-next>${index===quiz.questions.length-1?'See results':'Continue'} →</button>`:`<button type="button" class="game-next" data-submit-answer ${answers[index]===null?'disabled':''}>${poll?'Submit response':'Submit answer'}</button>`}</div><p class="quiz-game-caption">${poll?'One response per student counts. Polls never change your grades.':preview?'Preview only · no student score is recorded. The pace timer never reduces your score.':'Your first completed score is recorded. Replays are for practice. The pace timer never reduces your score.'}</p>`;
    if(feedback&&poll){const questionIndex=index;pollWatcher=watchPollResults({root:$('[data-poll-results]'),load:loadPollResults,select:polls=>polls.filter(p=>p.questionIndex===questionIndex),preview});}
    if(!feedback)startTimer();
  }
  function finish(){
    stopTimer();pollWatcher?.destroy();pollWatcher=null;const total=gradedCount(quiz.questions),score=feedbacks.filter((f,i)=>!isPoll(quiz.questions[i])&&f?.answerIndex===f?.correctIndex).length;
    $('[data-game-stage]').innerHTML=`<div class="quiz-game-finish quiz-celebrate"><span class="quiz-game-spark" aria-hidden="true">✦</span><h3 tabindex="-1">${preview?'Preview complete':total?'Quiz complete':'Responses saved'}</h3><p class="quiz-game-score">${total?score+' / '+total:'Not graded'}</p><p>${preview?'No student score was recorded.':total?'Your score is saved. Polls do not affect it. Your first score stays on the lesson timeline when you replay.':'Thanks for sharing your views. Polls do not affect your grades.'}</p>${!preview && quiz.reflectionPrompt?`<label>${escape(quiz.reflectionPrompt)} <small>Optional; not scored</small><textarea data-player-reflection maxlength="2000" rows="3">${escape(reflection)}</textarea></label>`:''}<p data-game-error role="alert"></p><button type="button" class="game-next" ${preview?'data-replay':'data-finish-player'}>${preview?'Play again':quiz.reflectionPrompt?'Save reflection & view results':'View results'}</button></div>`;
    if(!preview&&quiz.questions.some(isPoll)){const holder=document.createElement('div');$('[data-game-stage]').append(holder);pollWatcher=watchPollResults({root:holder,load:loadPollResults});}
    $('[data-game-stage] h3').focus();
  }
  listen('click',async event=>{
    const button=event.target.closest('button');if(!button || pending || !alive)return;
    if(button.hasAttribute('data-music')){
      music=!music;const request=++musicRequest;$('[data-music-status]').textContent='';button.textContent='Music '+(music?'on':'off');button.setAttribute('aria-pressed',music);
      const enabled=await audio.music(music);if(alive && request===musicRequest && !enabled){music=false;button.textContent='Music off';button.setAttribute('aria-pressed','false');}
    }
    if(button.hasAttribute('data-sounds')){effects=!effects;audio.effects(effects);button.textContent='Sound '+(effects?'on':'off');button.setAttribute('aria-pressed',effects);}
    if(button.hasAttribute('data-motion')){motion=!motion;game.classList.toggle('reduce-motion',!motion);button.textContent='Motion '+(motion?'on':'off');button.setAttribute('aria-pressed',motion);}
    if(button.hasAttribute('data-answer') && !feedbacks[index]){answers[index]=Number(button.dataset.answer);audio.effect();onDirty(true);root.querySelectorAll('[data-answer]').forEach(el=>{const selected=Number(el.dataset.answer)===answers[index];el.setAttribute('aria-pressed',selected);el.querySelector('.quiz-answer-check').textContent=selected?'✓':'';});$('[data-submit-answer]').disabled=false;}
    if(button.hasAttribute('data-submit-answer') && answers[index]!==null && !feedbacks[index]){
      pending=true;button.disabled=true;button.textContent='Submitting…';$('[data-game-error]').textContent='';
      try{
        const feedback=preview?(isPoll(quiz.questions[index])?{type:'poll',questionIndex:index,answerIndex:answers[index]}:{questionIndex:index,answerIndex:answers[index],correctIndex:quiz.questions[index].correctIndex,explanation:quiz.questions[index].explanation}):await onAnswer({questionIndex:index,answerIndex:answers[index]});
        if(!alive)return;feedbacks[index]=feedback;answers[index]=feedback.answerIndex;onDirty(false);audio.effect(isPoll(quiz.questions[index])?false:feedback.answerIndex===feedback.correctIndex?true:'incorrect');render();$('.quiz-answer-feedback').focus();
      }catch(e){if(alive){$('[data-game-error]').textContent=e.message;button.disabled=false;button.textContent=isPoll(quiz.questions[index])?'Submit response':'Submit answer';}}
      finally{pending=false;}
    }
    if(button.hasAttribute('data-next') && feedbacks[index]){if(index===quiz.questions.length-1)finish();else{index++;render();$('.quiz-game-question').focus();}}
    if(button.hasAttribute('data-previous') && index){index--;render();$('.quiz-game-question').focus();}
    if(button.hasAttribute('data-finish-player')){
      reflection=$('[data-player-reflection]')?.value || '';pending=true;button.disabled=true;
      try{await onFinish({reflection});}catch(e){if(alive){$('[data-game-error]').textContent=e.message;button.disabled=false;}}finally{pending=false;}
    }
    if(button.hasAttribute('data-replay')){answers.fill(null);feedbacks.fill(null);index=0;render();$('.quiz-game-question').focus();}
  });
  listen('input',event=>{if(event.target.matches('[data-player-reflection]'))onDirty(true);if(event.target.matches('[data-music-volume]')){audio.volume(Number(event.target.value)/100);$('[data-music-volume-value]').textContent=event.target.value+'%';}});
  listen('change',event=>{if(event.target.matches('[data-pace]')){pace=Number(event.target.value);startTimer();}});
  render();
  return {destroy(){alive=false;events.abort();stopTimer();pollWatcher?.destroy();audio.destroy();}};
}

export function createFlashcards({root,quiz,classColours=null,classId=''}){
  const cards=quiz.questions.filter(q=>!isPoll(q)&&Number.isInteger(q.correctIndex) && q.correctIndex>=0 && q.options[q.correctIndex]).map(q=>({front:q.prompt,back:q.options[q.correctIndex],explanation:q.explanation}));
  let deck=cards.map((_,i)=>i),index=0,flipped=false,again=new Set(),reviewed=new Set();
  const events=new AbortController();
  const shuffle=()=>{for(let i=deck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]];}};
  const paint=()=>{const el=root.querySelector('.flashcards');if(el)applyQuizAppearance(el,quiz.appearance,classColours,classId);};
  function render(){
    if(!cards.length){root.innerHTML='<p>Add correct answers to create flashcards.</p>';return;}
    if(index>=deck.length){root.innerHTML=`<section class="flashcards"><h3 tabindex="-1">Practice complete</h3><p>${reviewed.size} cards reviewed · ${again.size} to practise again.</p><button type="button" class="teacher-button" data-again ${again.size?'':'disabled'}>Practise again</button> <button type="button" class="teacher-button secondary" data-all>All cards</button></section>`;paint();return;}
    const card=cards[deck[index]];root.innerHTML=`<section class="flashcards"><div class="quiz-toolbar"><strong>Card ${index+1} of ${deck.length}</strong><button type="button" class="text-button" data-shuffle>Shuffle cards</button></div><button type="button" class="flashcard ${flipped?'is-flipped':''}" data-flip aria-label="${flipped?'Show question':'Reveal answer'}"><small>${flipped?'ANSWER':'QUESTION / TERM'}</small><span>${escape(flipped?card.back:card.front)}</span>${flipped && card.explanation?`<p>${escape(card.explanation)}</p>`:''}<small>${flipped?'Click to see the question':'Click or press Enter to flip'}</small></button><div class="flashcard-navigation"><button type="button" data-card-previous ${index?'':'disabled'}>← Previous card</button><button type="button" data-reveal-card>${flipped?'Show question':'Reveal answer'}</button><button type="button" data-card-next ${index<deck.length-1?'':'disabled'}>Next card →</button></div><div class="flashcard-actions"><button type="button" class="teacher-button secondary" data-card-again ${flipped?'':'disabled'}>Practise again</button><button type="button" class="teacher-button" data-card-known ${flipped?'':'disabled'}>Got it ✓</button></div><p class="quiz-game-caption">${flipped?'Choose how well you know this card.':'Reveal the answer to choose Got it or Practise again.'} Practice does not change your quiz score.</p></section>`;paint();
  }
  root.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b||b.disabled)return;
    if(b.hasAttribute('data-flip')||b.hasAttribute('data-reveal-card'))flipped=!flipped;
    else if(b.hasAttribute('data-card-previous')||b.hasAttribute('data-card-next')){index+=b.hasAttribute('data-card-next')?1:-1;flipped=false;}
    else if(b.hasAttribute('data-card-again') || b.hasAttribute('data-card-known')){
      if(!flipped)return;
      b.hasAttribute('data-card-again')?again.add(deck[index]):again.delete(deck[index]);reviewed.add(deck[index]);
      const next=deck.findIndex((id,i)=>i>index&&!reviewed.has(id));index=next<0?deck.findIndex(id=>!reviewed.has(id)):next;if(index<0)index=deck.length;flipped=false;
    }
    else if(b.hasAttribute('data-shuffle')){shuffle();index=0;flipped=false;reviewed.clear();again.clear();}
    else if(b.hasAttribute('data-again')){deck=[...again];again.clear();reviewed.clear();index=0;flipped=false;}
    else if(b.hasAttribute('data-all')){deck=cards.map((_,i)=>i);again.clear();reviewed.clear();index=0;flipped=false;}
    else return;render();root.querySelector('[data-flip],h3')?.focus();
  },{signal:events.signal});render();
  return {destroy(){events.abort();}};
}
