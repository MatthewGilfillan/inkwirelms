const { users, cid, gone } = require('./access-fixture.cjs');
// Every class-scoped route guarded by a hand-written class check, with one read
// and one write per module. Write bodies are deliberately incomplete so an
// allowed caller stops at validation without side effects.
const modules = {
  classFiles: ['../../cloudflare/class-files.mjs', 'handleClassFiles'],
  courseResources: [
    '../../cloudflare/course-resources.mjs',
    'handleCourseResources',
  ],
  enrollment: ['../../cloudflare/enrollment.mjs', 'handleEnrollment'],
  worksheets: ['../../cloudflare/worksheets.mjs', 'handleWorksheets'],
  assignments: ['../../cloudflare/assignments.mjs', 'handleAssignments'],
  lessonFeedback: [
    '../../cloudflare/lesson-feedback.mjs',
    'handleLessonFeedback',
  ],
  quizAssistant: ['../../cloudflare/quiz-assistant.mjs', 'handleQuizAssistant'],
  coursePreparation: [
    '../../cloudflare/course-preparation.mjs',
    'handleCoursePreparation',
  ],
};
const routes = [
  ['class-files list', 'classFiles', (c) => `/api/class-files/classes/${c}`],
  [
    'class-files change',
    'classFiles',
    (c) => `/api/class-files/classes/${c}`,
    {},
  ],
  [
    'course-resources list',
    'courseResources',
    (c) => `/api/course-resources/classes/${c}`,
  ],
  [
    'course-resources change',
    'courseResources',
    (c) => `/api/course-resources/classes/${c}`,
    {},
  ],
  [
    'enrollment roster',
    'enrollment',
    (c) => `/api/enrollment/classes/${c}/roster`,
  ],
  [
    'enrollment invite',
    'enrollment',
    (c) => `/api/enrollment/classes/${c}/invite`,
    { kind: 'none' },
  ],
  [
    'worksheets list',
    'worksheets',
    (c) => `/api/worksheets?classId=${c}&learnerId=a`,
  ],
  [
    'worksheets upload',
    'worksheets',
    (c) => `/api/worksheets?classId=${c}`,
    {},
  ],
  ['assignments list', 'assignments', (c) => `/api/assignments/classes/${c}`],
  [
    'assignments change',
    'assignments',
    (c) => `/api/assignments/classes/${c}`,
    { action: 'save', requestId: '44444444-4444-4444-8444-444444444444' },
  ],
  [
    'lesson-feedback overview',
    'lessonFeedback',
    (c) => `/api/lesson-feedback/classes/${c}/overview?learnerId=a`,
  ],
  [
    'lesson-feedback timeline',
    'lessonFeedback',
    (c) => `/api/lesson-feedback/classes/${c}/timeline`,
  ],
  [
    'lesson-feedback demo parents',
    'lessonFeedback',
    (c) => `/api/lesson-feedback/classes/${c}/demo-parents`,
    {},
  ],
  [
    'lesson-feedback lesson',
    'lessonFeedback',
    (c) => `/api/lesson-feedback/classes/${c}/lessons/legacy-1`,
  ],
  [
    'lesson-feedback lesson save',
    'lessonFeedback',
    (c) => `/api/lesson-feedback/classes/${c}/lessons/legacy-1`,
    {},
  ],
  [
    'quiz-assistant read',
    'quizAssistant',
    (c) => `/api/quiz-assistant/classes/${c}`,
  ],
  [
    'quiz-assistant draft',
    'quizAssistant',
    (c) => `/api/quiz-assistant/classes/${c}`,
    {},
  ],
  [
    'course-preparation read',
    'coursePreparation',
    (c) => `/api/course-preparation/classes/${c}`,
  ],
  [
    'course-preparation run',
    'coursePreparation',
    (c) => `/api/course-preparation/classes/${c}`,
    {},
  ],
].map(([name, module, route, body]) => ({ name, module, route, body }));
// Columns: each relationship to the live class, then the same class soft-deleted.
// Classmates (Bob and his parent) ask for Alice wherever a route takes a learnerId.
const columns = [
  ...[
    'owner',
    'coTeacher',
    'otherTeacher',
    'student',
    'otherStudent',
    'parent',
    'otherParent',
    'classmate',
    'classmateParent',
    'out',
  ].map((role) => ({ label: role, user: users[role], classId: cid })),
  ...['owner', 'student', 'parent'].map((role) => ({
    label: 'deleted:' + role,
    user: users[role],
    classId: gone,
  })),
];
const crossSite = [
  ['cross-site', { 'Sec-Fetch-Site': 'cross-site' }],
  ['foreign origin', { Origin: 'https://attacker.example' }],
];
async function handlerFor(module) {
  const [file, name] = modules[module];
  return (await import(file))[name];
}
const outcome = (r) =>
  r.code === undefined ? String(r.status) : `${r.status}/${r.code}`;
module.exports = { routes, columns, crossSite, handlerFor, outcome };
