import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';

const isWatch = process.argv.includes('--watch');
const isTests = process.argv.includes('--tests');
const isProduction = process.argv.includes('--production');

const extensionConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: !isProduction,
  minify: isProduction,
};

const webviewConfig = {
  entryPoints: ['src/webview/main.ts'],
  bundle: true,
  outfile: 'dist/webview.js',
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  sourcemap: !isProduction,
  minify: isProduction,
};

const testEntryPoints = fs.existsSync('src/tests')
  ? fs.readdirSync('src/tests')
      .filter((f) => f.endsWith('.test.ts'))
      .map((f) => path.join('src/tests', f))
  : [];

const testsConfig = {
  entryPoints: testEntryPoints,
  bundle: true,
  outdir: 'dist/tests',
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: true,
};

function copyCss() {
  fs.mkdirSync('dist', { recursive: true });
  const cssSrc = 'src/webview/styles.css';
  if (fs.existsSync(cssSrc)) {
    fs.copyFileSync(cssSrc, 'dist/webview.css');
  }
}

async function run() {
  if (isTests) {
    if (testEntryPoints.length > 0) {
      await esbuild.build(testsConfig);
      console.log(`Built ${testEntryPoints.length} test file(s).`);
    }
    return;
  }

  copyCss();

  if (isWatch) {
    const extCtx = await esbuild.context(extensionConfig);
    const webCtx = await esbuild.context(webviewConfig);
    await Promise.all([extCtx.watch(), webCtx.watch()]);
    fs.watch('src/webview/styles.css', () => {
      try {
        copyCss();
        console.log('Copied webview.css');
      } catch {
        // ignore transient write errors
      }
    });
    console.log('Watching extension and webview...');
  } else {
    await Promise.all([
      esbuild.build(extensionConfig),
      esbuild.build(webviewConfig),
    ]);
    console.log('Built extension and webview.');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
