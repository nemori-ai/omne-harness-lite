// @module-tag slow
// What a person does on the line of attached workspaces, on the release tree, by the calls the interface itself makes.
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { savedTenant } from '../../r9/support.ts'
import {
  cliOk,
  command,
  direct,
  drbCall as drb,
  files,
  plannedModel,
  planner,
} from '../../support/planned-model.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  sessionRef,
  tenantOf,
} from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
} from '../../support/workspaces.ts'
import { drbsAs } from '../drb-resources/person.ts'

const OPTIONS = {
  script: plannedModel,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['session.workspace-changed'],
} as const
const write = (path: string) => files('write', { path, text: 'w', mode: 'create' })
const KEPT = ' · 已拿掉，仍不许改'

const HERE = fileURLToPath(new URL('../../../../../packages', import.meta.url))
/** The interface is compiled for a browser, so its files are loaded here as they run and not checked against these types. */
const ofInterface = async (path: string): Promise<any> => import(`${HERE}/${path}`)
const model = (name: string) => ofInterface(`session/session-ui/src/model/${name}.ts`)

type Call = Readonly<{
  label: Readonly<{ intent: string | null }>
  openedIn?: Readonly<{ workspace: string; instance: string }> | null
}>
type Chip = Readonly<{
  words: string
  actions?: readonly Readonly<{ label: string; run: () => void; why?: string | null }>[]
}>

/** The line of one session as the interface draws and changes it, against the server. */
async function lineOf(tree: ReleaseTree, session: string) {
  const { WorkspaceSelectionStore } = await model('workspace-selection')
  const { PlaceChanges } = await model('place-change')
  const { PlaceMemory } = await model('place-memory')
  const { resourceOf } = await model('session-resources')
  const { chipsHere } = await model('line-chips')
  const { runningIn } = await model('left-running')
  const { workspaceChangeWords } = await model('workspace-change')
  const { createAttached } = await ofInterface('drb/drb-ui/src/model/attached.ts')
  const tenant = savedTenant(tree.home)
  const transport = protocolTransport(originOf(tree.port), savedCredentials(tree.home))
  const client = createClient(sessionProtocol, transport)
  const store = new WorkspaceSelectionStore(client)
  store.attachPlaces(createAttached(createClient(drbProtocol, transport)))
  const changes = new PlaceChanges(store, new PlaceMemory())
  const at = { tenant, session }
  const now = async () => {
    await store.load(tenant, session)
    const [view, here] = [store.read(tenant, session), store.here(tenant, session)]
    if (view.kind !== 'read' || here.kind !== 'read') throw new Error(JSON.stringify([view, here]))
    return { view, here: here.here }
  }
  const done = async (change: Promise<boolean>) =>
    expect(await change, JSON.stringify(changes.read(at))).toBe(true)
  let letting: Promise<boolean> = Promise.resolve(false)
  const letGo = (held: unknown) => void (letting = changes.letGo(at, held))
  const chips = async (): Promise<readonly Chip[]> => {
    const { view, here } = await now()
    return chipsHere(here, resourceOf(view, null), { letGo }, undefined)
  }
  const calls = async (): Promise<readonly Call[]> => {
    const asked = { tenant: tenantOf(tenant), session: sessionRef(session) }
    const listed = await client['list-background-calls'](asked)
    if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
    return listed.body.calls
  }
  return {
    now,
    calls,
    words: async () => (await chips()).map(({ words }) => words),
    async attach({ workspace, instance }: RegisteredWorkspace, name: string) {
      const resource = { kind: 'workspace', workspace, instance }
      await now()
      await done(changes.change(at, { kind: 'attach', resource }, name))
    },
    async change(change: object, name: string) {
      const { places } = (await now()).here
      const place = places.find((each: Readonly<{ name: string }>) => each.name === name)
      await done(changes.change(at, { ...change, place }, name))
    },
    /** Presses the one thing the chip of what was taken away offers. */
    async letGo(name: string) {
      const chip = (await chips()).find(({ words }) => words === `${name}${KEPT}`)
      const [action] = chip?.actions ?? []
      expect(action).toMatchObject({ label: '放开，允许改' })
      expect(action?.why ?? null).toBeNull()
      action?.run()
      await done(letting)
    },
    /** As for a mark that names no place: the session alone lets go of it. */
    async letGoByMark(name: string) {
      const { held } = (await now()).here
      const mark = held.find((each: Readonly<{ name: string }>) => each.name === name)
      await done(changes.letGo(at, { ...mark, ref: null }))
    },
    async left(): Promise<
      Readonly<{ inside: readonly Readonly<{ call: Call }>[]; untold: readonly Call[] }>
    > {
      return runningIn({ kind: 'listed', calls: await calls() }, changes.left(at))
    },
    changesSaid: async (): Promise<readonly string[]> =>
      (await historyOf(tree, session))
        .filter(entry => entry.kind === 'session.workspace-changed')
        .map(entry => workspaceChangeWords(entry.payload)),
  }
}

it(
  'a person lets go of one place the agent took away, and of no other: also where nothing is attached any more, and it stays so',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'line-')))
    const exitCode = await onReleaseTree(OPTIONS, async tree => {
      const [shop, docs, api] = [
        await registeredProject(tree, base, 'shop'),
        await registeredProject(tree, base, 'docs'),
        await registeredProject(tree, base, 'api'),
      ]
      const step = planner(tree)
      const begun = async (name: string) => {
        const model = ['--model', 'anthropic/claude-sonnet-5.6']
        const definition = ['create-session', '--definition', 'general-purpose']
        const made = await cliOk(tree, [...definition, ...model, ...shop.at])
        const session = String(made.body['session'])
        const line = await lineOf(tree, session)
        for (const [each, title] of [
          [docs, 'docs'],
          [api, 'api'],
        ] as const) {
          await line.attach(each, title)
          await line.change({ kind: 'set-read-only', readonly: true }, title)
        }
        const target = (dir: string) => join(dir, `${name}.md`)
        return { session, line, target }
      }
      const added = {
        add: [
          {
            ref: {
              kind: 'workspace',
              identity: docs.workspace,
              scope: { instance: docs.instance },
            },
            role: { name: 'docs again', purpose: '' },
          },
        ],
      }

      const one = await begun('one')
      const removed = await step(one.session, [drb('adjust', { remove: ['docs'] })])
      expect(await one.line.words(), removed).toEqual(['shop', 'api', `docs${KEPT}`])
      const inDocs = one.target(docs.directory)
      await one.line.letGo('docs')
      expect(await one.line.words()).toEqual(['shop', 'api'])
      const inApi = one.target(api.directory)
      const let1 = await step(one.session, [drb('adjust', added)], [write(inDocs), write(inApi)])
      expect([existsSync(inDocs), existsSync(inApi)], let1).toEqual([true, false])

      const two = await begun('two')
      await step(two.session, [drb('leave', {})])
      expect(await two.line.words()).toEqual([`docs${KEPT}`, `api${KEPT}`])
      await two.line.letGo('docs')
      expect((await two.line.now()).view).toMatchObject({ resource: null, emptied: true })
      expect(await two.line.words()).toEqual([`api${KEPT}`])
      expect((await two.line.changesSaid()).at(-1)).toBe('放开了 1 处只读')
      const to = (workspace: string) => [direct('SwitchWorkspace', { workspace })]
      const let2 = await step(
        two.session,
        to(docs.workspace),
        [write(two.target(docs.directory))],
        to(api.workspace),
        [write(two.target(api.directory))],
      )
      expect(
        [docs, api].map(({ directory }) => existsSync(two.target(directory))),
        let2,
      ).toEqual([true, false])

      const three = await begun('three')
      await step(three.session, [drb('leave', {})])
      await three.line.letGoByMark('docs')
      expect((await three.line.now()).view).toMatchObject({ resource: null, emptied: true })
      expect(await three.line.words()).toEqual([`api${KEPT}`])
      const let3 = await step(three.session, to(docs.workspace), [
        write(three.target(docs.directory)),
      ])
      expect(existsSync(three.target(docs.directory)), let3).toBe(true)
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'a command left running says which workspace it was started in, so that the one a person takes away is known to have it; what a person changes on the page of the DRB is written as their own',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'left-')))
    const exitCode = await onReleaseTree(OPTIONS, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const docs = await registeredProject(tree, base, 'docs')
      const both = await drbOfWorkspaces(tree, [shop, docs])
      const made = await cliOk(tree, ['create-session', '--definition', 'coding', ...shop.at])
      const session = String(made.body['session'])
      await cliOk(tree, ['select-resource', '--session', session, '--drb', both])
      const line = await lineOf(tree, session)
      const wait = (intent: string, more: object) =>
        command(
          'Shell',
          'execute',
          { script: 'sleep 300', run_in_background: true, ...more },
          intent,
        )
      const started = await planner(tree)(session, [
        wait('in the main one', {}),
        wait('in docs', { cwd: '../docs' }),
        direct('Code', {
          command: 'execute',
          intent: 'a program',
          code: 'await Shell.execute({ script: "sleep 300" })',
          run_in_background: true,
        }),
      ])
      const calls = await line.calls()
      expect(
        calls.map(({ label, openedIn }) => [label.intent, openedIn]),
        started,
      ).toEqual([
        ['in the main one', { workspace: shop.workspace, instance: shop.instance }],
        ['in docs', { workspace: docs.workspace, instance: docs.instance }],
        ['a program', null],
      ])

      await line.change({ kind: 'detach' }, 'docs')
      const running = await line.left()
      expect(running.inside.map(({ call }) => call.label.intent)).toEqual(['in docs'])
      expect(running.untold.map(({ label }) => label.intent)).toEqual(['a program'])

      const ask = drbsAs(tree, tree.home, 6)
      const { revision } = (await ask('show', { drb: both })).body['drb'].definition
      const what = {
        kind: 'workspace',
        identity: docs.workspace,
        scope: { instance: docs.instance },
      }
      const change = { add: [{ ref: what, role: { name: 'docs', purpose: '' } }] }
      const asked = { drb: both, expected: revision, change }
      const adjusted = await ask('adjust', asked)
      expect(adjusted.outcome, JSON.stringify(adjusted)).toBe('succeeded')
      const words = await pollUntil(
        'the session writes down what was attached on the page',
        line.changesSaid,
        all => all.at(-1)?.includes('挂上了 docs') === true,
      )
      expect(words.at(-1)).toBe('挂上了 docs，能读能写')
    })
    expect(exitCode).toBe(0)
  },
)
