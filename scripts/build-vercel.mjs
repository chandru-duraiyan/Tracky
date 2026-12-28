/**
 * Packages Tracky for Vercel using the Build Output API (v3):
 *   .vercel/output/static/              the Vite build (dist/)
 *   .vercel/output/functions/api.func/  the Express API as one Node function
 *   .vercel/output/config.json          routing: files first, /api/* → function, else index.html
 * Run by `npm run vercel-build` (after `vite build`).
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}.vercel/output`;
const fn = `${out}/functions/api.func`;
const RUNTIME = 'nodejs24.x';

if (!existsSync(`${root}dist/index.html`)) {
  console.error('dist/ is missing: run `vite build` first.');
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });

cpSync(`${root}dist`, `${out}/static`, { recursive: true });

await build({
  entryPoints: [`${root}server/vercel.ts`],
  outfile: `${fn}/index.js`,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: 'inline',
  legalComments: 'none',
  logLevel: 'warning',
  // Vercel's Node launcher calls module.exports(req, res).
  footer: { js: 'module.exports = module.exports.default;' },
});

writeFileSync(`${fn}/package.json`, JSON.stringify({ type: 'commonjs' }));
writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify({ runtime: RUNTIME, handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 15 }, null, 2),
);

const security = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
};

writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '/assets/(.*)', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
        { src: '/(.*)', headers: security, continue: true },
        { src: '/api(?:/.*)?', headers: { 'cache-control': 'no-store' }, continue: true },
        { handle: 'filesystem' },
        { src: '/api(?:/.*)?', dest: '/api' },
        // Client-side routing: any other path serves the app.
        { src: '/(.*)', dest: '/index.html' },
      ],
    },
    null,
    2,
  ),
);

console.log(`Vercel output ready: static site + /api function (${RUNTIME}).`);
