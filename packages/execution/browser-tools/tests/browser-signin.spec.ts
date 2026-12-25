import { describe, expect, it } from 'vitest'
import { originRef } from '@omne-harness/execution-environment-contract'
import {
  type BrowserFacility,
  type FillValue,
  browserFacility,
} from '@omne-harness/browser-contract'
import {
  createScriptedBrowserFacility,
  SCRIPTED_SITE_ORIGIN,
} from '@omne-harness/browser-contract/testing'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import type { ToolDecision } from '@omne-harness/tool-contract'
import { segmentContextOf, type ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { attachReleaseTarget } from '@omne-harness/tool-definitions'
import {
  attachBrowserKeeping,
  type Browser,
  createBrowserAuthor,
  type BrowserAuthorEnvironment,
  type BrowserKeepingPort,
  type PersonStanding,
} from '../src/index.ts'
import { writeJsonText } from '@omne-harness/json-text'
import { browserSettings, returnAfterMsOf } from '../src/browser-keeping.ts'
import { segmentText, value } from './run-author.ts'

const USER = 'secret-ref:browser:dXNlcg'
const PASS = 'secret-ref:browser:cGFzcw'
const ONCE = 'secret-ref:human-intervention:b25jZQ'
const SECRETS = {
  [USER]: { text: 'ada', destination: SCRIPTED_SITE_ORIGIN, remembered: true },
  [PASS]: { text: 'kept-pass', destination: SCRIPTED_SITE_ORIGIN, remembered: true },
  [ONCE]: { text: 'given-pass', destination: SCRIPTED_SITE_ORIGIN },
} as const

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

type Keeping = Readonly<{
  names?: readonly string[] | 'unavailable'
  person?: PersonStanding
  kept?: 'remembered' | 'not-remembered'
}>

async function world(
  path = '/login',
  keeping: Keeping | null = {},
  change: (browser: Browser) => Partial<Browser> = () => ({}),
) {
  const scripted = createScriptedBrowserFacility(SECRETS)
  const base = bound(scripted.facility)
  const acts: unknown[] = []
  const browser: Browser = {
    ...base,
    act: input => (acts.push(input.steps), base.act(input)),
  }
  const environment: BrowserAuthorEnvironment = {
    device: (() => ({
      ...browser,
      ...change(browser),
    })) as unknown as BrowserAuthorEnvironment['device'],
    media: {} as never,
  }
  const author = value(createBrowserAuthor(construction))
  const registration = readToolRegistration(author)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const operation = registration.operations.find(([name]) => name === 'signin')?.[1]
  const executor = operation?.segments
  if (operation === undefined || executor == null) throw new Error('signin runs in segments')
  const asked: string[] = []
  const remembered: { origin: string; values: readonly { name: string; value: FillValue }[] }[] = []
  const byName: Readonly<Record<string, string>> = { username: USER, password: PASS }
  const port: BrowserKeepingPort = {
    async remembered(origin) {
      asked.push(origin)
      const names = keeping?.names ?? []
      return names === 'unavailable'
        ? names
        : names.map(name => ({ name, reference: byName[name] ?? '' }))
    },
    async remember(origin, values) {
      remembered.push({ origin, values })
      return keeping?.kept ?? 'remembered'
    },
    personAnswers: async () => keeping?.person ?? 'can-ask',
    identity: async () => 'session',
    returnAfterMs: async () => null,
  }
  const attached = (target?: string) => {
    const kept = keeping === null ? scope() : attachBrowserKeeping(scope(), port)
    return segmentContextOf(
      (target === undefined ? kept : attachReleaseTarget(kept, target)).context,
    )
  }
  const opened = await environment.device(browserFacility).open({
    tab: null,
    destination: { url: `${SCRIPTED_SITE_ORIGIN}${path}` },
  })
  if (opened.kind !== 'done') throw new Error('open')
  const tab = opened.value.tab
  const args = () => {
    const text = JSON.stringify({ tab })
    const parsed = operation.author.parameters.parse({
      original: text,
      effective: text,
      complete: true,
    })
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    return parsed.ok
  }
  const first = (target?: string) => executor.initial(args(), environment, attached(target))
  const urlNow = async () => {
    const listed = await environment.device(browserFacility).tabs({ close: null })
    return listed.kind === 'done' ? listed.value.find(each => each.tab === tab)?.url : undefined
  }
  return { environment, executor, attached, tab, first, asked, remembered, urlNow, acts }
}

const completed = (result: unknown) => segmentText('signin', result)
const formAnswer = (remember: boolean): ToolDecision<unknown> => ({
  kind: 'answer',
  value: {
    answers: [
      {
        cardId: 'f1',
        kind: 'form',
        fields: [
          { name: 'username', value: { kind: 'text', text: 'ada' } },
          { name: 'password', value: { kind: 'secret', reference: ONCE } },
        ],
        remember,
      },
    ],
  },
})

describe('signin with what the tenant remembered', () => {
  it('types the remembered account for the site and submits, with no card', async () => {
    const w = await world('/login', { names: ['username', 'password'] })
    const text = completed(await w.first())
    expect(text).toMatch(/^done Browser signin tab=\S+ steps=3\n/)
    expect(text.endsWith(`\ntyped what was remembered for ${SCRIPTED_SITE_ORIGIN}`)).toBe(true)
    expect(text).not.toContain('kept-pass')
    expect(w.acts).toEqual([
      [
        {
          do: 'fill',
          on: { by: 'ref', ref: expect.any(String) },
          value: { kind: 'secret', reference: USER },
        },
        {
          do: 'fill',
          on: { by: 'ref', ref: expect.any(String) },
          value: { kind: 'secret', reference: PASS },
        },
        { do: 'click', on: { by: 'ref', ref: expect.any(String) } },
      ],
    ])
    expect(w.asked).toEqual([SCRIPTED_SITE_ORIGIN])
    expect(await w.urlNow()).toBe(`${SCRIPTED_SITE_ORIGIN}/home`)
  })

  it('says only how far it got when a remembered value cannot be typed', async () => {
    const lost = 'secret-ref:browser:bG9zdA'
    const w = await world('/login', { names: ['username', 'password'] }, browser => ({
      act: input =>
        browser.act({
          ...input,
          steps: input.steps.map(step =>
            step.do === 'fill' ? { ...step, value: { kind: 'secret', reference: lost } } : step,
          ),
        }),
    }))
    const text = completed(await w.first())
    expect(text).toMatch(/^failed Browser signin tab=\S+ stopped at step 1 of 3\n/)
    expect(text).toContain('step 1 refused reason=no-secret')
    expect(text).not.toContain('typed what was remembered')
  })

  it('types it even when no person can be asked', async () => {
    for (const person of ['cannot-ask', 'unavailable'] as const) {
      const w = await world('/login', { names: ['username', 'password'], person })
      expect(completed(await w.first())).toMatch(/^done Browser signin/)
    }
  })

  it('fills only the fields this page has, and says what is still to come', async () => {
    const w = await world('/login-email', { names: ['username', 'password'] })
    const text = completed(await w.first())
    expect(text).toMatch(/^done Browser signin tab=\S+ steps=2\n/)
    expect(text).toContain('this page has no password field: call signin again on the next page')
    expect(await w.urlNow()).toBe(`${SCRIPTED_SITE_ORIGIN}/login-password`)
  })

  it('fills a second page with what it asks for, and says the first part was missing', async () => {
    const w = await world('/login-password', { names: ['username', 'password'] })
    expect(completed(await w.first())).toMatch(
      /\ntyped what was remembered for http:\/\/site\.test; this page has no username field: call signin again on the next page$/,
    )
  })

  it('presses Enter where no button is named to submit', async () => {
    const w = await world('/form', { names: ['password'] })
    expect(completed(await w.first())).toMatch(/^done Browser signin tab=\S+ steps=2\n/)
    expect(w.acts).toEqual([
      [
        {
          do: 'fill',
          on: { by: 'ref', ref: expect.any(String) },
          value: { kind: 'secret', reference: PASS },
        },
        { do: 'press', key: 'Enter' },
      ],
    ])
  })

  it('says what the browser answered when the facts or the typing do not come back done', async () => {
    const held = await world('/login', { names: ['username', 'password'] })
    await held.environment
      .device(browserFacility)
      .give({ tab: held.tab, token: 'card-1', returnAfterMs: null })
    expect(completed(await held.first())).toContain('the person has this tab for a hand-off')
    const unknown = await world('/login', { names: ['username', 'password'] }, () => ({
      act: async () => ({ kind: 'unknown', requestId: 'r' }),
    }))
    expect(completed(await unknown.first())).toBe(
      'Browser signin: whether the sign-in was typed is not known. Look with Browser read before you send it again.',
    )
  })

  it('says a page with no sign-in form has none, and asks for nothing', async () => {
    const w = await world('/saved', { names: ['username', 'password'] })
    expect(completed(await w.first())).toMatch(
      /^done Browser signin tab=\S+: this page has no sign-in form/,
    )
    expect(w.asked).toEqual([])
  })

  it('types nothing when the page went to another site after the action was allowed', async () => {
    const w = await world('/login', { names: ['username', 'password'] })
    expect(completed(await w.first('http://elsewhere.test'))).toBe(
      'Browser signin changed nothing: the page went to another site after the sign-in was allowed. Now: it is at http://site.test. Read it again with Browser read, then decide.',
    )
    expect(await w.urlNow()).toBe(`${SCRIPTED_SITE_ORIGIN}/login`)
  })

  it('is unavailable where nothing keeps sign-ins', async () => {
    const w = await world('/login', null)
    expect(completed(await w.first())).toBe(
      'Browser signin did not run: signing in is not set up for this session. Sending it again will not help. Instead: use Browser handoff, so that the person signs in.',
    )
  })
})

describe('signin asks the person on a form card', () => {
  const suspended = async (w: Awaited<ReturnType<typeof world>>) => {
    const first = await w.first()
    if ('failure' in first || first.ok.kind !== 'suspended') throw new Error(JSON.stringify(first))
    return first.ok
  }

  it('when something is not remembered: the fields of the page, the password secret, the site, and remember', async () => {
    for (const names of [['username'], [], 'unavailable'] as const) {
      const w = await world('/login', { names })
      const card = await suspended(w)
      expect(card.wait).toMatchObject({ kind: 'ask', key: 'signin' })
      expect(card.closedResult).toMatch(/Nothing was typed into the page\.$/)
      expect(JSON.parse(writeJsonText(card.wait.request))).toMatchObject({
        questions: [
          {
            cardId: 'f1',
            kind: 'form',
            title: '登录 site.test',
            description: 'agent 要登录 http://site.test。勾上记住，下次这个网站不再问你。',
            fields: [
              {
                name: 'username',
                description: '你在这个网站的账号。',
                required: true,
                secret: false,
              },
              {
                name: 'password',
                description: '只填进这个网站，agent 看不到。',
                required: true,
                secret: true,
              },
            ],
            destination: { kind: 'browser-origin', origin: SCRIPTED_SITE_ORIGIN },
            remember: true,
          },
        ],
      })
    }
  })

  it('when what was remembered was typed and the page stayed a sign-in form, and says so', async () => {
    const w = await world('/login', { names: ['username', 'password'] })
    const form = await w.environment.device(browserFacility).signInFacts({ tab: w.tab })
    const password =
      form.kind === 'done' && form.value.kind === 'form' ? form.value.fields[1]?.ref : ''
    await w.environment.device(browserFacility).act({
      tab: w.tab,
      steps: [
        {
          do: 'fill',
          on: { by: 'ref', ref: password ?? '' },
          value: { kind: 'secret', reference: PASS },
        },
      ],
    })
    const card = await suspended(w)
    expect(writeJsonText(card.wait.request)).toContain('上次用记住的账号没有登进去')
  })

  it('is unavailable when a card is needed and no person can be asked now', async () => {
    const w = await world('/login', { names: ['username'], person: 'cannot-ask' })
    expect(completed(await w.first())).toBe(
      'Browser signin did not run: no person can be asked in this session now, and nothing remembered for http://site.test can be used. Nothing in this call changes that: take another way, or tell the person.',
    )
  })

  it('is unavailable, and says it cannot tell, when whether a person can be asked cannot be read', async () => {
    const w = await world('/login', { names: ['username'], person: 'unavailable' })
    expect(completed(await w.first())).toBe(
      'Browser signin broke inside: whether a person can be asked in this session cannot be read now. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })

  it('types what the person gave and submits; a ticked remember hands the reference, never the value', async () => {
    const w = await world('/login', { names: [] })
    const card = await suspended(w)
    const text = completed(
      await w.executor.resume(
        { checkpoint: card.state, response: formAnswer(true) },
        w.environment,
        w.attached(),
      ),
    )
    expect(text).toMatch(/^done Browser signin tab=\S+ steps=3\n/)
    expect(text).toContain(
      `\ntyped what the person gave\nremembered for ${SCRIPTED_SITE_ORIGIN}: the next signin there types it`,
    )
    expect(text).not.toContain('given-pass')
    expect(w.remembered).toEqual([
      {
        origin: SCRIPTED_SITE_ORIGIN,
        values: [
          { name: 'username', value: { kind: 'text', text: 'ada' } },
          { name: 'password', value: { kind: 'secret', reference: ONCE } },
        ],
      },
    ])
    expect(JSON.stringify(w.remembered)).not.toContain('given-pass')
    expect(w.acts).toEqual([
      [
        {
          do: 'fill',
          on: { by: 'ref', ref: expect.any(String) },
          value: { kind: 'text', text: 'ada' },
        },
        {
          do: 'fill',
          on: { by: 'ref', ref: expect.any(String) },
          value: { kind: 'secret', reference: ONCE },
        },
        { do: 'click', on: { by: 'ref', ref: expect.any(String) } },
      ],
    ])
    expect(await w.urlNow()).toBe(`${SCRIPTED_SITE_ORIGIN}/home`)
  })

  it('keeps nothing when remember is not ticked, and types as usual when keeping fails', async () => {
    const plain = await world('/login', { names: [] })
    const card = await suspended(plain)
    const text = completed(
      await plain.executor.resume(
        { checkpoint: card.state, response: formAnswer(false) },
        plain.environment,
        plain.attached(),
      ),
    )
    expect(text).toMatch(/^done Browser signin/)
    expect(text).not.toContain('remembered')
    expect(plain.remembered).toEqual([])

    const failing = await world('/login', { names: [], kept: 'not-remembered' })
    const again = await suspended(failing)
    expect(
      completed(
        await failing.executor.resume(
          { checkpoint: again.state, response: formAnswer(true) },
          failing.environment,
          failing.attached(),
        ),
      ),
    ).toMatch(
      /^done Browser signin[^]*\nnot remembered for http:\/\/site\.test: the next signin there asks again$/,
    )

    const portless = await world('/login', { names: [] })
    const held = await suspended(portless)
    expect(
      completed(
        await portless.executor.resume(
          { checkpoint: held.state, response: formAnswer(true) },
          portless.environment,
          segmentContextOf(scope().context),
        ),
      ),
    ).toMatch(/\nnot remembered for http:\/\/site\.test: the next signin there asks again$/)
  })

  it('types nothing when the person did not give the sign-in', async () => {
    const w = await world('/login', { names: [] })
    const card = await suspended(w)
    expect(
      completed(
        await w.executor.resume(
          { checkpoint: card.state, response: { kind: 'declined' } as never },
          w.environment,
          w.attached(),
        ),
      ),
    ).toBe(
      'Browser signin did not run: the person did not give the sign-in, so nothing was typed. Do not ask for it again at once: take another way, or say what you need it for.',
    )
    expect(await w.urlNow()).toBe(`${SCRIPTED_SITE_ORIGIN}/login`)
  })

  it('types nothing for an answer to another card, and cannot go on from a checkpoint it cannot read', async () => {
    const w = await world('/login', { names: [] })
    const card = await suspended(w)
    const other: ToolDecision<unknown> = {
      kind: 'answer',
      value: { answers: [{ cardId: 'f9', kind: 'form', fields: [], remember: true }] },
    }
    expect(
      completed(
        await w.executor.resume(
          { checkpoint: card.state, response: other },
          w.environment,
          w.attached(),
        ),
      ),
    ).toBe(
      'Browser signin did not run: the person did not give the sign-in, so nothing was typed. Do not ask for it again at once: take another way, or say what you need it for.',
    )
    expect(
      completed(
        await w.executor.resume(
          { checkpoint: new TextEncoder().encode('{'), response: formAnswer(true) },
          w.environment,
          w.attached(),
        ),
      ),
    ).toContain('what was kept of this sign-in cannot be read')
    expect(w.acts).toEqual([])
  })

  it('says why when no card can be made for the site', async () => {
    const host = `${'a'.repeat(100)}.${'b'.repeat(100)}.${'c'.repeat(100)}.test`
    const w = await world('/login', { names: [] }, browser => ({
      signInFacts: async input => {
        const facts = await browser.signInFacts(input)
        return facts.kind === 'done' && facts.value.kind === 'form'
          ? { ...facts, value: { ...facts.value, origin: `https://${host}` } }
          : facts
      },
    }))
    expect(completed(await w.first())).toMatch(
      /^Browser signin broke inside: no sign-in card can be made for this site \(.+\)\. This is a fault of the tool/u,
    )
  })
})

describe('the settings of the browser', () => {
  it('are whether sessions share a login state, and after how many minutes an untouched tab comes back', () => {
    expect(JSON.parse(writeJsonText(browserSettings.schema.schema))).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        sharedLogin: { type: 'boolean' },
        returnAfterMinutes: { type: 'integer', minimum: 0, maximum: 1_440 },
      },
    })
    expect(JSON.parse(writeJsonText(browserSettings.defaults))).toEqual({
      sharedLogin: false,
      returnAfterMinutes: 30,
    })
    expect([returnAfterMsOf(0), returnAfterMsOf(30)]).toEqual([null, 1_800_000])
  })
})
