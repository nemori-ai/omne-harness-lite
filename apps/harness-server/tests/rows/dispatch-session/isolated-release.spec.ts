// @module-tag slow
// Work in copies of its own, on the release tree. The copies and the gates are stand-ins: a copy is laid by the test, and what became of its changes is what the test says.
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'
import type { DispatchSessions, IsolatedCopies } from '@omne-harness/dispatch'
import type { LandingNow } from '@omne-harness/dispatch-contract'
import { dispatchHolder } from '../../../src/rows/dispatch/holder.ts'
import { agents, cliOk, files, plan, plannedModel } from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  membersOfDrb,
  laidCopy,
  registeredProject,
  selectionOf,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'

const write = (path: string) => files('write', { path, text: 'w', mode: 'create' })
const LANDED: LandingNow = { kind: 'landed', reason: null, parts: [] }

type Projects = Readonly<Record<string, RegisteredWorkspace>>

/** Copies as the test lays them, one for each root to write; what `landing` holds is what became of the changes. */
function standIn(tree: ReleaseTree, base: string, projects: Projects) {
  const laid = new Map<string, Awaited<ReturnType<IsolatedCopies['lay']>>>()
  const state = {
    landing: { kind: 'landing' } as LandingNow,
    full: false,
    discarded: [] as string[],
  }
  const copies: IsolatedCopies = {
    async lay(_tenant, { operation, roots, name }) {
      if (state.full) return { kind: 'refused', reason: 'no room left' }
      const known = laid.get(operation)
      if (known !== undefined) return known
      const answer = {
        kind: 'laid' as const,
        roots: roots
          .filter(({ writable }) => writable)
          .map(({ at, instance, directory }) => {
            const source = Object.values(projects).find(each => each.instance === instance)!
            const copy = laidCopy(tree, base, `${name}-${at.replaceAll('/', '-')}`, source)
            const root = join(copy.directory, relative(source.directory, directory))
            return { at, source: directory, root, copy: copy.instance }
          }),
      }
      laid.set(operation, answer)
      return answer
    },
    async discard(_tenant, { line }) {
      state.discarded.push(line)
      return 'discarded'
    },
    landing: async () => ({ kind: 'read', value: state.landing }),
  }
  const holder = dispatchHolder(tree.scope)
  holder.isolatedCopies = copies
  holder.copyPermissions = { foresee: async () => ({ kind: 'read', value: [] }) }
  return state
}

it(
  'work dispatched into a copy changes the copy and not the source, from one workspace and from a DRB of two; its report outlives a restart and is handed back once the changes are in; one whose copy cannot be laid is refused and has no session',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'isolated-')))
    const options = {
      script: plannedModel,
      permission: 'bypass-permissions',
      // Whoever lays real copies would answer a restarted server before the stand-in is there.
      withoutRows: ['workspace-copies'],
      rowConfig: { 'system-extensions': { declared: ['others-changed-first'] } },
    }
    const kept: { projects: Projects; parent: string; ids: string[] } = {
      projects: {},
      parent: '',
      ids: [],
    }
    const exits = await onReleaseTreeRuns(options, [
      async tree => {
        const shop = await registeredProject(tree, base, 'shop')
        const docs = await registeredProject(tree, base, 'docs')
        kept.projects = { shop, docs }
        const state = standIn(tree, base, kept.projects)
        const helper = {
          ref: { kind: 'dispatch.agent', identity: 'general-purpose' },
          role: { name: 'helper', purpose: 'to hand work to' },
        }
        const drb = await drbOfWorkspaces(tree, [shop, docs], [helper])
        const parent = await tree.startSession('Say hello.')
        kept.parent = parent
        await settled(tree, parent)
        const registry = await registryAs(tree, parent)
        const ask = (name: string, ...paths: readonly string[]) => {
          const steps = paths.map(path => [write(path)])
          const report = [agents('report', { text: `${name} is done` })]
          const asked = {
            mode: 'delegate',
            agent: 'general-purpose',
            instruction: plan(...steps, report),
            call: `call-${name}`,
            name,
            isolated: true,
          }
          return registry.dispatching.dispatch(registry.ctx, asked as never)
        }
        const begun = async (name: string, ...paths: readonly string[]) => {
          const accepted = await ask(name, ...paths)
          if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
          kept.ids.push(accepted.value.id)
          return accepted.value
        }

        await cliOk(tree, ['select-resource', '--session', parent, ...shop.at])
        const one = await begun('one', join(shop.directory, 'one.txt'), 'here.txt')
        await settled(tree, one.session)
        expect(existsSync(join(shop.directory, 'one.txt'))).toBe(false)
        expect(existsSync(join(base, 'one-main', 'here.txt'))).toBe(true)
        expect(await selectionOf(tree, one.session)).toMatchObject({
          state: 'attached',
          directory: join(base, 'one-main'),
        })

        await cliOk(tree, ['select-resource', '--session', parent, '--drb', drb])
        const inDocs = join(docs.directory, 'both.txt')
        const both = await begun('both', join(shop.directory, 'both.txt'), inDocs, 'here.txt')
        await settled(tree, both.session)
        expect([shop, docs].map(at => existsSync(join(at.directory, 'both.txt')))).toEqual([
          false,
          false,
        ])
        const stands = await selectionOf(tree, both.session)
        expect(stands).toMatchObject({ resource: { kind: 'drb' } })
        const own = (stands['resource'] as { drb: string }).drb
        expect(own).not.toBe(drb)
        const [others, members] = await Promise.all([drb, own].map(id => membersOfDrb(tree, id)))
        expect(members!.map(({ role }) => role)).toEqual(others!.map(({ role }) => role))
        expect(members!.map(({ ref }) => ref.kind)).toEqual([
          'workspace',
          'workspace',
          'dispatch.agent',
        ])
        expect(members![2]).toMatchObject(helper)
        expect(existsSync(join(String(stands['directory']), 'here.txt'))).toBe(true)
        expect(await selectionOf(tree, parent)).toMatchObject({ resource: { drb } })

        for (const [index, name] of ['one', 'both'].entries())
          expect(await registry.shown(kept.ids[index] as never)).toMatchObject({
            state: 'started',
            isolation: { kept: `${name} is done` },
          })
        state.full = true
        const before = (await registry.made()).length
        expect(await ask('full', 'here.txt')).toEqual({
          kind: 'refused',
          reason: 'copies-not-laid',
          detail: 'no room left',
        })
        const made = await registry.made()
        expect(made.slice(before).map(({ state: at }) => at)).toEqual(['failed'])
      },
      async tree => {
        const state = standIn(tree, base, kept.projects)
        const registry = await registryAs(tree, kept.parent)
        for (const id of kept.ids) expect((await registry.shown(id as never)).state).toBe('started')
        state.landing = LANDED
        for (const [index, name] of ['one', 'both'].entries()) {
          const id = kept.ids[index] as never
          const reported = await pollUntil(
            `the report of ${name}`,
            () => registry.shown(id),
            shown => shown.state !== 'started',
          )
          expect(reported).toMatchObject({
            state: 'reported',
            report: { text: `${name} is done`, origin: 'report' },
            landing: LANDED,
          })
        }
      },
    ])
    expect(exits).toEqual([0, 0])
  },
)

const HALF: LandingNow = {
  kind: 'stopped',
  reason: 'the check failed',
  parts: [
    {
      source: '/shop',
      copy: 'wsi_shop',
      landed: { count: 1, first: ['one.txt'] },
      left: { count: 1, first: ['two.txt'] },
      checked: null,
    },
  ],
}
type Create = DispatchSessions['create']

/** From here on nobody hears whether a session was made. `asked` are the creations that did not even get there. */
function creationsUnheard(tree: ReleaseTree, arrives: boolean) {
  const holder = dispatchHolder(tree.scope)
  const real = holder.sessions!
  const asked: Parameters<Create>[] = []
  holder.sessions = {
    ...real,
    async create(...creation) {
      if (arrives) await real.create(...creation)
      else asked.push(creation)
      return { kind: 'unknown' }
    },
  }
  return {
    asked,
    arriveLate: () => Promise.all(asked.map(creation => real.create(...creation))),
    over: () => void (holder.sessions = real),
  }
}

it(
  'work taken back when nobody heard whether its session was made: the session that is there stops and what came into the source is told; the one that is not there can never start any more',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'isolated-')))
    const held = Promise.withResolvers<void>()
    const exit = await onReleaseTree(
      {
        script: async request => {
          if (request.asked.mentions('hold the line')) await held.promise
          return plannedModel(request)
        },
        permission: 'bypass-permissions',
        withoutRows: ['workspace-copies'],
        rowConfig: { 'system-extensions': { declared: ['others-changed-first'] } },
      },
      async tree => {
        const shop = await registeredProject(tree, base, 'shop')
        const state = standIn(tree, base, { shop })
        state.landing = HALF
        const parent = await tree.startSession('Say hello.')
        await settled(tree, parent)
        await cliOk(tree, ['select-resource', '--session', parent, ...shop.at])
        const { dispatching, ctx, delivered } = await registryAs(tree, parent)
        const begun = async (name: string) => {
          const accepted = await dispatching.dispatch(ctx, {
            mode: 'delegate',
            agent: 'general-purpose',
            instruction: `hold the line for ${name}`,
            call: `call-${name}`,
            name,
            isolated: true,
          } as never)
          if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
          expect(accepted.value.state).toBe('accepted')
          return accepted.value
        }
        const kindsOf = async (session: string) =>
          (await historyOf(tree, session)).map(({ kind }) => kind)

        const there = creationsUnheard(tree, true)
        const lost = await begun('lost')
        await pollUntil(
          'the lost session to be at work',
          () => kindsOf(lost.session),
          kinds => kinds.includes('run.started'),
        )
        await dispatching.withdraw(ctx, lost.id)
        there.over()
        expect(await delivered(lost.id)).toMatchObject({
          state: 'withdrawn',
          stop: 'confirmed',
          landing: HALF,
        })
        const ends = (await historyOf(tree, lost.session)).filter(
          ({ kind }) => kind === 'run.terminal',
        )
        expect(JSON.stringify(ends)).toContain('"outcome":"cancelled"')
        expect(state.discarded).toEqual([])

        const nowhere = creationsUnheard(tree, false)
        const never = await begun('never')
        await dispatching.withdraw(ctx, never.id)
        expect(await delivered(never.id)).toMatchObject({ stop: 'not-needed', landing: null })
        expect(state.discarded).toEqual([never.session])
        await nowhere.arriveLate()
        nowhere.over()
        expect(nowhere.asked.length).toBeGreaterThan(0)
        expect(await historyOf(tree, never.session)).toEqual([])
        const unstarted = await dispatchHolder(tree.scope).sessions!.row(ctx.tenant, never.session)
        expect(unstarted).toMatchObject({ value: { archived: true } })
        held.resolve()
      },
    )
    expect(exit).toBe(0)
  },
)
