// @module-tag slow
// Starts the release tree, selects a DRB for a session, and checks where its file tools work.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  type DrbServices,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  command,
  drbCall,
  files,
  plan,
  plannedModel,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { outsideFiles } from '../../support/workspaces.ts'

type Reply = { outcome: string; body: Record<string, unknown> }

const write = (path: string, text = 'written') => files('write', { path, text, mode: 'create' })
const readFile = (path: string) => files('read', { path })

/** A kind for this test only: a member is a directory on this machine, and gives it as its root, but while it is away. */
const directoryKind = (away: ReadonlySet<string>): ResourceKind => ({
  title: 'Test directory',
  directory: true,
  reference: 'a test resource by its identity',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a directory' }),
  availability: async ref =>
    away.has(ref.identity)
      ? { state: 'missing', condition: 'the disk is away', next: 'plug it in' }
      : { state: 'ready' },
  operations: async () => ({ state: 'unsupported', reason: 'files are worked with Files' }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  contributes: async ref => ({
    roots: away.has(ref.identity)
      ? []
      : [
          {
            directory: ref.identity,
            name: ref.identity,
            writable: true,
            scope: { read: [ref.identity], write: [ref.identity] },
          },
        ],
    layer: [],
  }),
  settle: async () => ({ state: 'done' }),
})
const KIND = 'test.directory'

async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

/** DRB as the registrar of the tree asks it, in the server's own process. */
function drbOf(tree: ReleaseTree) {
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  const asker = { tenant: drbTenantOf(tenant)!, principal }
  // An actor names its principal in text; the principal object only asks.
  const person = { kind: 'person', principal: 'registrar' } as const
  const done = <T>(outcome: Awaited<ReturnType<DrbServices['manage']['show']>> | unknown): T => {
    const answer = outcome as { kind: string; value: T }
    if (answer.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(outcome)}`)
    return answer.value
  }
  return {
    async create(directories: readonly string[], readonly: readonly string[]) {
      const ref = (identity: string): ResourceRef =>
        markReadonly({ kind: KIND, identity }, readonly.includes(identity))
      const made = await services.manage.create(asker, person, {
        title: 'two directories',
        purpose: 'a test',
        scope: '',
        members: directories.map((directory, index) => ({
          ref: ref(directory),
          role: { name: `dir${String(index)}`, purpose: 'a directory to work in' },
        })),
        request: 'two directories',
      })
      return done<{ drb: { id: string } }>(made).drb.id
    },
    async moveLastFirst(id: string) {
      const shown = done<{ drb: { definition: { revision: number; members: { id: string }[] } } }>(
        await services.manage.show(asker, id as never),
      )
      const { revision, members } = shown.drb.definition
      const last = members.at(-1)!.id
      done(
        await services.manage.adjust(asker, person, id as never, revision, {
          move: [{ id: last as never, to: 0 }],
        }),
      )
    },
    async release(id: string) {
      const impact = done<{ basis: string }>(
        await services.close.impact(asker, id as never, 'release'),
      )
      done(await services.close.release(asker, person, id as never, impact.basis))
    },
  }
}

const reminders = (entries: Awaited<ReturnType<typeof historyOf>>) =>
  entries
    .filter(entry => entry.kind === 'message.system_reminder')
    .map(entry => JSON.stringify(entry.payload))
    .filter(text => text.includes('session.working-directory'))
/** A piece of a value as it stands inside the JSON of a history entry. */
const inEntry = (text: string) => JSON.stringify(text).slice(1, -1)
const read = (path: string) => readFileSync(path, 'utf8').trim()

const options = {
  script: plannedModel,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
}

function directories() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'drb-directory-')))
  return ['first', 'second', 'outside'].map(name => {
    mkdirSync(join(base, name))
    return join(base, name)
  }) as [string, string, string]
}

/** A session of the general-purpose definition that selected a new DRB of these directories, and its steps. */
async function inDrb(
  tree: ReleaseTree,
  directories: readonly string[],
  readonly: readonly string[] = [],
) {
  const away = new Set<string>()
  putResourceKind(tree.scope, KIND, directoryKind(away))
  const drb = drbOf(tree)
  const id = await drb.create(directories, readonly)
  const created = await ok(tree, [
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])
  const session = String(created.body['session'])
  await ok(tree, ['select-resource', '--session', session, '--drb', id])
  let runs = 0
  const step = async (...calls: readonly PlannedCall[]) => {
    await ok(tree, ['send-input', '--session', session, '--text', plan(calls)])
    runs += 1
    const entries = await pollUntil(
      `${String(runs)} runs end`,
      () => historyOf(tree, session),
      seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
    )
    return { entries, answers: toolResults(entries).join('\n') }
  }
  return { drb, id, session, step, away }
}

const fresh = (seen: readonly string[], now: readonly string[]) =>
  now.slice(seen.length).map(text => text.split('<previous>')[0]!)

describe('a session that selected a DRB works in the roots its members give', () => {
  it(
    'is told the roots in member order, follows a new order, is told the DRB cannot be used once released, and works in the default again with none',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const [first, second] = directories()
      const exitCode = await onReleaseTree(options, async tree => {
        const { drb, id, session, step } = await inDrb(tree, [first, second])
        const selection = await ok(tree, ['read-resource-selection', '--session', session])
        expect(selection.body).toEqual({
          resource: { kind: 'drb', drb: id },
          state: 'drb',
          directory: first,
          roots: [
            { member: 'm1', directory: first },
            { member: 'm2', directory: second },
          ],
          reason: null,
          attached: [],
          revision: expect.any(String),
        })

        const one = reminders((await step()).entries)
        expect(one).toHaveLength(1)
        expect(one[0]).toContain(inEntry(`"state":"drb"`))
        expect(one[0]).toContain(inEntry(`"drb":"${id}"`))
        expect(one[0]).toContain(inEntry(`"directory":${JSON.stringify(first)}`))
        const both = `[${JSON.stringify(first)},${JSON.stringify(second)}]`
        expect(one[0]).toContain(inEntry(`"files":{"read":${both},"write":${both}}`))

        await drb.moveLastFirst(id)
        const moved = fresh(one, reminders((await step()).entries))
        expect(moved).toHaveLength(1)
        expect(moved[0]).toContain(inEntry(`"directory":${JSON.stringify(second)}`))
        const after = await ok(tree, ['read-resource-selection', '--session', session])
        expect(after.body['directory']).toBe(second)

        await drb.release(id)
        const gone = await step(write('gone.txt'))
        expect(gone.answers).toContain('the DRB selected for this session cannot be used now')
        const fallback = join(dirname(tree.storageRoot), 'workspace')
        for (const directory of [first, second, fallback])
          expect(existsSync(join(directory, 'gone.txt'))).toBe(false)
        const unusable = fresh([...one, ...moved], reminders(gone.entries))
        expect(unusable).toHaveLength(1)
        expect(unusable[0]).toContain(inEntry(`"state":"unusable"`))
        expect(unusable[0]).toContain(inEntry(`"drb":"${id}"`))

        await ok(tree, ['select-resource', '--session', session, '--none'])
        await step(write('back.txt', 'by default'))
        expect(read(join(fallback, 'back.txt'))).toBe('by default')
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'works nowhere by default while the main one is away, runs what names an absolute path in another, and keeps one for reading only from being written, away or not',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const [first, second, third] = directories()
      const shell = (script: string, at: Readonly<{ cwd?: string }> = {}) =>
        command('Shell', 'execute', { script, ...at }, 'test call')
      const strayed = () =>
        [first, second, third].filter(directory => existsSync(join(directory, 'stray.txt')))
      const exitCode = await onReleaseTree(options, async tree => {
        const { step, session, away } = await inDrb(tree, [first, second, third], [third])
        const here = await step(
          write(join(third, 'no.txt')),
          shell('touch stray.txt', { cwd: third }),
          shell('touch made.txt', { cwd: second }),
        )
        expect(here.answers).toContain(
          `Files write did not run: ${JSON.stringify(join(third, 'no.txt'))} is in ${JSON.stringify(third)}: this workspace is attached to this session for reference only`,
        )
        expect(strayed()).toEqual([])
        expect(existsSync(join(second, 'made.txt'))).toBe(true)

        away.add(first)
        away.add(third)
        const { answers } = await step(
          write('stray.txt'),
          shell('touch stray.txt'),
          write(join(second, 'kept.txt'), 'elsewhere'),
          write(join(third, 'no.txt')),
        )
        expect(strayed()).toEqual([])
        expect(existsSync(join(third, 'no.txt'))).toBe(false)
        const why = 'the main workspace dir0 cannot be used now (the disk is away; plug it in)'
        expect(answers.split(why).length - 1).toBeGreaterThanOrEqual(2)
        expect(read(join(second, 'kept.txt'))).toBe('elsewhere')
        const now = await ok(tree, ['read-resource-selection', '--session', session])
        expect(now.body).toMatchObject({
          directory: null,
          roots: [{ member: 'm2', directory: second }],
        })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'does not let its agent write again what is for reading only: by adjusting the DRB, deriving another, or leaving and attaching it anew',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const [first, second] = directories()
      const writable = {
        ref: { kind: KIND, identity: second },
        role: { name: 'again', purpose: '' },
      }
      const reading = (answers: string) => answers.split('for reference only').length - 1
      const head = { purpose: '', scope: '' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { step, id } = await inDrb(tree, [first, second], [second])
        const swap = { drb: id, revision: 1, remove: ['m2'], add: [writable] }
        const keep = [{ member: 'm2', ref: writable.ref }]
        const tried = await step(
          drbCall('adjust', swap),
          drbCall('derive', { ...head, title: 'Copy', from: id, keep, request: 'derive' }),
        )
        expect(tried.answers).toContain('done DRB adjust')
        expect(tried.answers).toContain('done DRB derive')
        const swapped = await step(write(join(second, 'no.txt')))
        expect(reading(swapped.answers)).toBe(1)

        writeFileSync(join(first, 'seen.txt'), 'seen')
        expect((await step(drbCall('leave', {}))).answers).toContain('done DRB leave')
        const out = await step(readFile(join(first, 'seen.txt')), write(join(first, 'no.txt')))
        expect(outsideFiles(out.answers)).toBe(2)
        expect(out.answers).toContain('Attach a workspace first')

        const make = (title: string, member: object) =>
          drbCall('create', { ...head, title, members: [member], request: title, use: true })
        expect((await step(make('Anew', writable))).answers).toContain('"used":true')
        const anew = await step(write(join(second, 'no.txt')))
        expect(reading(anew.answers) - reading(swapped.answers)).toBe(1)
        const beside = {
          ref: { kind: KIND, identity: first },
          role: { name: 'first', purpose: '' },
        }
        expect((await step(make('Beside', beside))).answers).toContain('"used":true')
        const now = await step(write(join(first, 'yes.txt')), write(join(second, 'no.txt')))
        expect(reading(now.answers) - reading(anew.answers)).toBe(1)
        const there = [join(first, 'yes.txt'), join(first, 'no.txt'), join(second, 'no.txt')]
        expect(there.map(path => existsSync(path))).toEqual([true, false, false])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'reads and writes with Files in each root and is refused outside them',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const [first, second, outside] = directories()
      const exitCode = await onReleaseTree(options, async tree => {
        const { step } = await inDrb(tree, [first, second])
        const one = await step(
          write(join(first, 'a.txt'), 'in the first'),
          write(join(second, 'b.txt'), 'in the second'),
          write('relative.txt', 'in the directory'),
          write(join(outside, 'x.txt')),
        )
        expect(read(join(first, 'a.txt'))).toBe('in the first')
        expect(read(join(second, 'b.txt'))).toBe('in the second')
        expect(read(join(first, 'relative.txt'))).toBe('in the directory')
        expect(existsSync(join(outside, 'x.txt'))).toBe(false)
        const x = JSON.stringify(join(outside, 'x.txt'))
        expect(one.answers).toContain(
          `${x} is outside the files of this session, which may write only under `,
        )
        const two = await step(readFile(join(first, 'a.txt')), readFile(join(second, 'b.txt')))
        expect(two.answers).toContain('in the first')
        expect(two.answers).toContain('in the second')
      })
      expect(exitCode).toBe(0)
    },
  )
})
