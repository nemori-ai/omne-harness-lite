import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const STORAGE = 'packages/session/session-storage-sql/src'
const ADAPTERS = 'packages/session/session-adapters/src'
const PRODUCT_SOURCES = [
  ':(glob)packages/**/src/**',
  ':(glob)apps/**/src/**',
  ':(exclude,glob)**/*.legacy/**',
  ':(exclude,glob)**/src/testing/**',
  ':(exclude,glob)**/src/testing*.ts',
]

function filesNaming(pattern: string): string[] {
  const result = spawnSync(
    'git',
    ['grep', '--untracked', '-l', '-E', pattern, '--', ...PRODUCT_SOURCES],
    { cwd: ROOT, encoding: 'utf8' },
  )
  if (result.status !== 0 && result.status !== 1)
    throw new Error(`git grep failed (${String(result.status)}): ${result.stderr}`)
  return result.stdout
    .split('\n')
    .filter(line => line !== '')
    .sort()
}

// The view of the work of a session is current only if every commit that moves the version of a session leaves by the exit. Two commands move it: a Session command (it moves the tail) and a publication of the execution record (it moves the count). A file that starts to build one of them, or to commit on its own, has to be added here, and has to send its commit through the exit.
describe('a commit that moves the version of a session leaves by the exit of the session log', () => {
  const SENDERS = [
    `${ADAPTERS}/cordis/agent-journal.ts`,
    `${ADAPTERS}/cordis/model-telling-steps.ts`,
    `${STORAGE}/commit.ts`,
  ]

  it('a Session command gets its commit basis in three files, and nowhere else', () => {
    expect(filesNaming('(^|[^[:alnum:]_])sessionCommitCommands\\(')).toEqual(
      [...SENDERS, `${STORAGE}/commit-basis.ts`].sort(),
    )
  })

  it('a publication of the execution record is built in one file', () => {
    expect(filesNaming('(^|[^[:alnum:]_])executionRecordFacts\\(')).toEqual([
      `${ADAPTERS}/cordis/agent-journal.ts`,
      `${STORAGE}/participants.ts`,
    ])
  })

  it('each of those files sends through the exit, and the exit is called nowhere else', () => {
    expect(filesNaming('(^|[^[:alnum:]_])throughSessionLog\\(')).toEqual([...SENDERS].sort())
  })

  it('the session packages hand a commit to the storage in two files: the Session commit path and the journal commit', () => {
    expect(
      filesNaming('storage\\.commit\\(').filter(file => file.startsWith('packages/session/')),
    ).toEqual([`${ADAPTERS}/journal-commit.ts`, `${STORAGE}/commit.ts`])
  })
})
