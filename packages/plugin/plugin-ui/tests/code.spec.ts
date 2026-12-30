import type { Context } from '@deepseek-ai/cordis'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { fiberOf, type Member } from '@omne-harness/plugin-protocol'
import { handedEntries, installOn, type Code, type Listed } from '@omne-harness/plugin-ui'
import { elsewhereOf, handedNames } from '../src/install.ts'
import {
  GUEST_FORMS_POINT,
  HANDED_POINT,
  PORTS_POINT,
  RENDER_POINT,
  TOKENS_POINT,
  createToastStore,
  defineKeyedPoint,
  definePart,
  definePoint,
  defineRenderPoint,
  tenantScope,
  type ToastBoard,
} from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import {
  connectionPlugin,
  type LoginState,
  type LoginStateSource,
} from '@omne-harness/client-assembly/cordis'
import { accessProtocol } from '@omne-harness/public-contract'
import type { CallReport, Transport } from '@omne-harness/sdk/core'
import { ReferenceShell, startShellOf } from '@omne-harness/shell-contract/testing'

const ALICE =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

class Framed extends ReferenceShell {
  readonly toastStore = createToastStore({
    visible: 2,
    durationMs: 1000,
    schedule: () => () => undefined,
  })

  private readonly watching = new Set<(scope: string | undefined) => void>()
  override readonly scope = {
    get: () => this.tenant,
    set: (scope: string | undefined) => {
      this.tenant = scope
      for (const listener of this.watching) listener(scope)
    },
    subscribe: (listener: (scope: string | undefined) => void) => {
      this.watching.add(listener)
      return () => void this.watching.delete(listener)
    },
  }

  constructor(ctx: Context) {
    super(ctx)
    this.tenant = ALICE
  }

  protected override toasts(): ToastBoard {
    return this.toastStore
  }
}

const tabs = defineKeyedPoint<string>({
  name: 'notes.tabs',
  title: '笔记侧栏',
  subject: { encode: text => text, decode: text => text },
})

const send = definePart<{ label: string }>({
  name: 'notes.send',
  label: '发送按钮',
  summary: '把写好的一条发出去',
  depths: ['render'],
})
const card = defineRenderPoint<{ title: string }>({
  title: 'test',
  name: 'notes.card',
  key: 'the kind of a note',
  summary: 'How a note of one kind is drawn.',
})

type Given = Readonly<{
  React: typeof React
  ui: Readonly<{ Badge: (props: { text: string }) => React.ReactNode }>
  shell: Readonly<Record<string, unknown>>
}>

const ui = { Badge: ({ text }: { text: string }) => React.createElement('b', null, text) }

async function world(files: Readonly<Record<string, unknown>> = {}, more: Partial<Code> = {}) {
  const started = await startShellOf(Framed)
  let inside: ShellService | undefined
  await started.root.plugin({
    name: 'notes-ui',
    inject: ['shell'],
    apply(ctx: Context) {
      send.declare(ctx.shell)
      card.declare(ctx.shell)
      tabs.declare(ctx.shell)
      ctx.shell.putItem(
        { point: 'plugin.guest-forms', key: tabs.name },
        {
          gives: 'a tab',
          example: 'a.js',
          form: (item: unknown) => item,
        },
      )
    },
  })
  await started.root.plugin({
    name: 'loader',
    inject: ['shell'],
    apply(ctx: Context) {
      inside = ctx.shell
    },
  })
  const shell = inside!
  const loaded: string[] = []
  const code: Code = {
    given: { React, ui },
    load: async (name, version, path) => {
      loaded.push(`${name}@${version}/${path}`)
      if (!(path in files)) throw new Error(`Failed to fetch dynamically imported module: ${path}`)
      const file = files[path]
      if (file instanceof Error) throw file
      return file
    },
    ...more,
  }
  const refused: [string, unknown][] = []
  const install = (listed: Listed, given: Code | undefined = code) =>
    installOn(shell, listed, tenantScope(ALICE), given, (target, rejection) =>
      refused.push([target, rejection]),
    )
  const sendDrawn = (label = '发送'): string =>
    renderToStaticMarkup(
      shell.drawn(send.name, () => React.createElement('i', null, 'built in'), { label }),
    )
  const cardDrawn = (kind: string, title: string): string =>
    renderToStaticMarkup(
      card.draw(shell, kind, { title }, () => React.createElement('i', null, 'generic')),
    )
  const lend = (
    name: string,
    make: () => unknown,
    answers: Readonly<Record<string, string>> = {},
    unmake?: (made: unknown) => void,
  ) => {
    const methods = Object.fromEntries(
      Object.entries(answers).map(([method, said]) => [
        method,
        { takes: { kind: 'object', fields: {} }, answers: said },
      ]),
    )
    return shell.putItem(
      { point: PORTS_POINT, key: name },
      { make, methods, ...(unmake !== undefined && { unmake }) },
    )
  }
  const placed = (): string[] =>
    started.shell
      .registry()
      .placed.filter(each => each.instance.fiber.startsWith('plugin:'))
      .map(each => `${each.point} ${each.key}`)
  return { ...started, shell, loaded, install, refused, sendDrawn, cardDrawn, placed, lend }
}

const sendCode: Member = {
  point: RENDER_POINT,
  key: 'notes.send',
  module: 'send.js',
  export: 'send',
}
const cardCode: Member = {
  point: 'notes.card',
  key: 'todo',
  module: 'cards/todo.js',
  export: 'todo',
}
const brand = (...members: Member[]): Listed => ({ name: 'brand', version: 'v1', members })

it('同一插件按标识占用带键列表里的两处，撤下一起消失；同一标识拒绝整份', async () => {
  const put = (id: string) => () => ({ id, order: 1, anchor: 'notes.tabs:book', render: () => id })
  const tab = (id: string): Member => ({
    point: tabs.name,
    key: 'book',
    id,
    rank: 1,
    module: 'tabs.js',
    export: id,
  })
  const t = await world({ 'tabs.js': { read: put('read'), edit: put('edit') } })
  expect((await t.install(brand(tab('read'), tab('read')))).kind).toBe('failed')
  expect(t.loaded).toHaveLength(0)
  expect(t.placed()).toEqual([])
  const result = await t.install(brand(tab('read'), tab('edit')))
  expect(result.kind, JSON.stringify(result)).toBe('installed')
  expect(t.placed()).toEqual(['notes.tabs book', 'notes.tabs book'])
  if (result.kind === 'installed') await result.remove()
  expect(t.placed()).toEqual([])
})

/** A drawing whose own component keeps state: it draws only with the React the host handed over. */
const counting = ({ React: R, ui: kit }: Given) => {
  function Counter({ label }: { label: string }): React.ReactNode {
    const [count] = R.useState(3)
    return R.createElement(
      'span',
      null,
      label,
      ' ',
      R.createElement(kit.Badge, { text: String(count) }),
    )
  }
  return ({ props }: { props: { label: string } }) => R.createElement(Counter, props)
}

async function failure(
  listed: Listed,
  files: Readonly<Record<string, unknown>>,
  code?: 'none',
): Promise<string> {
  const t = await world(files)
  const outcome = await (code === 'none'
    ? installOn(t.shell, listed, tenantScope(ALICE))
    : t.install(listed))
  expect(t.placed()).toEqual([])
  expect(t.sendDrawn()).toBe('<i>built in</i>')
  if (outcome.kind !== 'failed') throw new Error(`it was ${outcome.kind}`)
  return outcome.reason
}

describe('a member that is code', () => {
  it('is loaded from its file, called once with what the host hands over, and its drawing put on the point', async () => {
    const calls: Given[] = []
    const t = await world({
      'send.js': {
        send: (given: Given) => {
          calls.push(given)
          return counting(given)
        },
      },
    })
    const outcome = await t.install(brand(sendCode))
    expect(outcome.kind).toBe('installed')
    expect(t.loaded).toEqual(['brand@v1/send.js'])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.React).toBe(React)
    expect(calls[0]?.ui).toBe(ui)
    expect(Object.isFrozen(calls[0])).toBe(true)
    expect(t.sendDrawn('发出去')).toBe('<span>发出去 <b>3</b></span>')
    expect(t.placed()).toEqual([`${RENDER_POINT} notes.send`])
    if (outcome.kind === 'installed') await outcome.remove()
    expect(t.sendDrawn()).toBe('<i>built in</i>')
  })

  it('draws on a point that picks a drawing by key, and only on the key it names', async () => {
    const t = await world({
      'cards/todo.js': {
        todo:
          ({ React: R }: Given) =>
          ({ subject }: { subject: { title: string } }) =>
            R.createElement('h3', null, subject.title),
      },
    })
    await t.install(brand(cardCode))
    expect(t.cardDrawn('todo', '买菜')).toBe('<h3>买菜</h3>')
    expect(t.cardDrawn('memo', '买菜')).toBe('<i>generic</i>')
  })

  it('is handed a shell that puts nothing: it can go to a page, say something, and read who is signed in', async () => {
    let handed: Given['shell'] | undefined
    const t = await world({
      'send.js': {
        send: (given: Given) => {
          handed = given.shell
          return () => null
        },
      },
    })
    const outcome = await t.install(brand(sendCode))
    expect(Object.keys(handed ?? {}).sort()).toEqual(['navigate', 'scope', 'standing', 'toast'])
    const told = handedEntries({ given: {}, load: async () => ({}) }).map(each => each.name)
    expect(told.filter(name => name.startsWith('shell.')).sort()).toEqual(
      Object.keys(handed ?? {})
        .map(name => `shell.${name}`)
        .sort(),
    )
    expect(Object.isFrozen(handed)).toBe(true)
    const guest = handed as unknown as Pick<ShellService, 'navigate' | 'toast' | 'scope'>
    guest.navigate('notes')
    expect((t.shell as unknown as ReferenceShell).navigated).toEqual(['notes'])
    expect(guest.scope.get()).toBe(ALICE)
    const seen: (string | undefined)[] = []
    const unwatch = guest.scope.subscribe(scope => seen.push(scope))
    t.shell.scope.set(undefined)
    unwatch()
    t.shell.scope.set(ALICE)
    expect(seen).toEqual([undefined])
    guest.toast({ id: 'copied', tone: 'info', title: '已复制' })
    const shown = (): string[] =>
      (t.shell as unknown as Framed).toastStore.shown().map(each => each.toast.id)
    expect(shown()).toEqual(['copied'])
    if (outcome.kind === 'installed') await outcome.remove()
    expect(shown()).toEqual([])
  })

  it('loads the file of each member once it knows every member can be put, and data and code go on together', async () => {
    const t = await world({ 'send.js': { send: () => () => null } })
    const accent: Member = { point: TOKENS_POINT, key: 'shell.app', data: ['not a record'] }
    const outcome = await t.install(brand(sendCode, accent))
    expect(outcome).toMatchObject({ kind: 'failed' })
    expect(t.loaded).toEqual([])
  })

  it.each([
    [
      'its file cannot be fetched',
      {},
      'member 1 (shell.part-render notes.send): send.js could not be loaded: Failed to fetch dynamically imported module: send.js',
    ],
    [
      'its file throws while it is loaded',
      { 'send.js': new Error('boom at the top') },
      'member 1 (shell.part-render notes.send): send.js could not be loaded: boom at the top',
    ],
    [
      'its file has no such export',
      { 'send.js': { other: () => () => null } },
      'member 1 (shell.part-render notes.send): send.js exports no function named send',
    ],
    [
      'its file gives nothing',
      { 'send.js': null },
      'member 1 (shell.part-render notes.send): send.js exports no function named send',
    ],
    [
      'its export is not a function',
      { 'send.js': { send: 'a text' } },
      'member 1 (shell.part-render notes.send): send.js exports no function named send',
    ],
    [
      'its export throws when it is called',
      {
        'send.js': {
          send: () => {
            throw new Error('no window here')
          },
        },
      },
      'member 1 (shell.part-render notes.send): send threw: no window here',
    ],
    [
      'its export gives something that is not a drawing',
      { 'send.js': { send: () => ({ render: 'later' }) } },
      'member 1 (shell.part-render notes.send): the item lacks render (function)',
    ],
  ] as const)('fails the whole plugin when %s', async (_name, files, reason) => {
    const other = { 'cards/todo.js': { todo: () => () => null } }
    expect(await failure(brand(sendCode, cardCode), { ...other, ...files })).toBe(reason)
  })

  it.each([
    ['a point that takes data', { ...sendCode, point: TOKENS_POINT, key: 'shell.app' }],
  ] as const)('fails before any file is loaded when it names %s', async (_name, member) => {
    const t = await world({ 'send.js': { send: () => () => null } })
    const outcome = await t.install(brand(member))
    expect(outcome).toEqual({
      kind: 'failed',
      reason: `member 1 (${member.point} ${member.key}): the point takes data; this member gives code`,
    })
    expect(t.loaded).toEqual([])
  })

  it('waits, before any file is loaded, when it names a point that is not declared', async () => {
    const t = await world({ 'send.js': { send: () => () => null } })
    expect(await t.install(brand({ ...sendCode, point: 'notes.nowhere' }))).toEqual({
      kind: 'waiting',
      lacks: [{ kind: 'point', name: 'notes.nowhere' }],
    })
    expect(t.loaded).toEqual([])
  })

  it('fails when it writes a rank: a point that takes a drawing holds one item for a key', async () => {
    const t = await world({ 'send.js': { send: () => () => null } })
    expect(await t.install(brand({ ...sendCode, rank: 2 }))).toEqual({
      kind: 'failed',
      reason:
        'member 1 (shell.part-render notes.send): the point holds one item for a key, so a member writes no id and no rank',
    })
    expect(t.loaded).toEqual([])
  })

  it('fails as a whole when the part does not open a drawing, and says what the shell said', async () => {
    const closed = definePart({
      name: 'notes.title',
      label: '标题',
      summary: '这一页的名字',
      depths: ['style'],
    })
    const t = await world({ 'send.js': { send: () => () => null } })
    await t.root.plugin({
      name: 'notes-ui',
      inject: ['shell'],
      apply: (ctx: Context) => closed.declare(ctx.shell),
    })
    const outcome = await t.install(brand({ ...sendCode, key: 'notes.title' }))
    expect(outcome).toEqual({
      kind: 'failed',
      reason: `${RENDER_POINT} notes.title: the part notes.title does not open render`,
    })
    expect(t.placed()).toEqual([])
  })

  it('is loaded all the same when its drawing throws as it draws: that place falls back, and the rest of the plugin stands', async () => {
    const t = await world({
      'send.js': {
        send: () => () => {
          throw new Error('drawn badly')
        },
      },
      'cards/todo.js': {
        todo:
          ({ React: R }: Given) =>
          ({ subject }: { subject: { title: string } }) =>
            R.createElement('h3', null, subject.title),
      },
    })
    const outcome = await t.install(brand(sendCode, cardCode))
    expect(outcome.kind).toBe('installed')
    expect(t.sendDrawn()).toBe('<i>built in</i>')
    expect(t.cardDrawn('todo', '买菜')).toBe('<h3>买菜</h3>')
  })

  it('is not loaded by an application that loads no code', async () => {
    expect(await failure(brand(sendCode), {}, 'none')).toBe(
      'member 1 (shell.part-render notes.send): this application loads no code',
    )
  })

  it('installs plain data points without a guest form, and checks data points with a guest form against takes', async () => {
    const t = await world({})
    await t.root.plugin({
      name: 'more-ui',
      inject: ['shell'],
      apply(ctx: Context) {
        ctx.shell.declare({
          name: 'more.plain-data',
          title: '纯数据点',
          tree: 'client',
          arity: 'keyed-one',
          keyFrom: null,
          key: 'name',
          gives: 'nothing',
          item: {
            kind: 'data',
            fields: { text: 'string' },
            shape: { kind: 'object', fields: { text: { shape: { kind: 'text' } } } },
          },
          trial: 'put data',
          example: '{"point":"more.plain-data","key":"a","data":{"text":"hi"}}',
          resolve: 'most-specific',
          binding: 'run',
          onError: 'refused',
          version: 1,
          revision: 1,
          keys: 'private',
          conformance: null,
          summary: 'plain data point',
        })
        definePart<{ label: string }>({
          name: 'more.themed',
          label: '主题块',
          summary: '允许换令牌的部位',
          depths: ['tokens'],
        }).declare(ctx.shell)
        ctx.shell.declare({
          name: 'more.form-data',
          title: '带写法的数据点',
          tree: 'client',
          arity: 'keyed-one',
          keyFrom: null,
          key: 'name',
          gives: 'nothing',
          item: {
            kind: 'data',
            fields: { text: 'string' },
            shape: { kind: 'json' },
          },
          trial: 'put data',
          example: '{"point":"more.form-data","key":"a","data":{"text":"hi"}}',
          resolve: 'most-specific',
          binding: 'run',
          onError: 'refused',
          version: 1,
          revision: 1,
          keys: 'private',
          conformance: null,
          summary: 'form data point',
        })
        ctx.shell.putItem(
          { point: GUEST_FORMS_POINT, key: 'more.form-data' },
          {
            form: (given: unknown) => ({ text: String((given as { text: string }).text) }),
            takes: { kind: 'object', fields: { text: { shape: { kind: 'text' } } } },
            example: '{"text":"hi"}',
            trial: 'put data',
          },
        )
      },
    })
    const okPlain = await t.install(
      brand({ point: 'more.plain-data', key: 'a', data: { text: 'hello' } }),
    )
    expect(okPlain.kind).toBe('installed')
    const badForm = await t.install(brand({ point: 'more.form-data', key: 'a', data: { text: 7 } }))
    expect(badForm).toEqual({
      kind: 'failed',
      reason: 'member 1 (more.form-data a): text: the number 7; this place takes text',
    })
    const okForm = await t.install(
      brand({ point: 'more.form-data', key: 'a', data: { text: 'good' } }),
    )
    expect(okForm.kind).toBe('installed')
    const badTokens = await t.install(
      brand({ point: TOKENS_POINT, key: 'shell.sidebar', data: ['bad'] }),
    )
    expect(badTokens).toEqual({
      kind: 'failed',
      reason: `member 1 (${TOKENS_POINT} shell.sidebar): the value: a list; this place takes an object of any names`,
    })
    const okTokens = await t.install(brand({ point: TOKENS_POINT, key: 'more.themed', data: {} }))
    expect(okTokens.kind).toBe('installed')
    expect(
      elsewhereOf({ carries: point => !point.startsWith('desk.') }, [
        { point: 'desk.widget', key: 'clock', data: {} },
        { point: 'desk.tray', key: '', id: '', data: {} },
        { point: 'desk.panel', key: 'p', id: 'main', data: {} },
      ]),
    ).toStrictEqual([
      { point: 'desk.widget', key: 'clock' },
      { point: 'desk.tray', key: '' },
      { point: 'desk.panel', key: 'p', id: 'main' },
    ])
  })

  it('fills an omitted or empty attached tab label from manifest title, while keeping an explicit label or plain point untouched', async () => {
    const sidePoint = definePoint<string>({
      name: 'more.tabs',
      title: '测试页签',
      summary: '页签附着点',
      subject: { encode: s => s, decode: s => s },
    })
    const t = await world({
      'tabs.js': {
        omitted: () => ({ id: 't1', order: 1, anchor: 'more.tabs', render: () => null }),
        empty: () => ({ id: 't2', order: 2, label: '', anchor: 'more.tabs', render: () => null }),
        explicit: () => ({
          id: 't3',
          order: 3,
          label: '自定名',
          anchor: 'more.tabs',
          render: () => null,
        }),
        plain: () => () => null,
      },
    })
    await t.root.plugin({
      name: 'more-tabs-ui',
      inject: ['shell'],
      apply(ctx: Context) {
        sidePoint.declare(ctx.shell)
      },
    })
    const installed = await t.install(
      brand(
        {
          point: 'more.tabs',
          key: '',
          id: 't1',
          rank: 1,
          title: '看屏幕',
          module: 'tabs.js',
          export: 'omitted',
        },
        {
          point: 'more.tabs',
          key: '',
          id: 't2',
          rank: 2,
          title: '空标签回退',
          module: 'tabs.js',
          export: 'empty',
        },
        {
          point: 'more.tabs',
          key: '',
          id: 't3',
          rank: 3,
          title: '不覆盖',
          module: 'tabs.js',
          export: 'explicit',
        },
        {
          point: 'more.tabs',
          key: '',
          id: 't4',
          rank: 4,
          title: '',
          module: 'tabs.js',
          export: 'omitted',
        },
        {
          point: RENDER_POINT,
          key: 'notes.send',
          title: '发送别名',
          module: 'tabs.js',
          export: 'plain',
        },
      ),
    )
    expect(installed.kind).toBe('installed')
    const items = t.shell
      .registry()
      .placed.filter(e => e.point === 'more.tabs')
      .map(e => [e.id, (e.item as { label?: string }).label])
    expect(items).toEqual([
      ['t1', '看屏幕'],
      ['t2', '空标签回退'],
      ['t3', '自定名'],
      ['t4', undefined],
    ])
    const sendPlaced = t.shell
      .registry()
      .placed.find(e => e.point === RENDER_POINT && e.key === 'notes.send')
    expect(sendPlaced === undefined ? false : 'label' in (sendPlaced.item as object)).toBe(false)
  })
})

describe('the source a member of code is put with', () => {
  const files = {
    'send.js': { send: () => () => null },
    'cards/todo.js': { todo: () => () => null },
  }
  const range = { points: [card.name], parts: [send.name] }
  const place = (name: string, version: string): string => `/bridge/plugins/${name}/${version}/`

  it('is the module under the files of this version, the export it names, and the files', async () => {
    const t = await world(files, { files: place })
    expect((await t.install(brand(sendCode, cardCode))).kind).toBe('installed')
    const at = '/bridge/plugins/brand/v1/'
    expect(t.shell.projection(range)).toMatchObject({
      drawings: [
        {
          point: RENDER_POINT,
          key: 'notes.send',
          source: { module: `${at}send.js`, export: 'send', files: at },
        },
        {
          point: 'notes.card',
          key: 'todo',
          source: { module: `${at}cards/todo.js`, export: 'todo', files: at },
        },
      ],
      unreachable: [],
    })
  })

  it('is not given where the application gives no place for the files: the drawing counts here and reaches no other surface', async () => {
    const t = await world(files)
    expect((await t.install(brand(sendCode, cardCode))).kind).toBe('installed')
    const by = [fiberOf('brand')]
    expect(t.shell.projection(range)).toMatchObject({
      drawings: [],
      unreachable: [
        { point: RENDER_POINT, key: 'notes.send', by },
        { point: 'notes.card', key: 'todo', by },
      ],
    })
  })
})

type Tree = Parameters<typeof accessProtocol.operations.scoped.outcomes.succeeded.write>[0]
type Told = Tree['protocols'][number]['contract']

const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 1_024,
  maxMembers: 64,
  maxStringLength: 1_024,
  maxNumberLength: 32,
}

function treeOf(value: unknown): Told {
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  const entries = Object.entries(value as object).map(([key, each]) => ({
    key,
    value: treeOf(each),
  }))
  return { kind: 'object', entries }
}

const WEATHER = {
  name: 'weather',
  major: 1,
  operations: {
    look: {
      effect: 'read',
      limit: 'small',
      body: { kind: 'object', fields: {} },
      result: { kind: 'text' },
    },
    mine: {
      effect: 'read',
      limit: 'small',
      body: { kind: 'object', fields: { tenant: { rule: { kind: 'tenant' } } } },
      result: { kind: 'text' },
    },
  },
}

const SUNNY = (): CallReport => ({
  kind: 'answered',
  outcome: 'succeeded',
  body: { kind: 'string', value: 'sunny' },
})

/** A connection whose login a test signs in: `scoped` then tells the tenant's protocol, and a call of it answers. */
async function connected(root: Context, look: () => CallReport = SUNNY) {
  let state: LoginState = 'signed-out'
  const listeners = new Set<(state: LoginState) => void>()
  const login: LoginStateSource = {
    state: () => state,
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const sent: unknown[] = []
  const scoped = { protocols: [{ name: 'weather', major: 1, contract: treeOf(WEATHER) }] }
  const written = accessProtocol.operations.scoped.outcomes.succeeded.write(scoped, LIMITS)
  if (!written.ok) throw new Error('an answer outside access/v1')
  const transport: Transport = {
    call: async request => {
      if (request.operation === 'scoped')
        return { kind: 'answered', outcome: 'succeeded', body: written.value }
      sent.push(request.body)
      return look()
    },
    async *observe(request) {
      yield* []
      await new Promise(resolve => request.signal.addEventListener('abort', resolve))
      return { kind: 'aborted' }
    },
  }
  await root.plugin(connectionPlugin({ transport, login }))
  return {
    sent,
    async signIn() {
      state = 'signed-in'
      for (const listener of Array.from(listeners)) listener(state)
      for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve))
    },
  }
}

type Port = Readonly<Record<string, (body: unknown) => Promise<unknown>>>

const WHY = { at: ['city'], given: '"Atlantis"', allows: 'a city the service knows' }
const REJECTED: CallReport = {
  kind: 'answered',
  outcome: 'protocol-rejected',
  body: {
    kind: 'object',
    entries: [
      {
        key: 'rejection',
        value: {
          kind: 'object',
          entries: [
            { key: 'at', value: { kind: 'array', items: [{ kind: 'string', value: 'city' }] } },
            { key: 'given', value: { kind: 'string', value: '"Atlantis"' } },
            { key: 'allows', value: { kind: 'string', value: 'a city the service knows' } },
          ],
        },
      },
    ],
  },
}

describe('the ports the code of a plugin is handed on the client', () => {
  it('a protocol in needs is a client always there: unavailable before the protocol is, through once the login reads it', async () => {
    const handed: Readonly<{ ports: Readonly<Record<string, Port>> }>[] = []
    const t = await world({
      'send.js': {
        send: (given: Given & { ports: Readonly<Record<string, Port>> }) => {
          handed.push(given)
          return counting(given)
        },
      },
    })
    const link = await connected(t.root)
    const outcome = await t.install({ ...brand(sendCode), needs: ['weather/v1'] })
    expect(outcome.kind).toBe('installed')
    const ports = handed[0]!.ports
    expect(Object.keys(ports)).toEqual(['weather/v1'])
    expect(Object.isFrozen(ports)).toBe(true)
    expect(await ports['weather/v1']!['look']!({})).toEqual({ outcome: 'unavailable' })
    await link.signIn()
    expect(await ports['weather/v1']!['look']!({})).toEqual({ outcome: 'succeeded', body: 'sunny' })
  })

  it('tells the code why a protocol it needs answers unavailable: not here, then open; a protocol it does not need is not its to ask', async () => {
    const handed: (Given & { ports: Readonly<Record<string, Port>> })[] = []
    const t = await world({
      'send.js': {
        send: (given: Given & { ports: Readonly<Record<string, Port>> }) => {
          handed.push(given)
          return counting(given)
        },
      },
    })
    const link = await connected(t.root)
    await t.install({ ...brand(sendCode), needs: ['weather/v1'] })
    const shell = handed[0]!.shell as unknown as Readonly<{
      standing: (need: string) => unknown
    }>
    expect(shell.standing('weather/v1')).toEqual({ kind: 'absent' })
    expect(shell.standing('weather/v2')).toBeUndefined()
    await link.signIn()
    expect(shell.standing('weather/v1')).toEqual({ kind: 'open' })
  })

  it('a call that names the tenant takes it as the text the shell gives, and one that is no tenant is not sent', async () => {
    const handed: Readonly<{ ports: Readonly<Record<string, Port>> }>[] = []
    const t = await world({
      'send.js': {
        send: (given: Given & { ports: Readonly<Record<string, Port>> }) => {
          handed.push(given)
          return counting(given)
        },
      },
    })
    const link = await connected(t.root)
    await t.install({ ...brand(sendCode), needs: ['weather/v1'] })
    await link.signIn()
    const mine = handed[0]!.ports['weather/v1']!['mine']!
    const text =
      '{"organization":"org_0kkc1y8erkp6n900c98stehdj1","account":"acc_ybw780jqd1xpe7q5mbbbqpmw6s"}'
    expect(await mine({ tenant: text })).toEqual({ outcome: 'succeeded', body: 'sunny' })
    expect(link.sent).toEqual([
      { kind: 'object', entries: [{ key: 'tenant', value: { kind: 'string', value: text } }] },
    ])
    await expect(mine({ tenant: 'the first tenant' })).rejects.toThrow('weather/v1/mine: tenant is')
    await expect(mine({ tenant: 7 })).rejects.toThrow('weather/v1/mine: tenant is')
    expect(link.sent).toHaveLength(1)
  })

  it('tells the plugin of each call it could not send and of each answer that rejected it, with where, given and allows', async () => {
    const handed: Readonly<{ ports: Readonly<Record<string, Port>> }>[] = []
    const t = await world({
      'send.js': {
        send: (given: Given & { ports: Readonly<Record<string, Port>> }) => {
          handed.push(given)
          return counting(given)
        },
      },
    })
    let answer = SUNNY
    const link = await connected(t.root, () => answer())
    await t.install({ ...brand(sendCode), needs: ['weather/v1'] })
    await link.signIn()
    const look = handed[0]!.ports['weather/v1']!['look']!
    await expect(look({ city: 'Paris' })).rejects.toThrow('weather/v1/look: city is')
    answer = () => REJECTED
    expect(await look({})).toEqual({ outcome: 'protocol-rejected', rejection: WHY })
    answer = SUNNY
    expect(await look({})).toEqual({ outcome: 'succeeded', body: 'sunny' })
    expect(t.refused).toEqual([
      [
        'weather/v1/look',
        {
          at: ['city'],
          given: '"Paris"',
          allows: 'no field "city" here: an empty object',
        },
      ],
      ['weather/v1/look', WHY],
    ])
  })

  it("does not send what is a person's own decision, says so to the plugin, and sends the rest of that protocol", async () => {
    const handed: Readonly<{ ports: Readonly<Record<string, Port>> }>[] = []
    const t = await world({
      'send.js': {
        send: (given: Given & { ports: Readonly<Record<string, Port>> }) => {
          handed.push(given)
          return counting(given)
        },
      },
    })
    const link = await connected(t.root)
    const reached: string[] = []
    const reaching = (name: string) => () => {
      reached.push(name)
      return Promise.resolve({ outcome: 'succeeded', body: name })
    }
    const cards = { decide: reaching('decide'), list: reaching('list') }
    const put = (byPerson?: readonly string[]) =>
      (t.root.get('dynamis') as Readonly<{ put(entries: object[]): () => unknown }>).put([
        {
          point: 'connection.protocols',
          key: 'cards/v3',
          id: '',
          scope: [],
          rank: 0,
          digest: `cards/v3 ${String(byPerson)}`,
          item: { protocol: 'cards', major: 3, client: cards, ...(byPerson && { byPerson }) },
        },
      ])
    await t.install({ ...brand(sendCode), needs: ['cards/v3'] })
    const port = handed[0]!.ports['cards/v3']!
    expect(await port['decide']!({ allow: true })).toEqual({ outcome: 'unavailable' })
    const take = put(['decide'])
    expect(await port['decide']!({ allow: true })).toEqual({ outcome: 'denied' })
    expect(await port['list']!({})).toEqual({ outcome: 'succeeded', body: 'list' })
    expect(reached).toEqual(['list'])
    expect(t.refused).toEqual([
      ['cards/v3/decide', { at: [], given: '', allows: expect.stringContaining('only a person') }],
    ])
    await take()
    put()
    expect(await port['decide']!({})).toEqual({ outcome: 'succeeded', body: 'decide' })
    expect(link.sent).toEqual([])
  })

  it('a plugin that names in needs a port this tree lends gets what the port makes', async () => {
    const handed: Readonly<{ ports: Readonly<Record<string, Port>> }>[] = []
    const t = await world({
      'send.js': {
        send: (given: Given & { ports: Readonly<Record<string, Port>> }) => {
          handed.push(given)
          return counting(given)
        },
      },
    })
    const made: string[] = []
    const watch = { watch: (what: string) => `watching ${what}` }
    t.lend('observe', () => {
      made.push('observe')
      return watch
    })
    t.lend('call', () => ({ now: () => 'idle' }))
    const outcome = await t.install({ ...brand(sendCode), needs: ['observe'] })
    expect(outcome).toMatchObject({ kind: 'installed' })
    expect(handed[0]!.ports['observe']).toBe(watch)
    expect((handed[0]!.ports['observe'] as unknown as typeof watch).watch('a window')).toBe(
      'watching a window',
    )
    // The port is made once, for the one plugin that named it, and the one it did not name is not made.
    expect(made).toEqual(['observe'])
    expect(handed[0]!.ports['call']).toBeUndefined()
  })

  it('the item of a port tells what each of its methods takes and answers, and the tree names the port', async () => {
    const t = await world({ 'send.js': { send: counting } })
    t.lend('observe', () => ({}), {
      watch: 'watch({ why }) asks the person for a target and answers a lend, or why not',
      release: 'release({ lend }) ends one lend of this page',
    })
    expect(t.shell.lentPortNames()).toEqual(['observe'])
    expect(t.shell.lentPort('observe')?.methods).toEqual({
      watch: {
        takes: { kind: 'object', fields: {} },
        answers: 'watch({ why }) asks the person for a target and answers a lend, or why not',
      },
      release: {
        takes: { kind: 'object', fields: {} },
        answers: 'release({ lend }) ends one lend of this page',
      },
    })
    expect(t.shell.lentPort('nowhere')).toBeUndefined()
    expect(t.shell.described().points.map(point => point.name)).toContain(PORTS_POINT)
  })

  it('a plugin may name a port and a protocol at once', async () => {
    const handed: Readonly<{ ports: Readonly<Record<string, Port>> }>[] = []
    const t = await world({
      'send.js': {
        send: (given: Given & { ports: Readonly<Record<string, Port>> }) => {
          handed.push(given)
          return counting(given)
        },
      },
    })
    t.lend('observe', () => ({ watch: () => 'watching' }))
    const outcome = await t.install({ ...brand(sendCode), needs: ['observe', 'weather/v1'] })
    expect(outcome).toMatchObject({ kind: 'installed' })
    expect(Object.keys(handed[0]!.ports).sort()).toEqual(['observe', 'weather/v1'])
  })

  it('a plugin that names what this side neither lends nor serves fails, and the reason lists what it lends', async () => {
    const t = await world({ 'send.js': { send: counting } })
    t.lend('observe', () => ({}))
    t.lend('call', () => ({}))
    const outcome = await t.install({ ...brand(sendCode), needs: ['net.fetch'] })
    expect(outcome).toEqual({
      kind: 'failed',
      reason: 'needs net.fetch: this side lends no port of that name; it lends call, observe',
    })
    expect(t.loaded).toEqual([])
  })

  it('names what it lends as none when the point holds nothing', async () => {
    const t = await world({ 'send.js': { send: counting } })
    const outcome = await t.install({ ...brand(sendCode), needs: ['net.fetch'] })
    expect(outcome).toEqual({
      kind: 'failed',
      reason: 'needs net.fetch: this side lends no port of that name; it lends none',
    })
    expect(t.loaded).toEqual([])
  })

  it('a port that says how it is unmade is unmade with what it made when the plugin is removed', async () => {
    const t = await world({ 'send.js': { send: counting } })
    const watch = { watch: () => 'watching' }
    const unmade: unknown[] = []
    t.lend(
      'observe',
      () => watch,
      {},
      made => void unmade.push(made),
    )
    const outcome = await t.install({ ...brand(sendCode), needs: ['observe'] })
    if (outcome.kind !== 'installed') throw new Error('not installed')
    expect(unmade).toEqual([])
    await outcome.remove()
    expect(unmade).toEqual([watch])
  })

  it('a plugin that fails after its ports were made leaves none of them made', async () => {
    const t = await world({ 'send.js': { send: counting } })
    const unmade: unknown[] = []
    t.lend(
      'observe',
      () => 'observe-port',
      {},
      made => void unmade.push(made),
    )
    const outcome = await t.install({ ...brand(sendCode), needs: ['observe', 'nowhere'] })
    expect(outcome.kind).toBe('failed')
    expect(unmade).toEqual(['observe-port'])
    const missing: Member = { ...sendCode, module: 'absent.js' }
    expect((await t.install({ ...brand(missing), needs: ['observe'] })).kind).toBe('failed')
    expect(unmade).toEqual(['observe-port', 'observe-port'])
  })

  it('a port whose unmake throws does not keep the plugin from being removed', async () => {
    const t = await world({ 'send.js': { send: counting } })
    t.lend(
      'observe',
      () => ({}),
      {},
      () => {
        throw new Error('nothing to end')
      },
    )
    const outcome = await t.install({ ...brand(sendCode), needs: ['observe'] })
    if (outcome.kind !== 'installed') throw new Error('not installed')
    await expect(outcome.remove()).resolves.toBeUndefined()
    expect(t.placed()).toEqual([])
  })

  it('a port whose make throws fails the plugin, and the reason names the port', async () => {
    const t = await world({ 'send.js': { send: counting } })
    t.lend('observe', () => {
      throw new Error('the screen is not ours to lend')
    })
    const outcome = await t.install({ ...brand(sendCode), needs: ['observe'] })
    expect(outcome).toEqual({
      kind: 'failed',
      reason: 'needs observe: make threw: the screen is not ours to lend',
    })
    expect(t.loaded).toEqual([])
  })
})

describe('pieces handed dynamically on plugin.handed', () => {
  it('merges ui.* and top-level pieces into handed and entries while their module lives, keeps reserved slots, and withdraws them on dispose', async () => {
    const seen: Record<string, unknown>[] = []
    const LateMeter = ({ reading }: { reading: number }) =>
      React.createElement('meter', { value: reading }, String(reading))
    const t = await world(
      {
        'send.js': {
          send: (given: Record<string, unknown>) => {
            seen.push(given)
            const pieces = given['ui'] as { LateMeter: typeof LateMeter }
            return () => React.createElement(pieces.LateMeter, { reading: 42 })
          },
        },
      },
      {
        entries: [{ name: 'ui.Badge', kind: 'part', says: 'draws a badge' }],
      },
    )
    const codeFor = {
      given: { React, ui },
      entries: [{ name: 'ui.Badge', kind: 'part' as const, says: 'draws a badge' }],
      load: async () => ({}),
    }

    const late = t.root.plugin({
      name: 'late-kit-ui',
      inject: ['shell'],
      apply(ctx: Context) {
        ctx.shell.putItem(
          { point: HANDED_POINT, key: 'ui.LateMeter' },
          { value: LateMeter, kind: 'part', says: 'function LateMeter({ reading }): ReactElement' },
        )
        ctx.shell.putItem(
          { point: HANDED_POINT, key: 'lateKit' },
          { value: Object.freeze({ tag: 'v1' }), kind: 'object', says: 'late helper object' },
        )
        ctx.shell.putItem(
          { point: HANDED_POINT, key: 'shell' },
          { value: 'hijack', kind: 'value', says: 'must not override shell' },
        )
        for (const ignored of ['ui.', 'ui.Deep.Piece', 'top.nested', 'ports', 'files', 'ui']) {
          ctx.shell.putItem(
            { point: HANDED_POINT, key: ignored },
            { value: 'ignored', kind: 'value', says: 'ignored' },
          )
        }
      },
    })
    await late.await()

    expect(handedNames(codeFor, t.shell)).toContain('ui.LateMeter')
    expect(handedNames(codeFor, t.shell)).toContain('lateKit')
    expect(handedNames(codeFor, t.shell)).toContain('lateKit.tag')
    for (const ignored of ['ui.', 'ui.Deep.Piece', 'top.nested']) {
      expect(handedNames(codeFor, t.shell)).not.toContain(ignored)
      expect(handedEntries(codeFor, t.shell).find(e => e.name === ignored)).toBeUndefined()
    }
    const noUiCode = { given: { React }, load: async () => ({}) }
    expect(handedNames(noUiCode, t.shell)).not.toContain('ui.LateMeter')
    expect(handedNames(noUiCode, t.shell)).not.toContain('ui')
    expect(handedNames(noUiCode, t.shell)).toContain('lateKit')
    expect(handedEntries(noUiCode, t.shell).map(e => e.name)).not.toContain('ui')
    const nullUiCode = { given: { React, ui: null }, load: async () => ({}) }
    expect(handedNames(nullUiCode, t.shell)).not.toContain('ui.LateMeter')
    const arrayUiCode = { given: { React, ui: [1] }, load: async () => ({}) }
    expect(handedNames(arrayUiCode, t.shell)).not.toContain('ui.LateMeter')
    expect(Object.isFrozen((seen[0]?.['ui'] ?? ui) as object)).toBe(false)
    const entries = handedEntries(codeFor, t.shell)
    expect(entries.find(e => e.name === 'ui.LateMeter')).toEqual({
      name: 'ui.LateMeter',
      kind: 'part',
      says: 'function LateMeter({ reading }): ReactElement',
    })
    expect(entries.find(e => e.name === 'lateKit')?.kind).toBe('object')
    expect(entries.find(e => e.name === 'shell')?.kind).toBe('object')

    const outcome = await t.install(brand(sendCode))
    expect(outcome.kind).toBe('installed')
    expect(t.sendDrawn()).toBe('<meter value="42">42</meter>')
    expect(Object.isFrozen(seen[0]?.['ui'])).toBe(true)
    expect('files' in (seen[0] ?? {})).toBe(false)
    expect((seen[0]?.['lateKit'] as { tag: string } | undefined)?.tag).toBe('v1')
    expect(typeof (seen[0]?.['shell'] as { navigate?: unknown } | undefined)?.navigate).toBe(
      'function',
    )

    if (outcome.kind === 'installed') await outcome.remove()
    await late.dispose()

    expect(handedNames(codeFor, t.shell)).not.toContain('ui.LateMeter')
    expect(handedNames(codeFor, t.shell)).not.toContain('lateKit')
    expect(handedEntries(codeFor, t.shell).find(e => e.name === 'ui.LateMeter')).toBeUndefined()
    expect(handedEntries(codeFor, t.shell).find(e => e.name === 'lateKit')).toBeUndefined()
    expect(handedEntries(undefined, t.shell)).toEqual([])
    expect(handedNames(undefined, t.shell)).toEqual([])
    expect(handedEntries({ given: {}, load: async () => ({}) }, {}).map(e => e.name)).toEqual([
      'files',
      'ports',
      'shell',
      'shell.navigate',
      'shell.scope',
      'shell.standing',
      'shell.toast',
    ])
    expect(
      handedEntries({
        given: {},
        entries: [
          { name: 'zebra', kind: 'value', says: 'z' },
          { name: 'alpha', kind: 'value', says: 'a' },
        ],
        load: async () => ({}),
      }).map(e => e.name),
    ).toEqual([
      'alpha',
      'files',
      'ports',
      'shell',
      'shell.navigate',
      'shell.scope',
      'shell.standing',
      'shell.toast',
      'zebra',
    ])
    const emptyKeyEntries = handedEntries(codeFor, {
      handedPieces: () => [{ name: '', piece: { value: 1, kind: 'value', says: 'empty' } }],
    })
    expect(emptyKeyEntries.find(e => e.name === '')).toBeUndefined()
    expect(
      elsewhereOf({ carries: p => p !== 'desk.widget' }, [
        { point: 'desk.widget', key: 'w1', id: '', data: {} },
        { point: 'desk.widget', key: 'w2', id: 'item-2', data: {} },
      ]),
    ).toEqual([
      { point: 'desk.widget', key: 'w1' },
      { point: 'desk.widget', key: 'w2', id: 'item-2' },
    ])
  })
})
