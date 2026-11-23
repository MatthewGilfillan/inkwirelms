import {cleanQuizAppearance} from './quiz-appearance.mjs';
import {normaliseBlank, questionType, questionTypes, trueFalseOptions} from './quiz-types.mjs?v=20261123-question-types';

const text=(value,max,label,optional=false)=>{
  if(typeof value!=='string'||value.length>max||(!optional&&!value.trim()))throw Error(`Check ${label}.`);
  return value.trim();
};
function list(values,min,max,label,normalise=value=>value){
  if(!Array.isArray(values)||values.length<min||values.length>max)throw Error(`Enter ${min===0?'up to '+max:min+'–'+max} ${label}.`);
  const parsed=values.map(value=>text(value,500,label));
  if(new Set(parsed.map(normalise)).size!==parsed.length)throw Error(`Use different ${label}.`);
  return parsed;
}
function validateQuestion(q,index,draft){
  if(!q||(q.type!==undefined&&(typeof q.type!=='string'||!Object.hasOwn(questionTypes,q.type))))throw Error('Choose a supported question type.');
  const type=questionType(q),prompt=text(q.prompt,1000,`question ${index+1}`);
  if(type==='poll')return {type,prompt,options:list(q.options,2,6,'poll choices')};
  const explanation=text(q.explanation,1500,`the explanation for question ${index+1}`,true);
  const graded={type,prompt,explanation};
  switch(type){
    case 'fill_blank':
      return {...graded,acceptedAnswers:list(q.acceptedAnswers,draft?0:1,8,'accepted answers',normaliseBlank)};
    case 'reorder':
      return {...graded,items:list(q.items,2,8,'items in the correct order')};
    case 'match': {
      if(!Array.isArray(q.pairs)||q.pairs.some(pair=>!pair))throw Error('Enter 2–8 complete matching pairs.');
      const left=list(q.pairs.map(pair=>pair.left),2,8,'left-hand items');
      const right=list(q.pairs.map(pair=>pair.right),2,8,'right-hand matches');
      return {...graded,pairs:left.map((item,i)=>({left:item,right:right[i]}))};
    }
    case 'multiple_select': {
      const options=list(q.options,2,6,'answer choices');
      const keys=q.correctIndices;
      if(!Array.isArray(keys)||(!draft&&!keys.length)||new Set(keys).size!==keys.length||
        keys.some(key=>!Number.isInteger(key)||key<0||key>=options.length))throw Error('Mark the correct choices for each multiple-select question.');
      return {...graded,options,correctIndices:[...keys].sort((a,b)=>a-b)};
    }
    default: {
      const options=type==='true_false'?[...trueFalseOptions]:list(q.options,2,4,'answer choices');
      if(!Number.isInteger(q.correctIndex)||q.correctIndex<(draft?-1:0)||q.correctIndex>=options.length)throw Error('Choose the correct answer for every question.');
      return {...(type==='true_false'?{type}:{}),prompt,options,correctIndex:q.correctIndex,explanation};
    }
  }
}
export function validateQuiz(input,{draft=false}={}){
  const title=text(input.title,160,'the quiz title'),reflectionPrompt=text(input.reflectionPrompt,500,'the reflection prompt',true);
  if(!Array.isArray(input.questions)||!input.questions.length||input.questions.length>20)throw Error('Add 1–20 questions.');
  const questions=input.questions.map((q,i)=>validateQuestion(q,i,draft));
  return {title,questions,reflectionPrompt,...(input.appearance===undefined?{}:{appearance:cleanQuizAppearance(input.appearance)})};
}
