import { build } from 'esbuild';
import { copyPdfRuntimeAssets } from './pdf-runtime-assets.mjs';
await copyPdfRuntimeAssets();
await build({
  entryPoints: ['src/worksheets.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'dist/worksheets.js',
  legalComments: 'linked',
});
