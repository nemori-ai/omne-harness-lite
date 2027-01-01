import { describe, expect, it } from 'vitest'
import type { Message, SystemReminderMessage } from '@omne-harness/message'
import { succeed } from '@omne-harness/operation-result'
import type { ContextReader, ScopeRef } from '@omne-harness/runtime-context-contract'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import type { ModelViewRow, SessionHistory } from '@omne-harness/session-contract'
import { createModelReminders } from '../src/cordis.ts'
import { readGuidanceHistory } from '../src/cordis/guidance-history.ts'
import {
  emptyGuidanceIndex,
  extendGuidanceIndex,
  guidanceBlocks,
  guidanceProvenance,
} from '../src/cordis/guidance-window.ts'
import { workspaceGuidanceSchema, type WorkspaceGuidanceScope } from '../src/workspace-guidance.ts'
import type { GuidedWorkspace, WorkspaceGuidance } from '../src/index.ts'
import AT_REVISION_1 from './fixtures/guidance-at-revision-1.json' with { type: 'json' }

const access = memoryAccess('several')
const scope = { ref: 'session-scope:several' } as ScopeRef
type Attached = Extract<GuidedWorkspace, { state: 'attached' }>
const at = (name: string, ...paths: readonly string[]): Attached => ({
  state: 'attached',
  workspace: `wsp_${name}`,
  instance: `wsi_${name}`,
  root: `/work/${name}`,
  name,
  sources: paths.map(path => ({ path, digest: `sha256:${name}/${path}`, text: `${name} ${path}` })),
})
const unread = (name: string): Attached => ({
  ...at(name),
  unread: [{ path: 'AGENTS.md', reason: 'unreadable', diagnostic: 'EACCES' }],
})
const lacking = { state: 'lacking', name: 'gone', reason: 'you may not use it' } as const
const SHOP = at('shop', 'AGENTS.md', 'src/AGENTS.md')
const DOCS = at('docs', 'AGENTS.md')

type Told = Record<string, any>
const said = (messages: readonly SystemReminderMessage[]) =>
  messages.flatMap(({ blocks }) =>
    blocks.flatMap(each => (each.kind === 'text' ? [JSON.parse(each.text) as Told] : [])),
  )
/** The names on the last list, and whose text comes along. */
const heard = (messages: readonly SystemReminderMessage[]) => {
  const all = said(messages)
  const list = all.findLast(each => each['source'] === undefined)
  return {
    listed: ((list?.['workspaces'] ?? (list?.['scope'] ? [list] : [])) as Told[]).map(
      each => each['scope']?.root ?? each['name'],
    ),
    texts: all.flatMap(each => (each['source'] === undefined ? [] : [each['source'].text])),
  }
}

/** The model view of a session, what is in the block now, and which instances are refused. */
function session(first: WorkspaceGuidance) {
  let value = first
  let rows: ModelViewRow[] = []
  let epoch = 1
  const refused = new Set<string>()
  const reader: ContextReader = {
    consumer: 'model',
    scope,
    snapshot: async () => ({
      kind: 'success',
      registration: { issued: 1, current: 1 } as never,
      value: {
        scope,
        viewRevision: 1 as never,
        cursor: { cursor: 'c1' },
        blocks: [
          {
            key: 'session.workspace-guidance',
            revision: 1 as never,
            state: { kind: 'value', value },
            evidence: {} as never,
            volatility: 'per-step',
          },
        ],
        missing: [],
        perRead: [],
      },
    }),
    changes: async () => ({ kind: 'cursor-invalidated' }),
    read: async () => ({ kind: 'refused', reason: 'closed' }),
    end: async () => undefined,
  }
  const readModelView: SessionHistory<string>['readModelView'] = async () => ({
    ok: { kind: 'page', basis: { epoch: String(epoch), upper: '9' }, next: null, rows },
  })
  const reminders = createModelReminders<string>({
    eligibility: { current: async () => ({ kind: 'current', eligibility: { eligibility: 'e' } }) },
    runtimeContext: { bind: async () => ({ kind: 'bound', reader }) },
    descriptors: { get: () => undefined },
    history: (_input, partition) => readGuidanceHistory({ readModelView }, access, partition),
    inspectHistory: async (_input, scopes: readonly WorkspaceGuidanceScope[]) =>
      succeed(scopes.filter(each => refused.has(each.instance))),
  })
  async function prepare() {
    const prepared = await reminders.prepare({
      ...access,
      scope,
      segment: 1,
      at: String(rows.length),
    })
    if ('failure' in prepared) return prepared.failure
    const { projection, messages } = prepared.ok
    if (projection !== undefined) {
      const gone = new Set(projection.blocks)
      epoch += 1
      rows = rows.map(row => ({
        ...row,
        message: {
          ...row.message,
          blocks: row.message.blocks.filter(each => !gone.has(each.id)),
        } as unknown as Message,
      }))
      return { withdrawn: projection.blocks.length }
    }
    for (const message of messages)
      rows.push({
        entry: String(rows.length + 1) as never,
        seq: String(rows.length + 1),
        bytes: 1,
        prefixDigest: 'p',
        message,
      })
    return heard(messages)
  }
  return {
    refused,
    prepare,
    now: (next: WorkspaceGuidance) => (value = next),
    seen: () => heard(rows.map(row => row.message as unknown as SystemReminderMessage)),
  }
}

describe('what the model is told of several workspaces', () => {
  it('is one list with the main one first and how to take them, then each text with its workspace and its place', async () => {
    const blocks = guidanceBlocks({ workspaces: [SHOP, unread('api'), lacking, DOCS] }, [], 'p')
    const [list, ...bodies] = blocks.map(each => JSON.parse(each.text) as Told)
    const scopeOf = ({ workspace, instance, root }: Attached) => ({ workspace, instance, root })
    expect(list).toEqual({
      key: 'session.workspace-guidance',
      rule: expect.stringMatching(/files below its own directory.*first workspace is the main/su),
      workspaces: [
        {
          name: 'shop',
          scope: scopeOf(SHOP),
          sources: SHOP.sources.map(({ path, digest }) => ({ path, digest })),
        },
        {
          name: 'api',
          scope: scopeOf(at('api')),
          sources: [],
          unread: [{ path: 'AGENTS.md', reason: 'unreadable' }],
        },
        { name: 'gone', lacking: 'you may not use it' },
        { name: 'docs', scope: scopeOf(DOCS), sources: [expect.anything()] },
      ],
    })
    expect(bodies.map(each => [each['scope'].root, each['source'].path])).toEqual([
      ['/work/shop', 'AGENTS.md'],
      ['/work/shop', 'src/AGENTS.md'],
      ['/work/docs', 'AGENTS.md'],
    ])
  })

  it('says of one whose rules hold everywhere that they do and that the stricter of two holds, and of no other a word more than before', () => {
    const listOf = (...workspaces: readonly GuidedWorkspace[]) =>
      JSON.parse(guidanceBlocks({ workspaces }, [], 'p')[0]?.text ?? '') as Told
    expect(listOf(SHOP, DOCS)['rule']).toBe(
      'Each AGENTS.md holds for the files below its own directory. The first workspace is the main one: what its AGENTS.md says about no file in particular holds, whatever another one says of that.',
    )
    const house = { ...DOCS, rules: 'everywhere' } as const
    const marked = listOf(SHOP, house)
    expect(marked['rule']).toMatch(
      /hold for all the work of this conversation.*the stricter one holds.*the main workspace/su,
    )
    expect(marked['rule']).not.toContain('whatever another one says')
    expect(marked['workspaces'].map((each: Told) => [each['name'], each['rules']])).toEqual([
      ['shop', undefined],
      ['docs', 'everywhere'],
    ])
    expect(listOf(house)).toEqual(listOf(DOCS))
  })

  it('tells the list again, and no text, when a person says so or takes it back during a session', async () => {
    const w = session({ workspaces: [SHOP, DOCS] })
    await w.prepare()
    w.now({ workspaces: [SHOP, { ...DOCS, rules: 'everywhere' }] })
    expect(await w.prepare()).toEqual({ listed: ['/work/shop', '/work/docs'], texts: [] })
    expect(await w.prepare()).toEqual({ listed: [], texts: [] })
    w.now({ workspaces: [SHOP, DOCS] })
    expect(await w.prepare()).toEqual({ listed: ['/work/shop', '/work/docs'], texts: [] })
  })

  it('takes in the text of one attached meanwhile, and only a new list when one is taken away or comes back', async () => {
    const w = session({ workspaces: [SHOP] })
    expect(await w.prepare()).toEqual({
      listed: ['/work/shop'],
      texts: ['shop AGENTS.md', 'shop src/AGENTS.md'],
    })
    w.now({ workspaces: [SHOP, DOCS] })
    const both = { listed: ['/work/shop', '/work/docs'], texts: ['docs AGENTS.md'] }
    expect(await w.prepare()).toEqual(both)
    expect(await w.prepare()).toEqual({ listed: [], texts: [] })
    w.now({ workspaces: [DOCS] })
    expect(await w.prepare()).toEqual({ listed: ['/work/docs'], texts: [] })
    w.now({ workspaces: [SHOP, DOCS] })
    expect(await w.prepare()).toEqual({ ...both, texts: [] })
  })

  it('goes on although one of several cannot be read; the only one holds the request back', async () => {
    const several = session({ workspaces: [unread('api'), DOCS] })
    expect(await several.prepare()).toEqual({
      listed: ['/work/api', '/work/docs'],
      texts: ['docs AGENTS.md'],
    })
    expect(await session({ workspaces: [unread('api')] }).prepare()).toEqual({
      kind: 'unavailable',
      diagnostic: 'workspace guidance AGENTS.md (unreadable): EACCES',
    })
  })

  it('withdraws what is of one that is refused now, the lists that name it too, and tells the others again', async () => {
    const w = session({ workspaces: [SHOP, DOCS] })
    await w.prepare()
    w.refused.add(DOCS.instance)
    expect(await w.prepare()).toEqual({ withdrawn: 2 })
    expect(w.seen()).toEqual({ listed: [], texts: ['shop AGENTS.md', 'shop src/AGENTS.md'] })
    expect(await w.prepare()).toEqual({ listed: ['/work/shop'], texts: [] })
    w.refused.add(SHOP.instance)
    expect(await w.prepare()).toEqual({ kind: 'denied' })
  })

  it('has the list belong to every workspace on it', () => {
    const [first, ...rest] = guidanceBlocks({ workspaces: [SHOP, DOCS] }, [], 'p')
    const message = {
      id: 'msg_1',
      role: 'system_reminder',
      blocks: [first!, ...rest],
    } as unknown as Message
    const owned = guidanceProvenance(message, 'p')
    expect(owned.map(({ key, blocks }) => [JSON.parse(key).root, blocks])).toEqual([
      ['/work/shop', [first!.id, rest[0]!.id, rest[1]!.id]],
      ['/work/docs', [first!.id, rest[2]!.id]],
    ])
  })
})

describe('what a session kept while it could have one workspace', () => {
  const { blocks, reminders, tenant } = AT_REVISION_1
  const ref = reminders[0]!.source.record.split('/view/')[0]!
  const partition = JSON.stringify([tenant, ref])
  const before = reminders.map(each => each.message as unknown as Message)

  it('is read as that one attached, with what could not be read of it, or as none', () => {
    const [first, last] = blocks.map(each => workspaceGuidanceSchema.parse(each).workspaces)
    expect(first).toEqual([{ ...blocks[0], name: 'shop' }])
    expect(last![0]).toMatchObject({ sources: [{ path: 'AGENTS.md' }, { path: 'src/AGENTS.md' }] })
    const { sources: _sources, absent: _absent, ...place } = blocks[0]!
    const failed = { path: 'AGENTS.md', reason: 'denied', diagnostic: 'no' }
    expect(
      workspaceGuidanceSchema.parse({ ...place, state: 'unavailable', ...failed }).workspaces,
    ).toEqual([{ ...place, name: 'shop', sources: [], unread: [failed] }])
    expect(workspaceGuidanceSchema.parse({ state: 'inactive' })).toEqual({ workspaces: [] })
  })

  it('is still in force: nothing is told again, and one more workspace brings only its own text', () => {
    const { workspaces } = workspaceGuidanceSchema.parse(blocks.at(-1))
    expect(guidanceBlocks({ workspaces }, before, partition)).toEqual([])
    const more = guidanceBlocks({ workspaces: [...workspaces, DOCS] }, before, partition)
    expect(more.map(each => (JSON.parse(each.text) as Told)['source']?.text)).toEqual([
      undefined,
      'docs AGENTS.md',
    ])
    const { workspace, instance, root } = blocks[0]!
    const index = extendGuidanceIndex(emptyGuidanceIndex(), before, partition)
    expect(index.scopes).toEqual([{ workspace, instance, root }])
  })
})
