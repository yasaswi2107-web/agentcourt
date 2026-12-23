// Bundles server/agentHandler.ts (+ ../server/* and ../src/lib/*) into a single
// self-contained ESM Vercel Function at api/agent.js with zero relative imports.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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
      entry: join(ROOT, 'server', 'agentHandler.ts'),
      formats: ['es'],
      fileName: () => 'agent.js',
    },
  },
});

console.log('Bundled api/agent.js');
