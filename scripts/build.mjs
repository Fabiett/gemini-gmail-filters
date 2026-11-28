import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const distDir = path.join(rootDir, 'dist');
const isWatch = process.argv.includes('--watch');

function copyStaticFiles() {
  fs.mkdirSync(distDir, { recursive: true });
  fs.copyFileSync(path.join(srcDir, 'manifest.json'), path.join(distDir, 'manifest.json'));
  fs.copyFileSync(path.join(srcDir, 'popup', 'popup.html'), path.join(distDir, 'popup.html'));

  const iconsSrc = path.join(srcDir, 'icons');
  const iconsDist = path.join(distDir, 'icons');
  if (fs.existsSync(iconsSrc)) {
    fs.mkdirSync(iconsDist, { recursive: true });
    for (const file of fs.readdirSync(iconsSrc)) {
      fs.copyFileSync(path.join(iconsSrc, file), path.join(iconsDist, file));
    }
  }
}

const commonOptions = {
  bundle: true,
  sourcemap: true,
  target: ['firefox121'],
  logLevel: 'info',
};

const entryConfigs = [
  {
    ...commonOptions,
    entryPoints: [path.join(srcDir, 'background', 'index.ts')],
    outfile: path.join(distDir, 'background.js'),
    format: 'iife',
  },
  {
    ...commonOptions,
    entryPoints: [path.join(srcDir, 'content', 'index.ts')],
    outfile: path.join(distDir, 'content.js'),
    format: 'iife',
  },
  {
    ...commonOptions,
    entryPoints: [path.join(srcDir, 'popup', 'popup.ts')],
    outfile: path.join(distDir, 'popup.js'),
    format: 'iife',
  },
];

async function run() {
  copyStaticFiles();
  if (isWatch) {
    const contexts = await Promise.all(entryConfigs.map((cfg) => esbuild.context(cfg)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('Watching for changes...');
  } else {
    await Promise.all(entryConfigs.map((cfg) => esbuild.build(cfg)));
    console.log('Build complete -> dist/');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
