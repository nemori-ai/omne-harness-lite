import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  createHostFiles,
  hostObjectToken,
  ignoredPaths,
  type IgnoreFile,
} from '@omne-harness/execution-environment-host-local'
import { originRef } from '@omne-harness/execution-environment-contract'
import { expect, it } from 'vitest'

const RULES: readonly IgnoreFile[] = [
  { directory: '', text: 'node_modules\n*.log\n/dist\nsrc/gen/\n!keep.log\n' },
  { directory: 'src', text: '!debug.log\nlocal.txt\n' },
]
const FILES = [
  'a.log',
  'keep.log',
  'dist/x.js',
  'src/dist/x.js',
  'src/debug.log',
  'src/other.log',
  'src/local.txt',
  'local.txt',
  'src/gen/a.ts',
  'src/deep/gen/a.ts',
  'node_modules/keep.log',
  'src/node_modules/p/index.js',
  'src/index.ts',
]

function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ignored-')))
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  for (const path of FILES) put(path, 'needle')
  for (const { directory, text } of RULES) put(join(directory, '.gitignore'), text)
  execFileSync('git', ['init', '-q'], { cwd: root })
  return root
}

const reachedByGit = (cwd: string) =>
  execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd, encoding: 'utf8' })
    .split('\n')
    .filter(path => path !== '' && !path.endsWith('.gitignore'))
    .sort()

it('leaves out what git leaves out, and all that is in a directory left out', () => {
  const ignored = ignoredPaths(RULES)
  expect(FILES.filter(path => !ignored(path, false)).sort()).toEqual(reachedByGit(project()))
  expect(['node_modules', 'src', 'src/gen'].map(path => ignored(path, true))).toEqual([
    true,
    false,
    true,
  ])
  expect(ignored('src/gen', false)).toBe(false)
})

it('searches below the top directory by the rules that were given of the directories above', async () => {
  const root = project()
  const start = join(root, 'src')
  const found = await createHostFiles({ read: root }).search({
    path: start,
    named: await hostObjectToken(start),
    access: { principal: null, tenant: null } as never,
    binding: { kind: 'host_machine' },
    origin: originRef('ignored-paths'),
    requestId: 'r',
    pattern: { by: 'text', text: 'needle' },
    recursive: true,
    ignoreFiles: ['.gitignore'],
    ignoreAbove: [{ start: 'src', text: RULES[0]!.text }],
  })
  if (found.kind !== 'done') throw new Error(JSON.stringify(found))
  expect(found.value.hits.map(hit => hit.path.slice(start.length + 1)).sort()).toEqual(
    reachedByGit(start),
  )
})
