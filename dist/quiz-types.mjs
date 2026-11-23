// Polls collect opinions. They never have an answer key or contribute to a score.
export const isPoll = question => question?.type === 'poll';
export const gradedCount = questions => questions.filter(q => !isPoll(q)).length;
export function quizCountLabel(questions) {
  const graded = gradedCount(questions), polls = questions.length - graded;
  return [graded ? `${graded} question${graded === 1 ? '' : 's'} · ${graded} point${graded === 1 ? '' : 's'}` : '',
    polls ? `${polls} poll${polls === 1 ? '' : 's'} · not graded` : ''].filter(Boolean).join(' · ');
}
