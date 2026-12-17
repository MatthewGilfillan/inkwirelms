import js from '@eslint/js';
import globals from 'globals';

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
      eqeqeq: 'warn',
      'no-unused-vars': 'warn',
    },
  },
  {
    files: ['src/**/*.{js,mjs}', 'dist/**/*.{js,mjs}'],
    languageOptions: {
      globals: globals.browser,
    },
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
