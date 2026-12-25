import { createRequire } from 'node:module'; import { resolve, dirname } from 'node:path'; import { fileURLToPath } from 'node:url'; import { cpSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
const here = dirname(fileURLToPath(import.meta.url)); const root = resolve(here, '../../..'); const kit = resolve(root, 'packages/frontend/ui-kit')
const require = createRequire(import.meta.url); const { build } = require(resolve(root, 'node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild'))
const out = process.argv[2] ?? resolve(here, 'out'); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
await build({ entryPoints: { demo: resolve(here, 'index.tsx') }, bundle: true, minify: true, outdir: out, jsx: 'automatic', format: 'iife', target: 'chrome120', loader: { '.woff2': 'file' }, assetNames: 'fonts/[name]', define: { 'process.env.NODE_ENV': '"production"' }, nodePaths: [resolve(kit, 'node_modules')], alias: { react: resolve(kit, 'node_modules/react'), 'react-dom': resolve(kit, 'node_modules/react-dom') }, logLevel: 'warning' })
writeFileSync(resolve(out, 'index.html'), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>工作区旅程演示</title><link rel="stylesheet" href="demo.css"></head><body><div id="root"></div><script src="demo.js"></script></body></html>`)
