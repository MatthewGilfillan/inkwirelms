import {escape} from './workspace-shared.js';
import {isPoll,questionType,questionTypes,trueFalseOptions,quizAnswerKey,quizAnswerText,studentQuestion} from './quiz-types.mjs?v=20261123-question-types';

export function blankQuestion(type='multiple_choice', previous={}){
  const base={prompt:previous.prompt||'',explanation:previous.explanation||''};
  switch(type){
    case 'poll':return {type,prompt:base.prompt,options:previous.options||['','']};
    case 'true_false':return {...base,type,options:[...trueFalseOptions],correctIndex:-1};
    case 'multiple_select':return {...base,type,options:previous.options||['',''],correctIndices:[]};
    case 'fill_blank':return {...base,type,acceptedAnswers:[]};
    case 'reorder':return {...base,type,items:[]};
    case 'match':return {...base,type,pairs:[{left:'',right:''},{left:'',right:''}]};
    default:return {...base,options:previous.options?.slice(0,4)||['',''],correctIndex:previous.prompt?-1:0};
  }
}

export const optionLines=field=>field.value.split('\n').map(value=>value.trim()).filter(Boolean);
export function multipleSelectKeys(options, keys=[]){
  return options.map((option,i)=>`<label class="quiz-key-checkbox"><input type="checkbox" data-correct-choice value="${i}"
    ${keys.includes(i)?'checked':''}> ${escape(option)}</label>`).join('');
}

function matchingRows(pairs){
  return pairs.map((pair,i)=>`<div class="quiz-pair-row" data-match-row>
    <label>Item ${i+1}<input type="text" maxlength="500" data-match-left value="${escape(pair.left)}"></label>
    <label>Match ${i+1}<input type="text" maxlength="500" data-match-right value="${escape(pair.right)}"></label>
    <button type="button" class="text-button" data-remove-match aria-label="Remove pair ${i+1}" ${pairs.length<=2?'disabled':''}>Remove</button>
  </div>`).join('');
}

function questionFields(question,type){
  if(type==='fill_blank')return `<label>Accepted answers <small>One spelling or equivalent answer per line</small>
    <textarea data-blank-answers rows="3">${escape(question.acceptedAnswers.join('\n'))}</textarea></label>`;
  if(type==='reorder')return `<label>Items in the correct order <small>2–8 items, one per line</small>
    <textarea data-order-items rows="4">${escape(question.items.join('\n'))}</textarea></label>`;
  if(type==='match')return `<div class="quiz-matching-editor">${matchingRows(question.pairs)}
    <button type="button" class="text-button" data-add-match ${question.pairs.length>=8?'disabled':''}>Add pair</button></div>`;
  const options=type==='true_false'?trueFalseOptions:question.options;
  const optionLimit=['poll','multiple_select'].includes(type)?6:4;
  const correct=`<label>Correct choice<select data-question-correct>
    <option value="-1">Choose an answer</option>${(type==='true_false'?trueFalseOptions:['Choice 1 (A)','Choice 2 (B)','Choice 3 (C)','Choice 4 (D)']).map((label,n)=>
    `<option value="${n}" ${question.correctIndex===n?'selected':''}>${label}</option>`).join('')}</select></label>`;
  if(type==='true_false')return correct;
  return `<div class="quiz-editor-columns">
    <label>Answer choices <small>2–${optionLimit} choices, one per line</small>
      <textarea data-question-options rows="4" required>${escape(options.join('\n'))}</textarea></label>
    ${isPoll(question)?'<p class="quiz-poll-message">One choice per student. Share the class results when you’re ready.</p>':type==='multiple_select'
      ?`<div><strong>Correct choices</strong><div data-multiple-select-keys>${multipleSelectKeys(options,question.correctIndices)}</div></div>`:correct}
  </div>`;
}

export function questionEditor(question,i){
  const type=questionType(question);
  return `<fieldset class="quiz-edit-question" data-question-kind="${type}">
    <legend>Question ${i+1}</legend>
    <div class="quiz-card-meta"><label>Type<select data-question-type>${Object.entries(questionTypes).map(([key,label])=>
      `<option value="${key}" ${key===type?'selected':''}>${label} · ${key==='poll'?'not graded':'1 point'}</option>`).join('')}</select></label>
      <div><button type="button" data-move="-1" aria-label="Move question ${i+1} up">↑</button>
      <button type="button" data-move="1" aria-label="Move question ${i+1} down">↓</button>
      <button type="button" data-duplicate aria-label="Duplicate question ${i+1}">Duplicate</button></div>
    </div>
    <label>${isPoll(question)?'Poll prompt':'Question'}<textarea data-question-prompt maxlength="1000" required rows="2">${escape(question.prompt)}</textarea></label>
    ${questionFields(question,type)}
    ${isPoll(question)?'':`<label>Answer explanation <small>Optional, shown after submission</small>
      <textarea data-question-explanation maxlength="1500" rows="2">${escape(question.explanation||'')}</textarea></label>`}
    <button type="button" class="text-button danger-text" data-remove-question>Remove question</button>
  </fieldset>`;
}

export function readQuizQuestion(card){
  const field=selector=>card.querySelector(selector),type=card.dataset.questionKind;
  const prompt=field('[data-question-prompt]').value;
  const explanation=field('[data-question-explanation]')?.value||'';
  const base={type,prompt,explanation};
  switch(type){
    case 'fill_blank':return {...base,acceptedAnswers:optionLines(field('[data-blank-answers]'))};
    case 'reorder':return {...base,items:optionLines(field('[data-order-items]'))};
    case 'match':return {...base,pairs:[...card.querySelectorAll('[data-match-row]')].map(row=>({
      left:row.querySelector('[data-match-left]').value,right:row.querySelector('[data-match-right]').value,
    }))};
    case 'multiple_select':return {...base,options:optionLines(field('[data-question-options]')),
      correctIndices:[...card.querySelectorAll('[data-correct-choice]:checked')].map(key=>Number(key.value))};
    case 'poll':return {type,prompt,options:optionLines(field('[data-question-options]'))};
    case 'true_false':return {...base,options:[...trueFalseOptions],correctIndex:Number(field('[data-question-correct]').value)};
    default:return {prompt,explanation,options:optionLines(field('[data-question-options]')),correctIndex:Number(field('[data-question-correct]').value)};
  }
}

export function quizReviewCard(question,index,showAnswers){
  const type=questionType(question),key=quizAnswerKey(question);
  const options=question.options?.length?question.options:(type==='reorder'&&!showAnswers?studentQuestion(question).options:null);
  const values=options?.map((option,n)=>{
    const correct=showAnswers&&(Array.isArray(key)?key.includes(n):key===n);
    return `<div class="${correct?'is-correct':''}"><span>${correct?'✓':'ABCDEFGH'[n]}</span>${escape(option)}</div>`;
  }).join('');
  const keyText=showAnswers&&!options&&key?quizAnswerText(question,key):'';
  return `<article class="quiz-review-card"><p class="quiz-card-meta">${index+1}. ${questionTypes[type]} · ${isPoll(question)?'Not graded':'1 point'}</p>
    <h3>${escape(question.prompt)}</h3>
    ${values?`<div class="quiz-review-options">${values}</div>`:''}
    ${keyText?`<p class="quiz-review-key"><strong>Answer</strong>\n${escape(keyText)}</p>`:''}
    ${showAnswers&&(key===-1||Array.isArray(key)&&!key.length)?'<p class="quiz-notice">Choose the correct answer before assigning.</p>':''}
    ${showAnswers&&question.explanation?`<p class="quiz-explanation">${escape(question.explanation)}</p>`:''}
    </article>`;
}
