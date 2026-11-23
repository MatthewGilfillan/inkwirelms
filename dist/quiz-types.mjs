// Polls collect opinions. They never have an answer key or contribute to a score.
export const isPoll = question => question?.type === 'poll';
export const questionTypes = {
  multiple_choice: 'Multiple choice',
  true_false: 'True or false',
  multiple_select: 'Multiple select',
  fill_blank: 'Fill in the blank',
  reorder: 'Reorder',
  match: 'Match',
  poll: 'Poll',
};
export const questionType = question => question.type || 'multiple_choice';
export const trueFalseOptions = Object.freeze(['True', 'False']);
export const usesChoiceIndex = question => ['multiple_choice', 'true_false', 'poll'].includes(questionType(question));
export const normaliseBlank = value => value.trim().replace(/\s+/gu, ' ').normalize('NFC').toLowerCase();
export const gradedCount = questions => questions.filter(q => !isPoll(q)).length;
export function quizCountLabel(questions) {
  const graded = gradedCount(questions), polls = questions.length - graded;
  return [graded ? `${graded} question${graded === 1 ? '' : 's'} · ${graded} point${graded === 1 ? '' : 's'}` : '',
    polls ? `${polls} poll${polls === 1 ? '' : 's'} · not graded` : ''].filter(Boolean).join(' · ');
}

function shuffled(values) {
  const options = [...values];
  for (let i=options.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1));
    [options[i],options[j]]=[options[j],options[i]];
  }
  return options;
}

export function studentQuestion(question) {
  const {type,prompt,options}=question;
  if (type==='fill_blank') return {type,prompt};
  if (type==='reorder') return {type,prompt,options:shuffled(question.items)};
  if (type==='match') return {type,prompt,left:question.pairs.map(pair=>pair.left),options:shuffled(question.pairs.map(pair=>pair.right))};
  return {...(type?{type}:{}),prompt,options};
}

// Return null for an invalid or incomplete response. Choice indices and text
// labels both remain stable if the quiz is reopened.
export function normaliseQuizAnswer(question, answer) {
  const type=questionType(question);
  if (usesChoiceIndex(question)) return Number.isInteger(answer)&&answer>=0&&answer<question.options.length?answer:null;
  if (type==='fill_blank') return typeof answer==='string'&&answer.length<=500&&answer.trim()?answer.trim():null;
  if (!Array.isArray(answer)||!answer.length||new Set(answer).size!==answer.length) return null;
  if (type==='multiple_select') {
    return answer.every(index=>Number.isInteger(index)&&index>=0&&index<question.options.length)?[...answer].sort((a,b)=>a-b):null;
  }
  const options=question.options||(type==='reorder'?question.items:question.pairs.map(pair=>pair.right));
  return answer.length===options.length&&answer.every(value=>options.includes(value))?[...answer]:null;
}

export function quizAnswerKey(question) {
  switch (questionType(question)) {
    case 'multiple_select': return question.correctIndices;
    case 'fill_blank': return question.acceptedAnswers;
    case 'reorder': return question.items;
    case 'match': return question.pairs?.map(pair=>pair.right)??question.correctAnswer;
    default: return question.correctIndex;
  }
}

export function correctQuizAnswer(question, answer) {
  if (isPoll(question)) return false;
  const key=quizAnswerKey(question);
  if (question.type==='fill_blank') return key.some(value=>normaliseBlank(value)===normaliseBlank(answer));
  if (Array.isArray(key)) return key.length===answer.length&&key.every((value,i)=>value===answer[i]);
  return key===answer;
}

export function quizAnswerText(question, answer) {
  if (answer===undefined||answer===null) return '';
  if (usesChoiceIndex(question)) return question.options[answer]||'';
  if (question.type==='multiple_select') return answer.map(index=>question.options[index]).join(', ');
  if (question.type==='fill_blank') return Array.isArray(answer)?answer.join(' / '):answer;
  if (question.type==='reorder') return answer.join(' → ');
  const left=question.left||question.pairs.map(pair=>pair.left);
  return answer.map((value,i)=>left[i]+' → '+value).join('\n');
}

export function quizReviewKey(question) {
  if (isPoll(question)) return {type:'poll'};
  const explanation=question.explanation;
  switch (questionType(question)) {
    case 'multiple_select': return {correctIndices:question.correctIndices,explanation};
    case 'fill_blank': return {acceptedAnswers:question.acceptedAnswers,explanation};
    case 'reorder': return {items:question.items,explanation};
    case 'match': return {correctAnswer:quizAnswerKey(question),explanation};
    default: return {correctIndex:question.correctIndex,explanation};
  }
}

export function quizAnswerFeedback(question, questionIndex, answer) {
  if (usesChoiceIndex(question)) return {questionIndex,answerIndex:answer,...quizReviewKey(question)};
  return {type:question.type,questionIndex,answer,correct:correctQuizAnswer(question,answer),correctText:quizAnswerText(question,quizAnswerKey(question)),explanation:question.explanation,
    ...(question.type==='multiple_select'?{correctIndices:question.correctIndices}:{})};
}
