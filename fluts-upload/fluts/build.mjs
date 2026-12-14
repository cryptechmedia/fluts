import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await build({
  entryPoints: ['web/main.jsx'], bundle: true, minify: true, outfile: 'dist/app.js',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }
});
await cp('web/index.html', 'dist/index.html');
await cp('web/styles.css', 'dist/styles.css');
await cp('web/logo.png', 'dist/logo.png');
