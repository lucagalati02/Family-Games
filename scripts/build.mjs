import { build as esbuild } from 'esbuild';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));

export async function build() {
  const out = join(root, 'public');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'assets'), { recursive: true });
  await esbuild({
    absWorkingDir: root,
    entryPoints: ['src/client/host.tsx', 'src/client/phone.tsx', 'src/client/editor.tsx'],
    outdir: 'public/assets', bundle: true, format: 'esm', minify: true, target: ['es2022', 'safari15'],
    jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'warning',
    loader: { '.woff2': 'file', '.woff': 'file' }, assetNames: '[name]-[hash]',
  });
  for (const [name, title] of [['host', 'Hive Mind'], ['phone', 'Hive Mind'], ['editor', 'Hive Mind pack editor']]) {
    writeFileSync(join(out, `${name}.html`), `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#21142B"><link rel="icon" href="data:,">
<title>${title}</title><link rel="stylesheet" href="/assets/${name}.css"></head>
<body><div id="app"></div><script type="module" src="/assets/${name}.js"></script></body></html>
`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await build();
