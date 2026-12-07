/**
 * @module-tag slow
 */
import { spawn, spawnSync } from 'node:child_process'
import { builtinModules, createRequire } from 'node:module'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { expect, it } from 'vitest'
const electron = createRequire(import.meta.url)('electron') as string
const hasDisplay =
  process.platform !== 'linux' || spawnSync('xvfb-run', ['--help']).error === undefined
it(
  'isolates real native web contents, navigation, lifecycle and PDF printing',
  { tags: ['slow'], timeout: 60_000 },
  async ctx => {
    if (!hasDisplay) return ctx.skip('xvfb-run is not installed')
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'omne-preview-test-')))
    try {
      for (const [entry, name] of [
        ['./support/preview-probe.ts', 'probe'],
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
      const result = await new Promise<{ code: number | null; output: string }>(
        (resolve, reject) => {
          const command = process.platform === 'linux' ? 'xvfb-run' : electron
          const args = [
            ...(process.platform === 'linux' ? ['-a', electron] : []),
            join(directory, 'probe.mjs'),
          ]
          const child = spawn(command, args, {
            env: {
              PATH: process.env.PATH,
              HOME: process.env.HOME,
              TMPDIR: tmpdir(),
              OMNE_PREVIEW_PROBE_DIR: directory,
              OMNE_PREVIEW_PROBE_PRELOAD: join(directory, 'preload.cjs'),
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          })
          let output = ''
          child.stdout.on('data', chunk => {
            output += String(chunk)
          })
          child.stderr.on('data', chunk => {
            output += String(chunk)
          })
          const timeout = setTimeout(() => {
            child.kill('SIGTERM')
            reject(new Error('Electron preview test timed out\n' + output))
          }, 45_000)
          child.once('error', error => {
            clearTimeout(timeout)
            reject(error)
          })
          child.once('exit', code => {
            clearTimeout(timeout)
            resolve({ code, output })
          })
        },
      )
      expect(result.code, result.output).toBe(0)
      expect(result.output).toContain('"xFrameOptionsDeniedPageLoaded":true')
      expect(result.output).toContain('"printNetworkDenied":true')
      expect(result.output).toContain('"cleanup":true')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
)
