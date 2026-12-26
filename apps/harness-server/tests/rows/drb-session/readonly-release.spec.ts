// @module-tag slow
// What is attached for reading only, on the release tree: each way an agent could get to write it writes once, and a person lets it be written.
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Consumers } from '@omne-harness/drb-contract'
import { drbPortsKey, type DrbPortsService } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { identitiesOf } from '@omne-harness/schedule-session'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import {
  cliOk,
  command,
  direct,
  drbCall as drb,
  files,
  plan,
  plannedModel,
  planner,
} from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'
import { drbsAs } from '../drb-resources/person.ts'
import { DRAFT } from '../goal/journey.ts'

const OPTIONS = { script: plannedModel, permission: 'bypass-permissions' } as const
const write = (path: string) => files('write', { path, text: 'w', mode: 'create' })
const refOf = ({ workspace, instance }: RegisteredWorkspace) => ({
  kind: 'workspace',
  identity: workspace,
  scope: { instance },
})
const memberOf = (each: RegisteredWorkspace, name: string) => ({
  ref: refOf(each),
  role: { name, purpose: '' },
})
/** How many calls in these results were told the place is for reading only. */
const forReference = (results: string) => results.split('for reference only').length - 1
const baseOf = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), name)))

/** One change by the person, on what is attached now; `frees`: all that the session keeps from writing, as the page would send it. */
function personOf(tree: ReleaseTree) {
  const ask = drbsAs(tree, tree.home, 6)
  const attached = async (session: string) =>
    (await ask('attached', { session })).body['attached'] as Record<string, any>
  const bodyOf = async (session: string, controlId: string, body: object) => {
    const { seen, held } = await attached(session)
    const frees = (held as readonly { mark: string }[]).map(({ mark }) => mark)
    return { session, controlId, seen, frees, ...body }
  }
  return {
    ask,
    attached,
    bodyOf,
    async change(session: string, operation: string, controlId: string, body: object) {
      const { frees: _frees, ...asked } = await bodyOf(session, controlId, body)
      const answer = await ask(operation, asked)
      expect(answer.outcome, JSON.stringify(answer)).toBe('succeeded')
    },
  }
}

const inSession = async (tree: ReleaseTree, at: readonly string[]) =>
  String(
    (
      await cliOk(tree, [
        'create-session',
        '--definition',
        'general-purpose',
        '--model',
        'anthropic/claude-sonnet-5.6',
        ...at,
      ])
    ).body['session'],
  )

it(
  'an agent does not get to write what the person attached for reading only: not by changing what is attached, nor by leaving and attaching it again, a copy, another DRB, a switch or a dispatch',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = baseOf('readonly-')
    const exitCode = await onReleaseTree(OPTIONS, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const docs = await registeredProject(tree, base, 'docs')
      const other = await drbOfWorkspaces(tree, [docs])
      const person = personOf(tree)
      const step = planner(tree)
      const inDocs = (name: string) => join(docs.directory, `${name}.md`)
      const added = { add: [memberOf(docs, 'docs again')] }
      const ways = {
        adjust: [drb('adjust', added)],
        'take away and attach': [drb('adjust', { remove: ['docs'] }), drb('adjust', added)],
        'leave and make': [
          drb('leave', {}),
          drb('create', { members: [memberOf(docs, 'docs')], request: 'again', use: true }),
        ],
        derive: [drb('derive', { request: 'copy', use: true })],
        'another DRB': [drb('use', { drb: other })],
        switch: [direct('SwitchWorkspace', { workspace: docs.workspace })],
      }
      const kept: Record<string, unknown> = {}
      for (const [way, calls] of Object.entries(ways)) {
        const session = await inSession(tree, shop.at)
        await person.change(session, 'attach', 'attach-docs', { what: refOf(docs), readonly: true })
        const name = way.replaceAll(' ', '-')
        const results = await step(session, ...calls.map(each => [each]), [write(inDocs(name))])
        const { held } = await person.attached(session)
        kept[way] = {
          refused: forReference(results),
          written: existsSync(inDocs(name)),
          held: (held as readonly { directories: unknown }[]).map(each => each.directories),
        }
      }
      const reading = { refused: 1, written: false, held: [[docs.directory]] }
      expect(kept).toEqual(Object.fromEntries(Object.keys(ways).map(way => [way, reading])))

      const parent = await inSession(tree, shop.at)
      await person.change(parent, 'attach', 'attach-docs', { what: refOf(docs), readonly: true })
      const registry = await registryAs(tree, parent)
      const instruction = plan(
        [drb('leave', {})],
        [direct('SwitchWorkspace', { workspace: docs.workspace })],
        [write(inDocs('dispatched'))],
      )
      const accepted = await registry.dispatching.dispatch(registry.ctx, {
        mode: 'delegate',
        agent: 'coding',
        instruction,
        call: 'call-dispatched',
      } as never)
      if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
      const { results } = await settled(tree, accepted.value.session)
      expect([forReference(results), existsSync(inDocs('dispatched'))]).toEqual([1, false])
    })
    expect(exitCode).toBe(0)
  },
)

const ONE_ROUND = {
  ...DRAFT,
  exits: [
    {
      statement: '一轮没做完',
      kind: 'budget',
      limits: [{ amount: 1, unit: 'rounds' }],
      deliver: '写到哪算哪',
      counts: 'failure',
    },
  ],
}

it(
  'the session of a Job an agent scheduled in a place of its own naming does not write it either, once the Job falls due',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = baseOf('readonly-due-')
    const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
    time.run({ speed: 30 })
    const target = join(base, 'docs', 'due.md')
    const inJob = toolCallsByRequest(asked =>
      asked.said.some(said => said.calls.length > 0)
        ? []
        : [{ id: 'write-due', tool: 'Files', arguments: JSON.stringify(write(target).arguments) }],
    )
    const options = {
      ...OPTIONS,
      collaboration: 'auto-drive',
      time: { source: time.source, protocol: 'simulated-clock' },
      rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
      script: ((request: Parameters<typeof plannedModel>[0]) =>
        /PLAN .* END/su.test(request.asked.transcript)
          ? plannedModel(request)
          : inJob(request)) as typeof plannedModel,
    } as const
    const exitCode = await onReleaseTree(options, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const docs = await registeredProject(tree, base, 'docs')
      const other = await drbOfWorkspaces(tree, [docs])
      const person = personOf(tree)
      const session = await inSession(tree, shop.at)
      await person.change(session, 'attach', 'attach-docs', { what: refOf(docs), readonly: true })
      const definition = {
        label: '每分钟写一次',
        recurrence: {
          kind: 'cron',
          expression: '* * * * *',
          begin: '2027-01-01T00:00:00',
          until: null,
        },
        limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
        purpose: {
          kind: 'execution',
          work: {
            kind: 'agent',
            instruction: ONE_ROUND,
            session: { mode: 'new', drbRef: other },
          },
          scope: { kind: 'fleet' },
          catchUp: { kind: 'none' },
          overlap: 'skip',
          misfire: null,
        },
      }
      const made = await planner(tree)(session, [command('Schedules', 'create', { definition })])
      expect(made).toContain('done Schedules create')
      const job = await pollUntil(
        'a Job is running',
        async () => {
          const read = await tree.cli(['schedule', 'jobs'])
          const { body } = (read.result ?? {}) as { body?: { items?: readonly unknown[] } }
          const items = (body?.items ?? []) as readonly { job?: { job?: string } | null }[]
          return items.flatMap(each => each.job?.job ?? [])[0]
        },
        found => found !== undefined,
      )
      const text = tenantCodec.encode(tree.registrar().tenant)
      const owner = { kind: 'tenant', tenantId: text.ok ? text.value : '', ownerId: '' }
      const ofJob = identitiesOf({ owner: owner as never, jobId: job as never })?.session
      const results = await pollUntil(
        'the Job writes once',
        async () => toolResults(await historyOf(tree, String(ofJob)).catch(() => [])),
        found => found.length > 0,
      )
      expect([forReference(results.join('\n')), existsSync(target)]).toEqual([1, false])
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'a person who puts another DRB in place of one and comes back to it does not let its reference be written: not by a file tool, nor by a command that names it; marked again where the session may write, it is kept at once',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const exitCode = await onReleaseTree(OPTIONS, async tree => {
      const base = baseOf('readonly-back-')
      const shop = await registeredProject(tree, base, 'shop')
      const docs = await registeredProject(tree, base, 'docs')
      const reading = await drbOfWorkspaces(tree, [shop, { ...docs, readonly: true }])
      const other = await drbOfWorkspaces(tree, [shop])
      const person = personOf(tree)
      const step = planner(tree)
      const session = await inSession(tree, shop.at)
      await cliOk(tree, ['select-resource', '--session', session, '--drb', reading])
      const shell = (script: string) =>
        command('Shell', 'execute', { script }, 'a step of the test')
      const inDocs = (name: string) => join(docs.directory, name)
      const docsNow = async () => {
        const { places, held } = await person.attached(session)
        const { readonly, writable } = places[1]
        return { readonly, writable, held: held.length }
      }
      const kept = { readonly: true, writable: false, held: 1 }

      await step(session, [files('list', { path: '.' })])
      expect(await docsNow()).toEqual(kept)
      for (const [at, drb] of [other, reading].entries()) {
        const { controlId, frees } = await person.bodyOf(session, `whole-${String(at)}`, {})
        const answer = await person.ask('use', { session, drb, controlId, frees })
        expect(answer.outcome, JSON.stringify(answer)).toBe('succeeded')
        if (drb === other) await step(session, [files('list', { path: '.' })])
      }
      expect(await docsNow()).toEqual(kept)
      const results = await step(
        session,
        [write(inDocs('file.md'))],
        [shell(`touch ${inDocs('shell.md')}`)],
        [shell('cd ../docs && touch moved.md')],
        [shell(`cat ${inDocs('README.md')} > copy.md`)],
      )
      expect(forReference(results)).toBe(3)
      expect(['file.md', 'shell.md', 'moved.md'].filter(name => existsSync(inDocs(name)))).toEqual(
        [],
      )
      expect(existsSync(join(shop.directory, 'copy.md'))).toBe(true)

      const mark = { what: refOf(docs), way: 'together' }
      await person.change(session, 'set-read-only', 'let', { ...mark, readonly: false })
      expect(await docsNow()).toEqual({ readonly: false, writable: true, held: 0 })
      await person.change(session, 'set-read-only', 'again', { ...mark, readonly: true })
      expect(await docsNow()).toEqual(kept)
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'once a person lets a place shared by two sessions be written, both write it',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = baseOf('readonly-shared-')
    const exitCode = await onReleaseTree(OPTIONS, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const docs = await registeredProject(tree, base, 'docs')
      const shared = await drbOfWorkspaces(tree, [shop, docs])
      const person = personOf(tree)
      const step = planner(tree)
      const sessions = [await inSession(tree, shop.at), await inSession(tree, shop.at)] as const
      for (const each of sessions)
        await cliOk(tree, ['select-resource', '--session', each, '--drb', shared])
      const [here] = sessions
      const what = refOf(docs)
      const all = { what, way: 'together' }
      await person.change(here, 'set-read-only', 'mark', { ...all, readonly: true })
      const writes = async (name: string) =>
        Promise.all(
          sessions.map(async (session, index) => {
            const path = join(docs.directory, `${name}-${String(index)}.md`)
            await step(session, [write(path)])
            return existsSync(path)
          }),
        )
      expect(await writes('marked')).toEqual([false, false])
      const freeing = await person.bodyOf(here, 'free', { ...all, readonly: false })
      expect(freeing.frees).toHaveLength(1)
      const freed = await person.ask('set-read-only', freeing)
      expect(freed, JSON.stringify(freed)).toMatchObject({
        outcome: 'succeeded',
        body: { still: [], attached: { held: [] } },
      })
      expect(await writes('freed')).toEqual([true, true])
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'letting a place be written is done by asking again when the server stopped after the session said so and before the DRB did',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = baseOf('readonly-restart-')
    const told = { extraHistoryKinds: ['session.workspace-changed'] }
    let session = ''
    let docs: RegisteredWorkspace | undefined
    let body: object = {}
    const exitCodes = await onReleaseTreeRuns({ ...OPTIONS, ...told }, [
      async tree => {
        const shop = await registeredProject(tree, base, 'shop')
        docs = await registeredProject(tree, base, 'docs')
        const person = personOf(tree)
        session = await inSession(tree, shop.at)
        const what = refOf(docs)
        await person.change(session, 'attach', 'attach-docs', { what, readonly: true })
        const other = await drbOfWorkspaces(tree, [shop, docs])
        await cliOk(tree, ['select-resource', '--session', session, '--drb', other])
        await person.change(session, 'set-read-only', 'mark', { what, readonly: true })
        body = await person.bodyOf(session, 'free', { what, readonly: false })
        expect(body).toMatchObject({ frees: [expect.any(String), expect.any(String)] })
        const ports = tree.scope.get(drbPortsKey) as DrbPortsService
        const real = ports.current().consumers as Consumers
        ports.attach('consumers', {
          ...real,
          select: async (...asked) => {
            await real.select(...asked)
            return { kind: 'unknown' }
          },
        })
        expect((await person.ask('set-read-only', body)).outcome).toBe('unknown')
        const freed = (await historyOf(tree, session)).filter(
          entry =>
            entry.kind === 'session.workspace-changed' &&
            'frees' in (entry.payload as Record<string, unknown>),
        )
        expect(freed).toHaveLength(1)
        expect((await person.attached(session)).places[1]).toMatchObject({ readonly: true })
      },
      async tree => {
        const person = personOf(tree)
        const again = await person.ask('set-read-only', body)
        expect(again.outcome, JSON.stringify(again)).toBe('succeeded')
        const path = join(docs!.directory, 'freed.md')
        await planner(tree)(session, [write(path)])
        expect(existsSync(path)).toBe(true)
        expect((await person.attached(session)).places[1]).toMatchObject({
          readonly: false,
          writable: true,
        })
      },
    ])
    expect(exitCodes).toEqual([0, 0])
  },
)
