import { execFileSync } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { packageArtifact, runPackaging, runtime } from '../src/index.ts'

it('static application description controls member selection and the published manifest', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omne-artifact-tool-')))
  const seen: string[][] = []
  try {
    await writeFile(join(root, 'pnpm-lock.yaml'), 'lock')
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'workspace')
    const definition = {
      member: '@omne/test-app',
      stagingPrefix: '.owned-',
      format: 'test-build/1',
      version: 'test-version',
      readme: 'test instructions',
    }
    await packageArtifact(root, join(root, 'app.tar.gz'), definition, {
      run: async (command, args, cwd) => {
        seen.push([...args])
        if (command === 'tar') return runtime.run(command, args, cwd)
        if (args.includes('deploy')) {
          const app = args.at(-1)!
          await mkdir(app)
          await writeFile(join(app, 'entry.js'), 'test code')
        }
      },
      output: async () => {},
    })
    expect(seen[0]).toEqual(['--filter', '@omne/test-app...', 'run', 'build'])
    expect(seen[1]?.slice(0, 5)).toEqual([
      '--filter',
      '@omne/test-app',
      '--config.inject-workspace-packages=true',
      '--config.minimum-release-age=0',
      'deploy',
    ])
    const unpack = join(root, 'unpack')
    await mkdir(unpack)
    execFileSync('tar', ['-xzf', 'app.tar.gz', '-C', 'unpack'], { cwd: root })
    const manifest = JSON.parse(await readFile(join(unpack, 'app/build-info.json'), 'utf8'))
    expect(manifest).toMatchObject({
      format: 'test-build/1',
      version: 'test-version',
      node: process.versions.node,
      pnpm: '12.18.0',
    })
    expect(await readFile(join(unpack, 'app/README.md'), 'utf8')).toBe(definition.readme)
    await expect(runPackaging(root, [], definition)).rejects.toThrow(
      'toolchain-or-arguments-invalid',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('a directory built apart from the member goes into the app where the definition puts it, links and all', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'omne-artifact-alongside-')))
  const seen: string[][] = []
  try {
    await writeFile(join(root, 'pnpm-lock.yaml'), 'lock')
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'workspace')
    const definition = {
      member: '@omne/test-app',
      stagingPrefix: '.owned-',
      format: 'test-build/1',
      version: 'test-version',
      readme: 'test instructions',
      alongside: [
        {
          build: [
            ['--filter', '@omne/test-host', 'run', 'build'],
            ['--filter', '@omne/test-host', 'run', 'package'],
          ],
          from: 'host/out/Host.app',
          to: 'host/Host.app',
        },
      ],
    }
    await packageArtifact(root, join(root, 'app.tar.gz'), definition, {
      run: async (command, args, cwd) => {
        seen.push([...args])
        if (command === 'tar') return runtime.run(command, args, cwd)
        if (args.includes('deploy')) {
          const app = args.at(-1)!
          await mkdir(app)
          await writeFile(join(app, 'entry.js'), 'test code')
        }
        if (args.includes('@omne/test-host') && args.includes('package')) {
          const made = join(root, 'host/out/Host.app/Contents/Versions/A')
          await mkdir(made, { recursive: true })
          await writeFile(join(made, 'Host'), 'host code')
          await symlink('A', join(root, 'host/out/Host.app/Contents/Versions/Current'))
        }
      },
      output: async () => {},
    })
    expect(seen.filter(each => each.includes('@omne/test-host'))).toEqual([
      ['--filter', '@omne/test-host', 'run', 'build'],
      ['--filter', '@omne/test-host', 'run', 'package'],
    ])
    const unpack = join(root, 'unpack')
    await mkdir(unpack)
    execFileSync('tar', ['-xzf', 'app.tar.gz', '-C', 'unpack'], { cwd: root })
    const host = join(unpack, 'app/host/Host.app/Contents/Versions')
    expect(await readFile(join(host, 'A/Host'), 'utf8')).toBe('host code')
    expect(await readlink(join(host, 'Current'))).toBe('A')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
