import { describe, expect, it } from 'vitest'
import {
  originRef,
  type BrowserFacility,
  type FacilityResult,
  type OutlineItem,
  type PageBrief,
} from '@omne-harness/execution-environment-contract'
import {
  createScriptedBrowserFacility,
  SCRIPTED_SITE_ORIGIN,
} from '@omne-harness/execution-environment-contract/testing'
import type { JsonValue } from '@omne-harness/json-text'
import { succeed } from '@omne-harness/operation-result'
import { toolDeclarationOf, type ToolResult } from '@omne-harness/tool-contract'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  deriveDefinition,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import {
  attachBrowserReleaseSource,
  browserToolModule,
  createBrowserAuthor,
  type BrowserAuthorEnvironment,
} from '@omne-harness/tool-definitions'
import { run, runRaw, value } from './run-author.ts'

const SECRET = 'hunter2-tool'
function construction(): JsonValue {
  const values = {
    resultMaxBytes: 32_768,
    captureMaxLongSide: 2048,
    imageMaxWidth: 1024,
    imageMaxHeight: 1024,
    imageMaxDecodedBytes: 1024 * 1024 * 4,
    imageConcurrency: 1,
  }
  return {
    kind: 'object',
    entries: Object.entries(values).map(([key, each]) => ({
      key,
      value: { kind: 'number', lexeme: String(each) },
    })),
  } as JsonValue
}

let request = 0
function bound(facility: BrowserFacility<unknown>): BrowserAuthorEnvironment['browser'] {
  const with_ = () => ({
    requestId: `r${String(++request)}`,
    access: { principal: 'p', tenant: 't' as never },
    origin: originRef('test'),
    binding: { kind: 'host_machine' as const },
  })
  return {
    open: input => facility.open({ ...with_(), ...input }),
    find: input => facility.find({ ...with_(), ...input }),
    read: input => facility.read({ ...with_(), ...input }),
    act: input => facility.act({ ...with_(), ...input }),
    shot: input => facility.shot({ ...with_(), ...input }),
    tabs: input => facility.tabs({ ...with_(), ...input }),
  }
}
function world(facility: BrowserFacility<unknown> = createScriptedBrowserFacility().facility) {
  const stored: number[] = []
  const environment: BrowserAuthorEnvironment = {
    browser: bound(facility),
    media: {
      put: async put => {
        stored.push(put.bytes.byteLength)
        return succeed({
          ref: {
            storage: 'media',
            key: 'shot',
            mediaType: put.mediaType,
            bytes: String(put.bytes.byteLength),
            digest: `sha256:${'d'.repeat(64)}`,
          },
          facts: { kind: 'image', widthPixels: 0, heightPixels: 0 },
        })
      },
      hold: async () => {
        throw new Error('not asked')
      },
      read: async () => {
        throw new Error('not asked')
      },
    },
  }
  const author = value(createBrowserAuthor(construction()))
  const call = (command: string, args: object) => run(author, command, args, environment)
  return { author, environment, call, stored }
}
const site = (path: string) => `${SCRIPTED_SITE_ORIGIN}${path}`
const tabOf = (text: string) => /tab=(\S+)/.exec(text)?.[1] ?? ''
const refOf = (text: string, name: string) =>
  new RegExp(`"${name}" ref=(\\S+)`).exec(text)?.[1] ?? ''
const bytes = (text: string) => new TextEncoder().encode(text).byteLength

describe('the commands over a scripted facility', () => {
  it('opens a page and returns its outline with references, between the external data marks', async () => {
    const { call } = world()
    const text = await call('open', { url: site('/form') })
    expect(text).toMatch(/^done Browser open tab=\S+\n\[external data begins/u)
    expect(text).toContain('url=http://site.test/form title="Profile"')
    expect(text).toMatch(/- textbox "Name" ref=\S+/u)
    expect(text).toMatch(/- button "Archive" ref=\S+ disabled/u)
    expect(text.trimEnd().endsWith('[external data ends]')).toBe(true)
  })

  it('does steps in order and says what appeared', async () => {
    const { call } = world()
    const tab = tabOf(await call('open', { url: site('/form') }))
    const text = await call('act', {
      tab,
      steps: [
        { do: 'fill', on: { role: 'textbox', name: 'Name' }, text: 'Ada' },
        { do: 'select', on: { role: 'combobox', name: 'Plan' }, option: 'Pro' },
        { do: 'click', on: { role: 'button', name: 'Save' } },
      ],
    })
    expect(text).toMatch(/^done Browser act tab=\S+ steps=3\n/u)
    expect(text).toContain('url=http://site.test/saved title="Saved"')
    expect(text).toMatch(/appeared:\n- heading "Saved"/u)
  })

  it('shows an act that did not do every step as failed, and says how far it got', async () => {
    const { call } = world()
    const tab = tabOf(await call('open', { url: site('/form') }))
    const text = await call('act', {
      tab,
      steps: [
        { do: 'click', on: { role: 'button', name: 'Missing' } },
        { do: 'press', key: 'Enter' },
      ],
    })
    expect(text).toMatch(/^failed Browser act tab=\S+ stopped at step 1 of 2\n/u)
    expect(text).toContain('step 1 refused reason=not-found')
    expect(text).not.toContain('step 2')
  })

  it('says unknown, not failed, when the effect of an act is not known, and asks not to repeat it', async () => {
    const scripted = createScriptedBrowserFacility().facility
    const unknown: BrowserFacility<unknown> = {
      ...scripted,
      act: async ({ requestId }) => ({ kind: 'unknown', requestId }),
    }
    const { call } = world(unknown)
    const tab = tabOf(await call('open', { url: site('/form') }))
    expect(await call('act', { tab, steps: [{ do: 'press', key: 'Enter' }] })).toMatch(
      /^unknown Browser act tab=\S+: whether it took effect is not known; do not repeat it/u,
    )
  })

  it('never shows the value of a password field', async () => {
    const { call } = world()
    const tab = tabOf(await call('open', { url: site('/form') }))
    const acted = await call('act', {
      tab,
      steps: [{ do: 'fill', on: { role: 'textbox', name: 'Secret' }, text: SECRET }],
    })
    const structure = await call('read', { tab, what: 'structure' })
    for (const each of [
      acted,
      structure,
      await call('read', { tab }),
      await call('find', { tab, query: 'Secret' }),
    ])
      expect(each).not.toContain(SECRET)
    expect(structure).toContain('value="[password]"')
  })

  it('reports what the page tried to do by itself', async () => {
    const { call } = world()
    const tab = tabOf(await call('open', { url: site('/popup') }))
    expect(
      await call('act', {
        tab,
        steps: [{ do: 'click', on: { role: 'button', name: 'Open help' } }],
      }),
    ).toContain('- the page tried to open a window at http://site.test/help; not opened')
  })

  it('finds by name, reads a scope, lists and closes tabs, and refuses a tab it does not know', async () => {
    const { call } = world()
    const opened = await call('open', { url: site('/form') })
    const tab = tabOf(opened)
    expect(await call('find', { tab, query: 'sav' })).toMatch(
      /^done Browser find tab=\S+ query="sav" matches=1\n/u,
    )
    expect(await call('read', { tab, scope: refOf(opened, 'Save') })).toContain('\nSave\n')
    expect(await call('tabs', {})).toMatch(/^done Browser tabs count=1\n/u)
    expect(await call('tabs', { close: tab })).toMatch(/^done Browser tabs count=0\n/u)
    expect(await call('find', { tab, query: 'Save' })).toMatch(
      /^rejected reason=notFound tab=\S+ is not a tab or element of this session now/u,
    )
  })

  it('refuses steps it cannot read, an open without url or go, and an address off the web', async () => {
    const { call } = world()
    const tab = tabOf(await call('open', { url: site('/form') }))
    expect(await call('act', { tab, steps: [{ do: 'click' }] })).toBe(
      'rejected reason=invalidInput step 1: click needs on: {ref} or {role,name}',
    )
    expect(await call('act', { tab, steps: [] })).toBe(
      'rejected reason=invalidInput steps is a list of one to twenty steps',
    )
    expect(await call('open', { go: 'back' })).toBe(
      'rejected reason=invalidInput give url, or go with tab',
    )
    expect(await call('open', { url: 'file:///etc/hosts' })).toMatch(
      /^rejected reason=invalidInput /u,
    )
  })

  it('takes a picture and hands it over as a product', async () => {
    const { author, environment, call, stored } = world()
    const tab = tabOf(await call('open', { url: site('/form') }))
    const result = (await runRaw(
      author,
      'shot',
      { tab },
      environment,
    )) as ToolResult<ToolMessageContentBlock>
    expect(JSON.stringify(result)).toMatch(/done Browser shot tab=\S+ image_pixels=320x200/u)
    expect(stored).toHaveLength(1)
  })

  it('derives help from the definition', async () => {
    const { call } = world()
    const help = await call('help', { name: 'act' })
    expect(help).toMatch(/^done Browser help act\n/u)
    expect(help).toContain('{do:"click",on}')
  })
})

describe('the declaration', () => {
  it('the model reads at most 2400 bytes of it in every request', () => {
    const definition = deriveDefinition(
      {
        asset: {
          name: 'Browser',
          adoption: { owner: 'test', name: 'Browser', revision: '1', digest: 'sha256:browser' },
        },
        requiredCapabilities: [],
      },
      world().author.facts,
    )
    expect(bytes(JSON.stringify(toolDeclarationOf(definition)))).toBeLessThanOrEqual(2400)
  })

  it('needs the browser facility and puts its commands behind three gates', () => {
    const { author } = world()
    const definition = deriveDefinition(
      {
        asset: {
          name: 'Browser',
          adoption: { owner: 'test', name: 'Browser', revision: '1', digest: 'sha256:browser' },
        },
        requiredCapabilities: [],
      },
      author.facts,
    )
    if (definition.kind !== 'commands') throw new Error('commands')
    expect(JSON.stringify(definition.declarations.environment?.value)).toContain('"browser"')
    expect(definition.gates).toEqual([
      { id: 'view', title: '看页面', default: 'auto' },
      { id: 'network', title: '联网', default: 'ask' },
      { id: 'act', title: '在页面上动作', default: 'ask' },
    ])
    const gateOf = Object.fromEntries(
      definition.commands.map(command => [command.name, command.release]),
    )
    expect(gateOf).toEqual({
      open: { gate: 'network' },
      find: { gate: 'view' },
      read: { gate: 'view' },
      act: { gate: 'act' },
      shot: { gate: 'view' },
      tabs: { gate: 'view' },
      help: { gate: 'view' },
    })
    expect(value(browserToolModule.createAuthor(construction())).facts).toEqual(author.facts)
  })
})

describe('the release detail', () => {
  const describeOf = (command: string) => {
    const registration = readToolRegistration(world().author)
    if (registration?.kind !== 'commands') throw new Error('commands')
    const describe = registration.operations.find(([name]) => name === command)?.[1].describeRelease
    if (describe === null || describe === undefined)
      throw new Error(`${command} has no release detail`)
    return async (args: object, signal = new AbortController().signal) => {
      const operation = registration.operations.find(([name]) => name === command)?.[1]
      const text = JSON.stringify(args)
      const parsed = operation?.author.parameters.parse({
        original: text,
        effective: text,
        complete: true,
      })
      if (parsed === undefined || 'failure' in parsed) throw new Error('arguments')
      return describe({ principal: 'p', tenant: 't' as never, arguments: parsed.ok, signal })
    }
  }

  it('writes the site of an address to open', async () => {
    expect(await describeOf('open')({ url: 'https://example.test/a/b?c' })).toEqual({
      rows: [{ label: '网站', value: 'https://example.test' }],
    })
  })

  it('writes where the tab is now and every step of an act; says it does not know where without a source', async () => {
    const steps = [
      { do: 'fill', on: { role: 'textbox', name: 'Name' }, text: 'Ada' },
      { do: 'click', on: { ref: '1.1~1~5' } },
    ]
    const unknown = await describeOf('act')({ tab: '1.1', steps })
    expect(unknown).toEqual({
      rows: [
        { label: '网站', value: '不知道' },
        { label: '步骤', value: ['在 textbox "Name" 里填 "Ada"', '点 the element 1.1~1~5'] },
      ],
    })
    const signal = new AbortController().signal
    attachBrowserReleaseSource(signal, async ({ tab }) =>
      tab === '1.1' ? 'https://shop.test' : undefined,
    )
    expect((await describeOf('act')({ tab: '1.1', steps }, signal)).rows[0]).toEqual({
      label: '网站',
      value: 'https://shop.test',
    })
  })
})

describe('the size of a result', () => {
  const brief = (items: number): PageBrief => ({
    tab: '1.1',
    url: 'https://example.test/settings',
    title: 'Account settings',
    outline: Array.from({ length: items }, (_, i): OutlineItem => ({
      ref: `1.1~1~${String(i)}`,
      role: 'checkbox',
      name: `Notify me about topic ${String(i)}`,
      states: [],
    })),
    more: 40,
    events: [],
  })
  const fixed = (page: PageBrief): BrowserFacility<unknown> => ({
    ...createScriptedBrowserFacility().facility,
    open: async ({ requestId }): Promise<FacilityResult<PageBrief>> => ({
      kind: 'done',
      requestId,
      value: page,
    }),
  })

  it('keeps an open within 1.5 KB when the outline is within the budget of the instance', async () => {
    let items = 0
    while (JSON.stringify(brief(items + 1).outline).length <= 1000) items += 1
    expect(
      bytes(
        await world(fixed(brief(items))).call('open', { url: 'https://example.test/settings' }),
      ),
    ).toBeLessThanOrEqual(1500)
  })

  it('would pass 1.5 KB if the whole page were sent instead', async () => {
    expect(
      bytes(await world(fixed(brief(80))).call('open', { url: 'https://example.test/settings' })),
    ).toBeGreaterThan(1500)
  })

  it('keeps a typical act within 600 bytes', async () => {
    const { call } = world()
    const tab = tabOf(await call('open', { url: site('/form') }))
    const text = await call('act', {
      tab,
      steps: [
        { do: 'fill', on: { role: 'textbox', name: 'Name' }, text: 'Ada' },
        { do: 'click', on: { role: 'button', name: 'Save' } },
      ],
    })
    expect(bytes(text)).toBeLessThanOrEqual(600)
  })
})
