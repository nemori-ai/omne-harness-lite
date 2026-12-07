/** @module-tag slow */
import { spawn, spawnSync } from 'node:child_process'
import { builtinModules, createRequire } from 'node:module'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { expect, it } from 'vitest'

it(
  'allocates a real Chromium viewport through preview tabs and ignores its own bubble',
  { tags: ['slow'], timeout: 60000 },
  async ctx => {
    if (process.platform === 'linux' && spawnSync('xvfb-run', ['--help']).error)
      return ctx.skip('xvfb-run is not installed')
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'omne-web-layout-')))
    try {
      await build({
        configFile: false,
        logLevel: 'silent',
        plugins: [react(), tailwind()],
        define: { 'process.env.NODE_ENV': JSON.stringify('development') },
        build: {
          outDir: join(directory, 'page'),
          lib: {
            entry: fileURLToPath(new URL('./support/web-layout-page.tsx', import.meta.url)),
            formats: ['es'],
            fileName: () => 'probe.js',
            cssFileName: 'probe',
          },
        },
      })
      for (const [entry, name] of [
        ['./support/web-layout-probe.ts', 'probe'],
        ['../src/preload/preload.ts', 'preload'],
      ] as const) {
        await build({
          configFile: false,
          logLevel: 'silent',
          build: {
            outDir: directory,
            emptyOutDir: false,
            target: 'node22',
            lib: {
              entry: fileURLToPath(new URL(entry, import.meta.url)),
              formats: [name === 'probe' ? 'es' : 'cjs'],
              fileName: () => name + (name === 'probe' ? '.mjs' : '.cjs'),
            },
            rollupOptions: {
              external: [
                'electron',
                ...builtinModules,
                ...builtinModules.map(name => 'node:' + name),
              ],
            },
          },
        })
      }
      const executable = createRequire(import.meta.url)('electron') as string
      const result = await new Promise<{ code: number | null; output: string }>(
        (resolve, reject) => {
          const child = spawn(
            process.platform === 'linux' ? 'xvfb-run' : executable,
            [
              ...(process.platform === 'linux' ? ['-a', executable] : []),
              join(directory, 'probe.mjs'),
            ],
            {
              env: {
                PATH: process.env.PATH,
                HOME: process.env.HOME,
                TMPDIR: tmpdir(),
                OMNE_LAYOUT_DIRECTORY: directory,
              },
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          )
          let output = ''
          child.stdout.on('data', chunk => (output += String(chunk)))
          child.stderr.on('data', chunk => (output += String(chunk)))
          const timeout = setTimeout(() => {
            child.kill('SIGTERM')
            reject(new Error(output))
          }, 45000)
          child.once('error', reject)
          child.once('exit', code => {
            clearTimeout(timeout)
            resolve({ code, output })
          })
        },
      )
      expect(result.code, result.output).toBe(0)
      expect(result.output).toContain('"nativeMounted":true')
      expect(result.output).toContain('"containingBubbleVisible":true')
      console.info(result.output.split('\n').find(line => line.startsWith('{"nativeMounted"')))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
)
