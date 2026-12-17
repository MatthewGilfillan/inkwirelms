import js from '@eslint/js';
import globals from 'globals';

// These pages load several classic scripts that share top-level names with
// each other, so each script declares the names it takes from the others.
const appGlobals = {
  $: 'readonly',
  assessmentKey: 'readonly',
  esc: 'readonly',
  mountNotebookEditor: 'readonly',
  notebookControls: 'readonly',
  notebookMode: 'writable',
  plan: 'readonly',
  questions: 'readonly',
  quiz: 'readonly',
  render: 'readonly',
  role: 'readonly',
  save: 'readonly',
  state: 'writable',
  student: 'writable',
  toast: 'readonly',
  topics: 'readonly',
  week: 'writable',
};

const classroomGlobals = {
  bindCourseEvents: 'readonly',
  courseHeading: 'readonly',
  courseTimeline: 'readonly',
  courseTopic: 'readonly',
  courseZoomLink: 'readonly',
  teacherDashboard: 'readonly',
  teacherQuiz: 'readonly',
  timelineExpanded: 'readonly',
};

const parentGlobals = {
  FAMILY_LABELS: 'readonly',
  FAMILY_SAMPLE: 'readonly',
  bindParentEvents: 'readonly',
  dashboardHomework: 'readonly',
  dashboardHomeworkRecord: 'readonly',
  dashboardTimezone: 'readonly',
  familyChip: 'readonly',
  familyModel: 'readonly',
  familyNextLesson: 'readonly',
  familyPreparation: 'readonly',
  familyRecords: 'readonly',
  familySampleDate: 'readonly',
  familyTop: 'readonly',
  parentContact: 'readonly',
  parentDashboard: 'readonly',
  parentProgress: 'readonly',
  parentRead: 'writable',
  parentSource: 'writable',
  parentTimezone: 'writable',
  parentWeekPlan: 'readonly',
};

const studentGlobals = {
  bindStudentEvents: 'readonly',
  studentAction: 'readonly',
  studentBefore: 'readonly',
  studentDashboard: 'readonly',
  studentFeedback: 'readonly',
  studentGo: 'readonly',
  studentLabel: 'readonly',
  studentLesson: 'writable',
  studentNotebook: 'readonly',
  studentQuiz: 'readonly',
  studentSection: 'writable',
  studentTasks: 'readonly',
  studentTimeline: 'readonly',
  studentTimezone: 'writable',
  studentWordCount: 'readonly',
};

const transcriptGlobals = {
  bindTranscriptEvents: 'readonly',
  teacherTranscriptPanel: 'readonly',
};

const classicScripts = {
  'app.js': [
    classroomGlobals,
    parentGlobals,
    studentGlobals,
    transcriptGlobals,
  ],
  'classroom.js': [
    appGlobals,
    parentGlobals,
    studentGlobals,
    transcriptGlobals,
  ],
  'parent.js': [
    appGlobals,
    classroomGlobals,
    studentGlobals,
    transcriptGlobals,
  ],
  'student.js': [
    appGlobals,
    classroomGlobals,
    parentGlobals,
    transcriptGlobals,
  ],
  'transcript.js': [
    appGlobals,
    classroomGlobals,
    parentGlobals,
    studentGlobals,
  ],
};

export default [
  {
    ignores: [
      'node_modules/',
      'dist/assets/',
      'dist/pdf/',
      'dist/vendor/',
      'dist/notebook-editor.js',
      'dist/notebooks.js',
      'dist/worksheets.js',
      'dist/board-embed.js',
      'dist/assignment-page.js',
      'dist/invitation-qr.js',
      'cloudflare/migrations/',
    ],
  },
  js.configs.recommended,
  {
    rules: {
      eqeqeq: ['error', 'smart'],
      'no-unused-vars': ['warn', { ignoreRestSiblings: true }],
    },
  },
  {
    files: ['src/**/*.{js,mjs}', 'dist/**/*.{js,mjs}'],
    languageOptions: {
      globals: globals.browser,
    },
  },
  ...Object.entries(classicScripts).map(([file, shared]) => ({
    files: [`dist/${file}`],
    languageOptions: {
      sourceType: 'script',
      globals: Object.assign({}, ...shared),
    },
    rules: {
      'no-unused-vars': ['warn', { vars: 'local', ignoreRestSiblings: true }],
    },
  })),
  {
    files: ['src/notebooks.js'],
    languageOptions: { globals: { __WORKSHEET_MARKUP__: 'readonly' } },
  },
  {
    files: ['cloudflare/**/*.mjs'],
    languageOptions: {
      globals: { ...globals.serviceworker, ...globals.worker },
    },
  },
  {
    files: ['scripts/**/*.{cjs,mjs}', 'tests/**/*.{cjs,mjs}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['tests/browser/**', 'tests/helpers/**'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
];
