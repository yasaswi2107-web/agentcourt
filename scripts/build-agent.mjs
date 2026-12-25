// Bundles server/agentHandler.ts and server/geminiHandler.ts (+ ../server/* and
// ../src/lib/*) into self-contained ESM Vercel Functions in api/ with zero
// relative imports.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const TARGETS = [
  { entry: join(ROOT, 'server', 'agentHandler.ts'), fileName: 'agent.js' },
  { entry: join(ROOT, 'server', 'geminiHandler.ts'), fileName: 'gemini.js' },
];

for (const target of TARGETS) {
  await build({
    configFile: false,
    root: ROOT,
    publicDir: false,
    logLevel: 'silent',
    build: {
      outDir: join(ROOT, 'api'),
      emptyOutDir: false,
      minify: false,
      target: 'node22',
      lib: {
        entry: target.entry,
        formats: ['es'],
        fileName: () => target.fileName,
      },
    },
  });
  console.log(`Bundled api/${target.fileName}`);
}
