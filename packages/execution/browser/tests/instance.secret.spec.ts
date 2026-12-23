import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { PASSWORD_MASK, type FillValue } from '@omne-harness/browser-contract'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type DriverPage,
  type SecretResolver,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  secretsFrom,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

const REF = 'secret-ref:human-intervention:Zm9ybQ'
const VALUE = 'hunter2-typed-secret'
const LOGIN = 'http://login.other.test'
const secret = (reference = REF): FillValue => ({ kind: 'secret', reference })
const text = (value: string): FillValue => ({ kind: 'text', text: value })

/** The object with some of its members replaced; the rest answer as the object itself. */
function over<T extends object>(target: T, own: Partial<T>): T {
  return new Proxy(target, {
    get(of, key) {
      if (key in own) return own[key as keyof T]
      const value = Reflect.get(of, key) as unknown
      return typeof value === 'function' ? value.bind(of) : value
    },
  })
}
/** The backend with every page's reading of the origin of an input's frame replaced. */
function framesReadAs(
  backend: BrowserBackend,
  origin: DriverPage['frameOriginOf'],
): BrowserBackend {
  return {
    async start(input) {
      const driver = await backend.start(input)
      if (!('open' in driver)) return driver
      return over(driver, {
        open: async (identity, gate) =>
          over(await driver.open(identity, gate), { frameOriginOf: origin }),
      })
    },
  }
}

function world(
  secrets: SecretResolver = secretsFrom({ [REF]: { text: VALUE, destination: FAKE_SITE_ORIGIN } }),
  wrap: (backend: BrowserBackend) => BrowserBackend = backend => backend,
) {
  const fake = createFakeBrowserBackend()
  const asked: Parameters<SecretResolver>[0][] = []
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: wrap(fake.backend),
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-16T00:00:00.000Z',
    incarnation: 'secret',
    secrets: async input => {
      asked.push(input)
      return secrets(input)
    },
  })
  const open = async (path: string, tab: string | null = null) => {
    const answer = await instance.open('a', {
      tab,
      destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
    })
    if (answer.kind !== 'done') throw new Error(`open answered ${JSON.stringify(answer)}`)
    return answer.value
  }
  const fill = (tab: string, name: string, value: FillValue) =>
    instance.act('a', {
      tab,
      steps: [{ do: 'fill', on: { by: 'name', role: 'textbox', name }, value }],
    })
  const structure = async (tab: string) =>
    JSON.stringify(await instance.read('a', { tab, what: 'structure', scope: null, cursor: null }))
  return { fake, instance, asked, open, fill, structure }
}
const outcomeOf = (answer: Awaited<ReturnType<ReturnType<typeof world>['fill']>>) =>
  answer.kind === 'done' ? answer.value.outcomes[0] : answer
const refusal = (reason: string) => ({ kind: 'refused', reason, candidates: [] })

describe('a secret in a fill', () => {
  it('is taken for the origin the input is in and typed there, and nothing shows it', async () => {
    const w = world()
    const page = await w.open('/form')
    const report = await w.fill(page.tab, 'Name', secret())
    expect(outcomeOf(report)).toEqual({ kind: 'done' })
    expect(w.asked).toEqual([{ scope: 'a', reference: REF, destination: FAKE_SITE_ORIGIN }])
    expect(w.fake.typed()).toEqual([{ scope: 'session:a', text: VALUE, secret: true }])
    const structure = await w.structure(page.tab)
    const found = await w.instance.find('a', { tab: page.tab, query: 'Name', role: null })
    for (const each of [JSON.stringify(report), structure, JSON.stringify(found)])
      expect(each).not.toContain(VALUE)
    expect(structure).toContain(PASSWORD_MASK)
  })

  it('types nothing where the card names another site', async () => {
    const w = world(secretsFrom({ [REF]: { text: VALUE, destination: 'http://elsewhere.test' } }))
    const page = await w.open('/form')
    expect(outcomeOf(await w.fill(page.tab, 'Name', secret()))).toEqual(
      refusal('wrong-destination'),
    )
    expect(w.fake.typed()).toEqual([])
  })

  it('types nothing into a frame of another site inside the page the card names', async () => {
    const w = world()
    const page = await w.open('/sso')
    expect(outcomeOf(await w.fill(page.tab, 'Password', secret()))).toEqual(
      refusal('wrong-destination'),
    )
    expect(w.asked.map(each => each.destination)).toEqual([LOGIN])
    expect(w.fake.typed()).toEqual([])
  })

  it('types nothing when the reference gives no value now, or its keeper cannot be asked', async () => {
    for (const secrets of [
      secretsFrom({
        ['secret-ref:human-intervention:b3RoZXI']: { text: VALUE, destination: FAKE_SITE_ORIGIN },
      }),
      async () => {
        throw new Error('the keeper is gone')
      },
    ] satisfies SecretResolver[]) {
      const w = world(secrets)
      const page = await w.open('/form')
      expect(outcomeOf(await w.fill(page.tab, 'Name', secret()))).toEqual(refusal('no-secret'))
      expect(w.fake.typed()).toEqual([])
    }
  })

  it('types nothing when the frame of the input was replaced while the value was taken', async () => {
    const holder: { fake?: ReturnType<typeof createFakeBrowserBackend> } = {}
    const w = world(async input => {
      holder.fake?.reframe('Name', 'http://swapped.test')
      return secretsFrom({ [REF]: { text: VALUE, destination: FAKE_SITE_ORIGIN } })(input)
    })
    holder.fake = w.fake
    const page = await w.open('/form')
    expect(outcomeOf(await w.fill(page.tab, 'Name', secret()))).toEqual(
      refusal('wrong-destination'),
    )
    expect(w.fake.typed()).toEqual([])
  })

  it('shows the input as a password until the document changes, even one that numbers its nodes as the old did', async () => {
    const w = world()
    const page = await w.open('/form')
    await w.fill(page.tab, 'Name', secret())
    await w.fill(page.tab, 'Name', text('plain'))
    expect(await w.structure(page.tab)).not.toContain('plain')
    w.fake.renew()
    await w.fill(page.tab, 'Name', text('plain'))
    expect(await w.structure(page.tab)).toContain('value=\\"plain\\"')
  })

  it('types nothing into an input whose frame has no origin to name, and takes no value', async () => {
    const w = world(undefined, backend => framesReadAs(backend, async () => undefined))
    const page = await w.open('/form')
    expect(outcomeOf(await w.fill(page.tab, 'Name', secret()))).toEqual(
      refusal('wrong-destination'),
    )
    expect(w.asked).toEqual([])
    expect(w.fake.typed()).toEqual([])
  })

  it('leaves an element it could not be typed into as it shows', async () => {
    const w = world()
    const page = await w.open('/form')
    const plan = { by: 'name', role: 'combobox', name: 'Plan' } as const
    const chosen = await w.instance.act('a', {
      tab: page.tab,
      steps: [{ do: 'select', on: plan, option: 'Pro' }],
    })
    expect(outcomeOf(chosen)).toEqual({ kind: 'done' })
    const typed = await w.instance.act('a', {
      tab: page.tab,
      steps: [{ do: 'fill', on: plan, value: secret() }],
    })
    expect(outcomeOf(typed)).toEqual(refusal('unsuitable'))
    expect(w.fake.typed()).toEqual([])
    expect(await w.structure(page.tab)).toContain('combobox \\"Plan\\" value=\\"Pro\\"')
  })

  it('finds no input under a name another kind of element has', async () => {
    const w = world()
    const page = await w.open('/form')
    expect(outcomeOf(await w.fill(page.tab, 'Save', secret()))).toEqual(refusal('not-found'))
    expect(w.asked).toEqual([])
  })

  it('reads the text of the page as it shows, with no value typed into it', async () => {
    const w = world()
    const page = await w.open('/form')
    await w.fill(page.tab, 'Name', secret())
    const read = await w.instance.read('a', {
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: null,
    })
    if (read.kind !== 'done') throw new Error(`read answered ${JSON.stringify(read)}`)
    expect(read.value.content).toContain('Edit your profile.')
    expect(read.value.content).not.toContain('textbox')
    expect(read.value.content).not.toContain(VALUE)
  })

  it('types text as before, without asking for a secret', async () => {
    const w = world()
    const page = await w.open('/form')
    expect(outcomeOf(await w.fill(page.tab, 'Name', text('Ada')))).toEqual({ kind: 'done' })
    expect(w.asked).toEqual([])
    expect(w.fake.typed()).toEqual([{ scope: 'session:a', text: 'Ada', secret: false }])
  })
})

type Step =
  | { readonly do: 'fill'; readonly name: 'Name' | 'Secret'; readonly secret: boolean }
  | { readonly do: 'read' }
  | { readonly do: 'find' }
  | { readonly do: 'reload' }

const steps = fc.array(
  fc.oneof(
    fc.record({
      do: fc.constant('fill' as const),
      name: fc.constantFrom('Name' as const, 'Secret' as const),
      secret: fc.boolean(),
    }),
    fc.constant({ do: 'read' as const }),
    fc.constant({ do: 'find' as const }),
    fc.constant({ do: 'reload' as const }),
  ),
  { minLength: 1, maxLength: 30, size: 'max' },
)

/** Every answer of a run where secrets are typed; `leak` puts the value in as text, the way the rule forbids. */
async function answers(run: readonly Step[], leak: boolean): Promise<string[]> {
  const w = world()
  const page = await w.open('/form')
  const seen: string[] = [JSON.stringify(page)]
  for (const each of run) {
    if (each.do === 'fill')
      seen.push(
        JSON.stringify(
          await w.fill(
            page.tab,
            each.name,
            each.secret ? (leak ? text(VALUE) : secret()) : text('Ada'),
          ),
        ),
      )
    else if (each.do === 'read') seen.push(await w.structure(page.tab))
    else if (each.do === 'find')
      seen.push(
        JSON.stringify(await w.instance.find('a', { tab: page.tab, query: 'Name', role: null })),
      )
    else
      seen.push(
        JSON.stringify(
          await w.instance.open('a', { tab: page.tab, destination: { go: 'reload' } }),
        ),
      )
  }
  return seen
}

describe('the value of a secret', () => {
  it('reaches no answer, whatever runs around it', async () => {
    await fc.assert(
      fc.asyncProperty(steps, async run => {
        for (const each of await answers(run, false)) expect(each).not.toContain(VALUE)
      }),
      { numRuns: 100, seed: 30 },
    )
  })

  it('negative control: put in as text, it shows', async () => {
    const run: readonly Step[] = [{ do: 'fill', name: 'Name', secret: true }, { do: 'read' }]
    expect((await answers(run, true)).some(each => each.includes(VALUE))).toBe(true)
  })
})
