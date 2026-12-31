/**
 * @module-tag slow
 * Runs the cases of this directory again, each volume in an image of its own that is gone afterwards.
 */
import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it, onTestFinished } from 'vitest'
import { volumeOf, type VolumeFormat } from '../macos-files/volume.ts'
import {
  at,
  common,
  digestOf,
  filesOf,
  removeOn,
  replaceOn,
  text,
  type Bench,
  type Files,
} from './changing.ts'

const run = promisify(execFile)
const member = join(import.meta.dirname, '..', '..')
const cases = [
  'conformance',
  'changes',
  'batch',
  'moving',
  'side-names',
  'faults',
  'taking',
  'stopped',
  'several-processes',
].map(name => `tests/content-swap/${name}.spec.ts`)

async function volume(format: VolumeFormat, size?: string): Promise<string> {
  const made = await volumeOf(format, undefined, size)
  onTestFinished(made.dispose, 60_000)
  return made.path
}

type Report = Readonly<{
  numPassedTests: number
  testResults: readonly Readonly<{
    message: string
    assertionResults: readonly Readonly<{
      status: string
      fullName: string
      failureMessages: readonly string[]
    }>[]
  }>[]
}>

async function runOn(path: string, by: 'exchange' | 'link'): Promise<Report> {
  const report = join(path, '.report.json')
  await run(
    process.execPath,
    [
      join(member, 'node_modules', 'vitest', 'vitest.mjs'),
      'run',
      '--typecheck.enabled=false',
      '--maxWorkers=4',
      '--reporter=json',
      `--outputFile.json=${report}`,
      ...cases,
    ],
    { cwd: member, env: { ...process.env, OMNE_SWAP_VOLUME: path, OMNE_SWAP_BY: by } },
  ).catch(() => undefined)
  return JSON.parse(await readFile(report, 'utf8')) as Report
}

describe('another volume of a Mac', { skip: process.platform !== 'darwin' }, () => {
  it.each([
    ['Case-sensitive APFS', 'exchange'],
    ['HFS+', 'link'],
  ] as const)(
    'changes files on %s as anywhere: %s',
    async (format, by) => {
      const report = await runOn(await volume(format), by)
      const failed = report.testResults.flatMap(({ message, assertionResults }) => [
        ...(message === '' ? [] : [message]),
        ...assertionResults.flatMap(({ status, fullName, failureMessages }) =>
          status === 'failed' ? [`${fullName}: ${failureMessages[0]?.split('\n')[0]}`] : [],
        ),
      ])
      expect(failed).toEqual([])
      expect(report.numPassedTests).toBeGreaterThan(90)
    },
    240_000,
  )

  it.each(['ExFAT', 'MS-DOS FAT32'] as const)(
    'says that nothing is changed on its content on %s, and leaves nothing of what it did there',
    async format => {
      const base = await volume(format)
      const b: Bench = { base, dir: join(base, 'work'), state: join(base, 'state') }
      await mkdir(b.dir)
      await mkdir(b.state)
      const path = join(b.dir, 'note.md')
      await writeFile(path, 'before')
      const refused = { kind: 'rejected', requestId: 'r', reason: 'unsupported' }
      // The system keeps beside a file, as `._` and its name, what such a volume has no place for.
      const names = async () => {
        const all = await readdir(b.dir)
        const files = all.filter(name => !name.startsWith('._'))
        expect(all.filter(name => name.startsWith('._') && !files.includes(name.slice(2)))).toEqual(
          [],
        )
        return files
      }
      for (const files of [filesOf(b), filesOf(b, { rooted: true })]) {
        const looked = await files.stat({ ...(await at(path)), contentChecked: true })
        expect(looked).toMatchObject({
          value: { contentChecked: { kind: 'absent', why: 'fileSystem' } },
        })
        const version = looked.kind === 'done' ? looked.value.version : ''
        const other = async (name = 'other') => ({
          path: join(b.dir, name),
          named: (await at(b.dir)).named,
        })
        expect(await replaceOn(files, path, 'before', 'after')).toEqual(refused)
        expect(await removeOn(files, path, 'before')).toEqual(refused)
        const create = {
          ...common,
          ...(await other()),
          mode: 'create' as const,
          bytes: text('new'),
        }
        expect(await files.write({ ...create, expected: 'absent' })).toEqual(refused)
        expect(
          await files.move({ ...(await at(path)), target: await other(), replace: false }),
        ).toEqual(refused)
        const onContent = {
          ...(await at(path)),
          bytes: text('x'),
          expected: { digest: digestOf('before') },
        }
        expect(await files.commitBatch({ ...common, entries: [onContent] })).toEqual(refused)
        expect(await names()).toEqual(['note.md'])
        expect(await readFile(path, 'utf8')).toBe('before')

        const plain = async (value: string) =>
          files.write({ ...(await at(path)), mode: 'replace', bytes: text(value) })
        const written = await plain('after')
        expect(written).toMatchObject({ kind: 'done', value: { object: (await at(path)).named } })
        expect(await plain('')).toMatchObject({
          kind: 'done',
          value: { object: (await at(path)).named },
        })
        expect(await plain('before')).toMatchObject({ kind: 'done' })
        expect(await files.write(create)).toMatchObject({ kind: 'done' })
        expect(await names()).toEqual(['note.md', 'other'])
        const now = await files.stat(await at(path))
        const onVersion = {
          ...(await at(path)),
          bytes: text('batch'),
          expectedVersion: now.kind === 'done' ? now.value.version : version,
        }
        expect(await files.commitBatch({ ...common, entries: [onVersion] })).toMatchObject({
          value: { kind: 'committed' },
        })
        expect(await readFile(path, 'utf8')).toBe('batch')
        const over = { path, named: (await at(path)).named }
        expect(
          await files.copy({ ...(await at(create.path)), target: over, replace: true }),
        ).toMatchObject({ kind: 'done' })
        expect(await files.remove({ ...(await at(create.path)), recursive: false })).toMatchObject({
          kind: 'done',
        })
        expect(await names()).toEqual(['note.md'])
        await writeFile(path, 'before')
      }
    },
    120_000,
  )

  it('leaves a file as it was when its volume has no room for the new one', async () => {
    const base = await volume('APFS', '20m')
    const b: Bench = { base, dir: join(base, 'work'), state: join(base, 'state') }
    await mkdir(b.dir)
    await mkdir(b.state)
    const path = join(b.dir, 'note.md')
    await writeFile(path, 'before')
    const files = filesOf(b)
    const bytes = new Uint8Array(40 * 1024 * 1024)
    const full = { kind: 'rejected', requestId: 'r', reason: 'capacity' }
    const write = async (more: Partial<Parameters<Files['write']>[0]>) =>
      files.write({ ...(await at(path)), mode: 'replace', bytes, ...more })
    expect(await write({})).toEqual(full)
    expect(await write({ expected: { digest: digestOf('before') } })).toEqual(full)
    expect(await readdir(b.dir)).toEqual(['note.md'])
    expect(await readFile(path, 'utf8')).toBe('before')
    expect(await replaceOn(files, path, 'before', 'after')).toMatchObject({ kind: 'done' })
  }, 120_000)
})
