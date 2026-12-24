import { describe, expect, it } from 'vitest'
import { originRef } from '@omne-harness/execution-environment-contract'
import { type BrowserFacility, browserFacility, type TabHold } from '@omne-harness/browser-contract'
import {
  createScriptedBrowserFacility,
  SCRIPTED_SITE_ORIGIN,
} from '@omne-harness/browser-contract/testing'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import type { ToolDecision } from '@omne-harness/tool-contract'
import type { CardWaits } from '@omne-harness/tool-definitions/authoring'
import { segmentContextOf, type ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import {
  attachBrowserHandoff,
  attachBrowserKeeping,
  createBrowserAuthor,
  type Browser,
  type BrowserAuthorEnvironment,
} from '../src/index.ts'
import { writeJsonText } from '@omne-harness/json-text'
import { runRaw, value } from './run-author.ts'

const asDevice = (facility: Browser): BrowserAuthorEnvironment['device'] =>
  (() => facility) as unknown as BrowserAuthorEnvironment['device']

let request = 0
function bound(facility: BrowserFacility<unknown>): Browser {
  const common = () => ({
    requestId: `r${String(++request)}`,
    access: { principal: 'p', tenant: 't' as never },
    origin: originRef('test'),
    binding: { kind: 'host_machine' as const },
  })
  return {
    open: input => facility.open({ ...common(), ...input }),
    find: input => facility.find({ ...common(), ...input }),
    read: input => facility.read({ ...common(), ...input }),
    act: input => facility.act({ ...common(), ...input }),
    shot: input => facility.shot({ ...common(), ...input }),
    tabs: input => facility.tabs({ ...common(), ...input }),
    give: input => facility.give({ ...common(), ...input }),
    takeBack: input => facility.takeBack({ ...common(), ...input }),
    signInFacts: input => facility.signInFacts({ ...common(), ...input }),
  }
}

const construction = {
  kind: 'object',
  entries: Object.entries({
    resultMaxBytes: 32_768,
    captureMaxLongSide: 2048,
    imageMaxWidth: 1024,
    imageMaxHeight: 1024,
    imageMaxDecodedBytes: 1024 * 1024 * 4,
    imageConcurrency: 1,
  }).map(([key, each]) => ({ key, value: { kind: 'number', lexeme: String(each) } })),
} as never

function scope(): ToolExecutionScope {
  const made = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in made) throw new Error(JSON.stringify(made.failure))
  return made.ok
}

async function world(waits: CardWaits = 'yes') {
  const scripted = createScriptedBrowserFacility()
  const environment: BrowserAuthorEnvironment = {
    device: asDevice(bound(scripted.facility)),
    media: {} as never,
  }
  const author = value(createBrowserAuthor(construction))
  const registration = readToolRegistration(author)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const operation = registration.operations.find(([name]) => name === 'handoff')?.[1]
  if (operation === undefined) throw new Error('no handoff')
  const executor = operation.segments
  if (executor === null) throw new Error('handoff runs in segments')
  const parse = (args: object) => {
    const text = JSON.stringify(args)
    const parsed = operation.author.parameters.parse({
      original: text,
      effective: text,
      complete: true,
    })
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    return parsed.ok
  }
  const asked: string[] = []
  const port = {
    token: 'call-7',
    cardWaits: async (token: string) => {
      asked.push(token)
      return waits
    },
  }
  const attached = () => attachBrowserHandoff(scope(), port)
  const opened = await environment.device(browserFacility).open({
    tab: null,
    destination: { url: `${SCRIPTED_SITE_ORIGIN}/form` },
  })
  if (opened.kind !== 'done') throw new Error('open')
  const tab = opened.value.tab
  const holdOf = async () => {
    const listed = await environment.device(browserFacility).tabs({ close: null })
    return listed.kind === 'done' ? listed.value.find(each => each.tab === tab)?.hold : undefined
  }
  const call = (command: string, args: object) =>
    runRaw(author, command, args, environment, undefined, false, () => attached())
  return { scripted, environment, executor, parse, attached, tab, holdOf, asked, call }
}

const answer = (optionId: string): ToolDecision<unknown> => ({
  kind: 'answer',
  value: { answers: [{ cardId: 'h1', kind: 'selection', optionId }] },
})
const textOf = (raw: unknown) =>
  typeof raw === 'string' ? raw : String(Reflect.get(Object(raw), 'text'))
const completed = (result: unknown) => {
  const ok: unknown = Reflect.get(Object(result), 'ok')
  return Reflect.get(Object(ok), 'kind') === 'completed'
    ? String(Reflect.get(Object(ok), 'value'))
    : ''
}
const nonEmpty = expect.stringMatching(/\S/)

describe('handoff gives a tab to the person and takes it back with their answer', () => {
  it('gives the tab and waits on a card that names the page and the site', async () => {
    const w = await world()
    const first = await w.executor.initial(
      w.parse({ tab: w.tab, reason: 'Solve the check for humans' }),
      w.environment,
      segmentContextOf(w.attached().context),
    )
    if ('failure' in first || first.ok.kind !== 'suspended') throw new Error(JSON.stringify(first))
    expect(await w.holdOf()).toEqual({
      holder: 'person',
      locked: false,
      operating: false,
      why: 'card',
      token: 'call-7',
    })
    expect(first.ok.wait).toMatchObject({ kind: 'ask', key: 'handoff' })
    expect(first.ok.closedResult).toMatch(
      /^The hand-off was closed before the person answered: nobody came in the time/,
    )
    const listed = await w.environment.device(browserFacility).tabs({ close: null })
    const title = listed.kind === 'done' ? listed.value.find(each => each.tab === w.tab)?.title : ''
    expect(title).toMatch(/\S/)
    expect(JSON.parse(writeJsonText(first.ok.wait.request))).toEqual({
      questions: [
        {
          cardId: 'h1',
          kind: 'question',
          title: 'Solve the check for humans',
          description: expect.stringMatching(/Solve the check for humans.*30 分钟没人动这一页/u),
          declineConsequence: nonEmpty,
          detail: {
            state: 'given',
            rows: [
              { label: '页面', value: title },
              { label: '网站', value: SCRIPTED_SITE_ORIGIN },
            ],
            typed: { kind: 'browser-tab', value: JSON.stringify({ tab: w.tab }) },
          },
          options: [
            { id: 'o1', label: '交回', description: nonEmpty },
            { id: 'o2', label: '做不了', description: nonEmpty },
          ],
        },
      ],
    })
    expect(textOf(await w.call('read', { tab: w.tab }))).toMatch(
      /^rejected reason=conflict tab=.* is with the person until they answer the hand-off card$/,
    )
  })

  it('takes the tab back and gives the answer with the page; says so when the tab is gone', async () => {
    for (const [option, said] of [
      ['o1', 'the person gave the page back'],
      ['o2', 'the person cannot do it'],
    ] as const) {
      const w = await world()
      const first = await w.executor.initial(
        w.parse({ tab: w.tab, reason: 'Sign in' }),
        w.environment,
        segmentContextOf(w.attached().context),
      )
      if ('failure' in first || first.ok.kind !== 'suspended') throw new Error('suspend')
      const resumed = await w.executor.resume(
        { checkpoint: first.ok.state, response: answer(option) },
        w.environment,
        segmentContextOf(w.attached().context),
      )
      expect(resumed).toMatchObject({ ok: { kind: 'completed' } })
      const text = 'ok' in resumed && resumed.ok.kind === 'completed' ? resumed.ok.value : ''
      expect(text).toContain(said)
      expect(text).toMatch(/^done Browser handoff/)
      expect(await w.holdOf()).toEqual({ holder: 'agent', locked: false })
    }
    const w = await world()
    const first = await w.executor.initial(
      w.parse({ tab: w.tab, reason: 'Sign in' }),
      w.environment,
      segmentContextOf(w.attached().context),
    )
    if ('failure' in first || first.ok.kind !== 'suspended') throw new Error('suspend')
    w.scripted.crash()
    const resumed = await w.executor.resume(
      { checkpoint: first.ok.state, response: answer('o1') },
      w.environment,
      segmentContextOf(w.attached().context),
    )
    expect('ok' in resumed && resumed.ok.kind === 'completed' ? resumed.ok.value : '').toMatch(
      /^failed .*the environment was destroyed/,
    )
  })

  it('says what the person wrote, that they declined, or that they did not answer', async () => {
    for (const [response, said] of [
      [
        { kind: 'answer', value: { answers: [{ cardId: 'h1', kind: 'text', text: 'Signed in' }] } },
        'the person wrote: "Signed in"',
      ],
      [{ kind: 'declined' }, 'the person declined to reply'],
      [{ kind: 'no-answer' }, 'the person did not answer'],
      [answer('o9'), 'the person did not answer'],
    ] as const satisfies readonly (readonly [ToolDecision<unknown>, string])[]) {
      const w = await world()
      const first = await w.executor.initial(
        w.parse({ tab: w.tab, reason: 'Sign in' }),
        w.environment,
        segmentContextOf(w.attached().context),
      )
      if ('failure' in first || first.ok.kind !== 'suspended') throw new Error('suspend')
      const resumed = await w.executor.resume(
        { checkpoint: first.ok.state, response },
        w.environment,
        segmentContextOf(w.attached().context),
      )
      expect(completed(resumed).split('\n')[0]).toBe(`done Browser handoff tab=${w.tab}: ${said}`)
      expect(await w.holdOf()).toEqual({ holder: 'agent', locked: false })
    }
  })

  it('cannot hand off where nobody can be asked', async () => {
    const w = await world()
    const first = await w.executor.initial(
      w.parse({ tab: w.tab, reason: 'Sign in' }),
      w.environment,
      segmentContextOf(scope().context),
    )
    expect(first).toMatchObject({ ok: { kind: 'completed' } })
    expect('ok' in first && first.ok.kind === 'completed' ? first.ok.value : '').toMatch(
      /^rejected reason=unavailable Browser handoff/,
    )
    expect(await w.holdOf()).toEqual({ holder: 'agent', locked: false })
  })

  it('says a tab the person took is theirs, without asking about a card', async () => {
    const w = await world('no')
    const took: BrowserFacility<unknown> = {
      ...w.scripted.facility,
      give: async ({ requestId }: { requestId: string }) => ({
        kind: 'rejected',
        requestId,
        reason: 'conflict',
      }),
      tabs: async ({ requestId }: { requestId: string }) => ({
        kind: 'done',
        requestId,
        value: [
          {
            tab: w.tab,
            url: `${SCRIPTED_SITE_ORIGIN}/form`,
            title: 'Profile',
            hold: { holder: 'person', locked: false, operating: true, why: 'person', token: null },
          },
        ],
      }),
    }
    const first = await w.executor.initial(
      w.parse({ tab: w.tab, reason: 'Sign in' }),
      { device: asDevice(bound(took)), media: {} as never },
      segmentContextOf(w.attached().context),
    )
    expect('ok' in first && first.ok.kind === 'completed' ? first.ok.value : '').toMatch(
      /^rejected reason=conflict Browser handoff tab=.* they took it over; do something else, or handoff to wait until they give it back$/,
    )
    expect(w.asked).toEqual([])
  })
})

describe('the handoff command', () => {
  it('is there only where a person can answer, and the release does not gate it', () => {
    const shape = value(createBrowserAuthor(construction)).facts.implements
    if (shape.kind !== 'commands') throw new Error('Browser must be a command tool')
    expect(
      shape.commands
        .filter(command => (command.conditions ?? []).length > 0)
        .map(command => [command.name, command.conditions, command.release]),
    ).toEqual([['handoff', ['person-answers'], { gate: null }]])
  })
})

describe('a command on a tab the person holds', () => {
  async function given(waits: CardWaits) {
    const w = await world(waits)
    await w.environment
      .device(browserFacility)
      .give({ tab: w.tab, token: 'call-3', returnAfterMs: null })
    return w
  }

  it('takes back a tab whose card no longer waits, runs, and says the tab was taken back', async () => {
    const w = await given('no')
    const text = textOf(await w.call('read', { tab: w.tab }))
    expect(text.split('\n')[0]).toMatch(/^done Browser read .*\(taken back from the person first/)
    expect(w.asked).toEqual(['call-3'])
    expect(await w.holdOf()).toEqual({ holder: 'agent', locked: false })
  })

  it('leaves the tab with the person while the card waits, or when it cannot be asked', async () => {
    for (const waits of ['yes', 'unknown'] as const) {
      const w = await given(waits)
      expect(
        textOf(await w.call('act', { tab: w.tab, steps: [{ do: 'press', key: 'Tab' }] })),
      ).toMatch(/until they answer the hand-off card$/)
      expect(await w.holdOf()).toMatchObject({ holder: 'person', why: 'card' })
    }
  })

  it('does not ask about a card for a tab the person took, and says it is theirs', async () => {
    const w = await world('no')
    const took: BrowserFacility<unknown> = {
      ...w.scripted.facility,
      read: async ({ requestId }: { requestId: string }) => ({
        kind: 'rejected',
        requestId,
        reason: 'conflict',
      }),
      tabs: async ({ requestId }: { requestId: string }) => ({
        kind: 'done',
        requestId,
        value: [
          {
            tab: w.tab,
            url: `${SCRIPTED_SITE_ORIGIN}/form`,
            title: 'Profile',
            hold: { holder: 'person', locked: false, operating: true, why: 'person', token: null },
          },
        ],
      }),
    }
    const author = value(createBrowserAuthor(construction))
    const text = textOf(
      await runRaw(
        author,
        'read',
        { tab: w.tab },
        { device: asDevice(bound(took)), media: {} as never },
        undefined,
        false,
        () => w.attached(),
      ),
    )
    expect(text).toMatch(
      /they took it over; do something else, or handoff to wait until they give it back$/,
    )
    expect(w.asked).toEqual([])
  })
})

type Case = readonly [
  (request: { requestId: string }) => Awaited<ReturnType<BrowserFacility<unknown>['give']>>,
  RegExp,
]

describe('handoff and the take-back at their edges', () => {
  const sign = (
    w: Awaited<ReturnType<typeof world>>,
    browser = w.environment.device(browserFacility),
  ) =>
    w.executor.initial(
      w.parse({ tab: w.tab, reason: 'Sign in' }),
      {
        device: (() => browser) as unknown as BrowserAuthorEnvironment['device'],
        media: {} as never,
      },
      segmentContextOf(w.attached().context),
    )

  it('names the page by its address when it has no title', async () => {
    const w = await world()
    const untitled: BrowserFacility<unknown> = {
      ...w.scripted.facility,
      give: async input => {
        const given = await w.scripted.facility.give(input)
        return given.kind === 'done' ? { ...given, value: { ...given.value, title: '' } } : given
      },
    }
    const first = await sign(w, bound(untitled))
    if ('failure' in first || first.ok.kind !== 'suspended') throw new Error('suspend')
    const request = JSON.parse(writeJsonText(first.ok.wait.request)) as {
      questions: readonly { detail: { rows: readonly unknown[] } }[]
    }
    expect(request.questions[0]?.detail.rows[0]).toEqual({
      label: '页面',
      value: `${SCRIPTED_SITE_ORIGIN}/form`,
    })
    const again = await world()
    const nowhere: BrowserFacility<unknown> = {
      ...again.scripted.facility,
      give: async input => {
        const given = await again.scripted.facility.give(input)
        return given.kind === 'done'
          ? { ...given, value: { ...given.value, title: '', url: 'nowhere' } }
          : given
      },
    }
    const second = await sign(again, bound(nowhere))
    if ('failure' in second || second.ok.kind !== 'suspended') throw new Error('suspend')
    expect(
      (
        JSON.parse(writeJsonText(second.ok.wait.request)) as {
          questions: readonly { detail: { rows: readonly unknown[] } }[]
        }
      ).questions[0]?.detail.rows,
    ).toEqual([
      { label: '页面', value: 'nowhere' },
      { label: '网站', value: 'nowhere' },
    ])
  })

  it('says when the tab was not given, or that whether it was is not known', async () => {
    for (const [give, said] of [
      [
        ({ requestId }: { requestId: string }) => ({ kind: 'unknown', requestId }),
        /^unknown Browser handoff tab=\S+: whether the tab was given is not known/,
      ],
      [
        ({ requestId }: { requestId: string }) => ({ kind: 'unresolved', requestId }),
        /^unknown Browser handoff tab=\S+: whether the tab was given is not known/,
      ],
      [
        ({ requestId }: { requestId: string }) => ({
          kind: 'rejected',
          requestId,
          reason: 'closed',
        }),
        /^rejected reason=closed Browser handoff tab=\S+$/,
      ],
    ] satisfies readonly Case[]) {
      const w = await world()
      const first = await sign(
        w,
        bound({ ...w.scripted.facility, give: async input => give(input) }),
      )
      expect(completed(first)).toMatch(said)
      expect(w.asked).toEqual([])
    }
  })

  it('refuses a checkpoint it cannot read', async () => {
    const w = await world()
    for (const bytes of [
      ...['null', '"x"', '[]', '{}', '{"tab":"t1"}', '{"token":"k"}', '{"tab":1,"token":"k"}'].map(
        text => new TextEncoder().encode(text),
      ),
      new Uint8Array([0xff]),
      new Uint8Array([
        ...new TextEncoder().encode('{"tab":"'),
        0xff,
        ...new TextEncoder().encode('","token":"k"}'),
      ]),
    ]) {
      const resumed = await w.executor.resume(
        { checkpoint: bytes, response: answer('o1') },
        w.environment,
        segmentContextOf(w.attached().context),
      )
      expect(resumed).toEqual({ failure: { kind: 'invalid', reason: 'handoff-state-unreadable' } })
    }
  })

  it('says when the person has the tab again, or that whether it came back is not known', async () => {
    for (const [takeBack, said] of [
      [
        ({ requestId }: { requestId: string }) => ({
          kind: 'rejected',
          requestId,
          reason: 'conflict',
        }),
        /^failed Browser handoff tab=\S+: the person gave the page back; the person has the tab again, so it stays with them$/,
      ],
      [
        ({ requestId }: { requestId: string }) => ({ kind: 'unknown', requestId }),
        /^unknown Browser handoff tab=\S+: the person gave the page back; whether the tab came back is not known/,
      ],
    ] satisfies readonly Case[]) {
      const w = await world()
      const first = await sign(w)
      if ('failure' in first || first.ok.kind !== 'suspended') throw new Error('suspend')
      const resumed = await w.executor.resume(
        { checkpoint: first.ok.state, response: answer('o1') },
        {
          device: () => bound({ ...w.scripted.facility, takeBack: async input => takeBack(input) }),
          media: {} as never,
        },
        segmentContextOf(w.attached().context),
      )
      expect(completed(resumed)).toMatch(said)
    }
  })

  it('leaves a tab with the person when it cannot read who has it, or cannot take it back', async () => {
    const w = await world('no')
    await w.environment
      .device(browserFacility)
      .give({ tab: w.tab, token: 'call-3', returnAfterMs: null })
    const unread: BrowserFacility<unknown> = {
      ...w.scripted.facility,
      tabs: async ({ requestId }: { requestId: string }) => ({
        kind: 'rejected',
        requestId,
        reason: 'closed',
      }),
    }
    const missing: BrowserFacility<unknown> = {
      ...w.scripted.facility,
      tabs: async ({ requestId }: { requestId: string }) => ({
        kind: 'done',
        requestId,
        value: [],
      }),
    }
    const refused: BrowserFacility<unknown> = {
      ...w.scripted.facility,
      takeBack: async ({ requestId }: { requestId: string }) => ({
        kind: 'rejected',
        requestId,
        reason: 'conflict',
      }),
    }
    for (const facility of [unread, missing, refused]) {
      const text = textOf(
        await runRaw(
          value(createBrowserAuthor(construction)),
          'read',
          { tab: w.tab },
          { device: asDevice(bound(facility)), media: {} as never },
          undefined,
          false,
          () => w.attached(),
        ),
      )
      expect(text).toMatch(/until they answer the hand-off card$/)
      expect(await w.holdOf()).toMatchObject({ holder: 'person', why: 'card' })
    }
    expect(w.asked).toEqual(['call-3'])
  })

  it('leaves a tab held for a card with the person where nobody can be asked about the card', async () => {
    const w = await world('no')
    await w.environment
      .device(browserFacility)
      .give({ tab: w.tab, token: 'call-3', returnAfterMs: null })
    const text = textOf(
      await runRaw(
        value(createBrowserAuthor(construction)),
        'read',
        { tab: w.tab },
        w.environment,
        undefined,
        false,
        () => scope(),
      ),
    )
    expect(text).toMatch(/until they answer the hand-off card$/)
    expect(w.asked).toEqual([])
  })

  it('says a tab the person locked is locked, whoever has it, and takes no lock off for a dead card', async () => {
    const w = await world('no')
    const locked = (hold: TabHold): BrowserFacility<unknown> => ({
      ...w.scripted.facility,
      read: async ({ requestId }) => ({ kind: 'rejected', requestId, reason: 'conflict' }),
      takeBack: async ({ requestId }) => ({ kind: 'rejected', requestId, reason: 'conflict' }),
      tabs: async ({ requestId }) => ({
        kind: 'done',
        requestId,
        value: [{ tab: w.tab, url: 'https://s.test/', title: 'S', hold }],
      }),
    })
    const agents = { holder: 'agent', locked: true } as const
    const card = {
      holder: 'person',
      locked: true,
      operating: false,
      why: 'card',
      token: 'call-3',
    } as const
    for (const hold of [agents, card]) {
      const run = (command: string, args: object) =>
        runRaw(
          value(createBrowserAuthor(construction)),
          command,
          args,
          { device: asDevice(bound(locked(hold))), media: {} as never },
          undefined,
          false,
          () => w.attached(),
        )
      expect(textOf(await run('read', { tab: w.tab }))).toMatch(
        /^rejected reason=conflict tab=\S+ is locked by the person/u,
      )
      expect(textOf(await run('tabs', {}))).toMatch(
        hold.holder === 'agent' ? /title="S" locked\n/u : / with=person locked\n/u,
      )
    }
  })

  it('gives the time the tenant set with the tab, and thirty minutes where none can be read', async () => {
    for (const [keeping, ms] of [
      [async () => 60_000, 60_000],
      [async () => null, null],
      [() => Promise.reject(new Error('unreadable')), 1_800_000],
      [undefined, 1_800_000],
    ] as const) {
      const w = await world()
      const given: unknown[] = []
      const facility: BrowserFacility<unknown> = {
        ...w.scripted.facility,
        give: input => {
          given.push(input.returnAfterMs)
          return w.scripted.facility.give(input)
        },
      }
      const attached = w.attached()
      const kept =
        keeping === undefined
          ? attached
          : attachBrowserKeeping(attached, { returnAfterMs: keeping } as never)
      await w.executor.initial(
        w.parse({ tab: w.tab, reason: 'Sign in' }),
        { device: asDevice(bound(facility)), media: {} as never },
        segmentContextOf(kept.context),
      )
      expect(given).toEqual([ms])
    }
  })

  it('reads who has the tab it was asked about, not another tab of the session', async () => {
    const w = await world('no')
    const other = await w.environment.device(browserFacility).open({
      tab: null,
      destination: { url: `${SCRIPTED_SITE_ORIGIN}/form` },
    })
    if (other.kind !== 'done') throw new Error('open')
    await w.environment
      .device(browserFacility)
      .give({ tab: other.value.tab, token: 'call-3', returnAfterMs: null })
    const text = textOf(await w.call('read', { tab: other.value.tab }))
    expect(text.split('\n')[0]).toMatch(/\(taken back from the person first/)
  })

  it('refuses a picture of a tab the person holds, and lists who holds each tab', async () => {
    const w = await world('yes')
    await w.environment
      .device(browserFacility)
      .give({ tab: w.tab, token: 'call-3', returnAfterMs: null })
    expect(JSON.stringify(await w.call('shot', { tab: w.tab }))).toContain(
      'until they answer the hand-off card',
    )
    const listed = textOf(await w.call('tabs', {}))
    expect(listed).toMatch(new RegExp(`tab=${w.tab} .* with=person\\n`))
    const shown = textOf(
      await runRaw(
        value(createBrowserAuthor(construction)),
        'tabs',
        {},
        {
          device: asDevice(
            bound({
              ...w.scripted.facility,
              tabs: async ({ requestId }: { requestId: string }) => ({
                kind: 'done',
                requestId,
                value: [
                  {
                    tab: w.tab,
                    url: `${SCRIPTED_SITE_ORIGIN}/form`,
                    title: 'Profile',
                    hold: {
                      holder: 'person',
                      locked: false,
                      operating: true,
                      why: 'person',
                      token: null,
                    },
                  },
                ],
              }),
            }),
          ),
          media: {} as never,
        },
        undefined,
        false,
        () => w.attached(),
      ),
    )
    expect(shown).toContain(
      `- tab=${w.tab} url=${SCRIPTED_SITE_ORIGIN}/form title="Profile" with=person`,
    )
  })
})
