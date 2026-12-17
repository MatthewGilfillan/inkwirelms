import { copyFile, cp, mkdir } from 'node:fs/promises';

// PDF.js bundles still request these files at runtime. Keep them in every
// partial build and deploy, including releases staged from tracked files only.
export async function copyPdfRuntimeAssets() {
  const source = new URL('../node_modules/pdfjs-dist/', import.meta.url);
  const destination = new URL('../dist/pdf/', import.meta.url);
  await mkdir(destination, { recursive: true });
  await copyFile(
    new URL('build/pdf.worker.min.mjs', source),
    new URL('pdf.worker.min.mjs', destination),
  );
  for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
    await cp(
      new URL(folder + '/', source),
      new URL(folder + '/', destination),
      { recursive: true },
    );
  }
  await copyFile(new URL('LICENSE', source), new URL('LICENSE', destination));
}
