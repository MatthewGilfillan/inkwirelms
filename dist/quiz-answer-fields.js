import {escape} from './workspace-shared.js';
import {isPoll,questionType} from './quiz-types.mjs?v=20261123-question-types';

export function quizAnswerFields(question,answer,feedback){
  const disabled=feedback?'disabled':'',type=questionType(question);
  if(type==='fill_blank')return `<label class="quiz-written-answer">Your answer
    <input type="text" maxlength="500" autocomplete="off" data-quiz-fill value="${escape(answer)}" ${feedback?'readonly':''}>
    </label>`;
  if(type==='reorder')return `<div class="quiz-order-answer">
    <p>Arrange the items in the correct order.</p><ol>${answer.map((item,i)=>`<li>
      <span>${escape(item)}</span><div>
      <button type="button" data-order-from="${i}" data-order-step="-1" aria-label="Move ${escape(item)} up" ${feedback||i===0?'disabled':''}>↑</button>
      <button type="button" data-order-from="${i}" data-order-step="1" aria-label="Move ${escape(item)} down" ${feedback||i===answer.length-1?'disabled':''}>↓</button>
    </div></li>`).join('')}</ol></div>`;
  if(type==='match')return `<div class="quiz-match-answer"><p>Choose one match for each item. Use each answer once.</p>
    ${question.left.map((item,i)=>`<label><span>${escape(item)}</span><select ${disabled} data-quiz-match="${i}">
    <option value="">Choose a match</option>${question.options.map(option=>`<option value="${escape(option)}" ${option===answer?.[i]?'selected':''}>${escape(option)}</option>`).join('')}
    </select></label>`).join('')}
    <p data-match-status role="status"></p>
  </div>`;

  const multiple=type==='multiple_select',poll=isPoll(question);
  return `${multiple?'<p class="quiz-multi-instruction">Select all answers that apply.</p>':''}
    <div class="quiz-game-answers" role="group" aria-label="Answer choices">${question.options.map((option,n)=>{
      const selected=multiple?answer?.includes(n):answer===n;
      const correct=multiple?feedback?.correctIndices?.includes(n):n===feedback?.correctIndex;
      const state=!feedback?'':poll?(selected?' is-voted':' is-other'):correct?' is-correct':selected?' is-incorrect':' is-other';
      const mark=feedback?(poll?(selected?'✓':''):correct?'✓':selected?'×':''):selected?'✓':'';
      return `<button type="button" class="quiz-answer answer-${n%4}${state}" data-answer="${n}" aria-pressed="${Boolean(selected)}" ${disabled}>
        <span class="quiz-answer-letter">${'ABCDEF'[n]}</span><span>${escape(option)}</span><span class="quiz-answer-check" aria-hidden="true">${mark}</span></button>`;
    }).join('')}</div>`;
}
