import {cleanQuizAppearance} from '../dist/quiz-appearance.mjs';
import {isPoll} from '../dist/quiz-types.mjs';
const text=(value,max,label,optional=false)=>{
  if(typeof value!=='string' || value.length>max || (!optional && !value.trim()))throw Error(`Check ${label}.`);
  return value.trim();
};
export function validateQuiz(input,{draft=false}={}){
  const title=text(input.title,160,'the quiz title'),reflectionPrompt=text(input.reflectionPrompt,500,'the reflection prompt',true);
  if(!Array.isArray(input.questions) || !input.questions.length || input.questions.length>20)throw Error('Add 1–20 questions.');
  const questions=input.questions.map((q,i)=>{
    if(!q || (q.type!==undefined && !['poll','multiple_choice'].includes(q.type)))throw Error('Choose multiple choice or poll.');
    const poll=isPoll(q),prompt=text(q.prompt,1000,`question ${i+1}`);
    if(!Array.isArray(q.options) || q.options.length<2 || q.options.length>(poll?6:4))throw Error(poll?'Each poll needs 2–6 choices.':'Each question needs 2–4 answers.');
    const options=q.options.map(o=>text(o,500,`the answers for question ${i+1}`));
    if(new Set(options).size!==options.length)throw Error('Use different answers within each question.');
    if(poll)return {type:'poll',prompt,options};
    const explanation=text(q.explanation,1500,`the explanation for question ${i+1}`,true);
    if(!Number.isInteger(q.correctIndex) || q.correctIndex<(draft?-1:0) || q.correctIndex>=options.length)throw Error('Choose the correct answer for every question.');
    return {prompt,options,correctIndex:q.correctIndex,explanation};
  });
  return {title,questions,reflectionPrompt,...(input.appearance===undefined?{}:{appearance:cleanQuizAppearance(input.appearance)})};
}
