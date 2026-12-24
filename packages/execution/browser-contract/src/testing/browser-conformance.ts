import assert from 'node:assert/strict'
import type { FacilityRequest, FacilityResult } from '@omne-harness/execution-environment-contract'
import { NotApplicable, type ConformanceCase } from './case.ts'
import {
  PASSWORD_MASK,
  type BrowserFacility,
  type BrowserStep,
  type BrowserTabId,
  type OutlineItem,
  type StepOutcome,
} from '../index.ts'

async function bounded<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new assert.AssertionError({ message: 'conformance operation did not settle' })),
          ms,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** The longer side every shot of the suite asks for. */
const SIDE = 800

export type BrowserConformanceSubject = Readonly<{
  facility: BrowserFacility<unknown>
  request(): FacilityRequest<unknown>
  /** The address a backend shows a path of the test site at. */
  site(path: string): string
  /** A reference the subject types as this text into the test site's own origin, and into no other. */
  secret: Readonly<{ reference: string; text: string }>
  /** As `secret`, but a value the tenant had remembered for the test site. */
  remembered: Readonly<{ reference: string; text: string }>
  /** Absent where a test cannot end the browser process. */
  control?: { crash(): void | Promise<void> }
  dispose?(): Promise<void>
}>
export type BrowserConformanceOptions = Readonly<{
  subject(): BrowserConformanceSubject | Promise<BrowserConformanceSubject>
  waitMs?: number
}>

type S = BrowserConformanceSubject

function done<T>(answer: FacilityResult<T>): T {
  assert.equal(answer.kind, 'done')
  if (answer.kind !== 'done') throw new assert.AssertionError({ message: 'expected done' })
  return answer.value
}
function refusal(answer: FacilityResult<unknown>): string {
  assert.equal(answer.kind, 'rejected')
  return answer.kind === 'rejected' ? answer.reason : ''
}
const has = (items: readonly OutlineItem[], role: string, name: string) =>
  items.find(item => item.role === role && item.name === name)
function item(items: readonly OutlineItem[], role: string, name: string): OutlineItem {
  const found = has(items, role, name)
  assert.ok(found, `no ${role} "${name}"`)
  return found
}
const named = (role: string, name: string) => ({ by: 'name' as const, role, name })

const opened = async (s: S, path: string) =>
  done(await s.facility.open({ ...s.request(), tab: null, destination: { url: s.site(path) } }))
const act = async (s: S, tab: BrowserTabId, steps: readonly BrowserStep[]) =>
  done(await s.facility.act({ ...s.request(), tab, steps }))
const read = async (
  s: S,
  tab: BrowserTabId,
  what: 'text' | 'structure',
  scope: string | null = null,
) => done(await s.facility.read({ ...s.request(), tab, what, scope, cursor: null })).content
function refused(outcome: StepOutcome | undefined, reason: string): readonly OutlineItem[] {
  assert.equal(outcome?.kind, 'refused')
  if (outcome?.kind !== 'refused') return []
  assert.equal(outcome.reason, reason)
  return outcome.candidates
}

async function checkOpenNew(s: S): Promise<void> {
  const page = await opened(s, '/form')
  assert.ok(page.tab.length > 0)
  assert.equal(page.url, s.site('/form'))
  assert.equal(page.title, 'Profile')
  for (const [role, name] of [
    ['heading', 'Profile'],
    ['textbox', 'Name'],
    ['textbox', 'Secret'],
    ['combobox', 'Plan'],
    ['button', 'Save'],
    ['link', 'Help'],
  ] as const)
    item(page.outline, role, name)
  assert.ok(item(page.outline, 'button', 'Archive').states.includes('disabled'))
  assert.equal(new Set(page.outline.map(each => each.ref)).size, page.outline.length)
}
async function checkOpenInTab(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  const go = async (destination: { url: string } | { go: 'back' | 'forward' | 'reload' }) =>
    done(await s.facility.open({ ...s.request(), tab, destination }))
  const help = await go({ url: s.site('/help') })
  assert.deepEqual([help.tab, help.title], [tab, 'Help'])
  assert.equal((await go({ go: 'back' })).title, 'Profile')
  assert.equal((await go({ go: 'forward' })).title, 'Help')
  assert.equal((await go({ go: 'reload' })).title, 'Help')
}
async function checkFind(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  const find = async (query: string, role: string | null) =>
    done(await s.facility.find({ ...s.request(), tab, query, role })).items
  item(await find('sav', null), 'button', 'Save')
  const links = await find('Help', 'link')
  assert.deepEqual(
    links.map(each => each.role),
    ['link'],
  )
  assert.deepEqual(await find('nothing-here', null), [])
}
async function checkRead(s: S): Promise<void> {
  const page = await opened(s, '/form')
  assert.ok((await read(s, page.tab, 'text')).includes('Edit your profile.'))
  assert.ok((await read(s, page.tab, 'structure')).includes('Name'))
  const save = await read(s, page.tab, 'text', item(page.outline, 'button', 'Save').ref)
  assert.ok(save.includes('Save') && !save.includes('Edit your profile.'))
  const limited = done(
    await s.facility.read({
      ...s.request(),
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: null,
      limit: 5,
    }),
  )
  assert.equal(limited.content.length, 5)
  assert.equal(limited.cursor, '5')
  const structure = done(
    await s.facility.read({
      ...s.request(),
      tab: page.tab,
      what: 'structure',
      scope: null,
      cursor: null,
    }),
  )
  assert.ok(structure.nodes !== undefined)
  const lines = structure.content.split('\n').filter(line => line !== '')
  assert.equal(lines.length, structure.nodes.length)
  structure.nodes.forEach((node, index) => {
    assert.ok(lines[index]?.includes(node.role))
    assert.ok(lines[index]?.includes(`"${node.name}"`))
  })
  const refused = await s.facility.read({
    ...s.request(),
    tab: page.tab,
    what: 'text',
    scope: null,
    cursor: null,
    limit: 0,
  })
  assert.equal(refusal(refused), 'invalidInput')
}
async function checkActSteps(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  const report = await act(s, tab, [
    { do: 'fill', on: named('textbox', 'Name'), value: { kind: 'text', text: 'Ada' } },
    { do: 'select', on: named('combobox', 'Plan'), option: 'Pro' },
    { do: 'click', on: named('button', 'Save') },
  ])
  assert.deepEqual(
    report.outcomes.map(outcome => outcome.kind),
    ['done', 'done', 'done'],
  )
  assert.deepEqual([report.url, report.title], [s.site('/saved'), 'Saved'])
  item(report.appeared, 'heading', 'Saved')
  assert.ok(report.gone > 0)
}
async function checkActStops(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  const report = await act(s, tab, [
    { do: 'click', on: named('button', 'Missing') },
    { do: 'fill', on: named('textbox', 'Name'), value: { kind: 'text', text: 'never-typed' } },
  ])
  assert.equal(report.outcomes.length, 1)
  refused(report.outcomes[0], 'not-found')
  assert.ok(!(await read(s, tab, 'structure')).includes('never-typed'))
}
async function checkActLandsOnItsSite(s: S): Promise<void> {
  const { tab, url } = await opened(s, '/form')
  const elsewhere = done(
    await s.facility.act({
      ...s.request(),
      tab,
      steps: [
        { do: 'fill', on: named('textbox', 'Name'), value: { kind: 'text', text: 'never-typed' } },
        { do: 'click', on: named('button', 'Save') },
      ],
      expect: 'http://elsewhere.invalid',
    }),
  )
  assert.equal(elsewhere.outcomes.length, 1)
  refused(elsewhere.outcomes[0], 'moved')
  assert.equal(elsewhere.url, url)
  assert.ok(!(await read(s, tab, 'structure')).includes('never-typed'))
  const here = done(
    await s.facility.act({
      ...s.request(),
      tab,
      steps: [{ do: 'click', on: named('button', 'Save') }],
      expect: new URL(url).origin,
    }),
  )
  assert.deepEqual(
    here.outcomes.map(outcome => outcome.kind),
    ['done'],
  )
}
async function checkAmbiguous(s: S): Promise<void> {
  const { tab } = await opened(s, '/twins')
  const report = await act(s, tab, [{ do: 'click', on: named('button', 'Delete') }])
  assert.equal(refused(report.outcomes[0], 'ambiguous').length, 2)
}
async function checkDisabled(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  refused(
    (await act(s, tab, [{ do: 'click', on: named('button', 'Archive') }])).outcomes[0],
    'disabled',
  )
}
async function checkObscured(s: S): Promise<void> {
  const { tab } = await opened(s, '/covered')
  const report = await act(s, tab, [{ do: 'click', on: named('button', 'Buy') }])
  assert.ok(refused(report.outcomes[0], 'obscured').length > 0)
  const after = await act(s, tab, [
    { do: 'click', on: named('button', 'Accept') },
    { do: 'click', on: named('button', 'Buy') },
  ])
  assert.deepEqual(
    after.outcomes.map(outcome => outcome.kind),
    ['done', 'done'],
  )
}
async function checkUnsuitable(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  const report = await act(s, tab, [
    { do: 'fill', on: named('button', 'Save'), value: { kind: 'text', text: 'x' } },
  ])
  refused(report.outcomes[0], 'unsuitable')
}
async function checkWait(s: S): Promise<void> {
  const { tab } = await opened(s, '/late')
  assert.equal((await act(s, tab, [{ do: 'wait', text: 'Ready' }])).outcomes[0]?.kind, 'done')
  refused((await act(s, tab, [{ do: 'wait', text: 'Never shown' }])).outcomes[0], 'not-appeared')
}
async function checkStale(s: S): Promise<void> {
  const page = await opened(s, '/form')
  const name = item(page.outline, 'textbox', 'Name').ref
  done(await s.facility.open({ ...s.request(), tab: page.tab, destination: { go: 'reload' } }))
  refused(
    (
      await act(s, page.tab, [
        { do: 'fill', on: { by: 'ref', ref: name }, value: { kind: 'text', text: 'x' } },
      ])
    ).outcomes[0],
    'stale',
  )
  assert.equal(
    refusal(
      await s.facility.read({
        ...s.request(),
        tab: page.tab,
        what: 'text',
        scope: name,
        cursor: null,
      }),
    ),
    'notFound',
  )
  assert.equal(
    refusal(await s.facility.shot({ ...s.request(), tab: page.tab, scope: name, longSide: SIDE })),
    'notFound',
  )
}
async function checkPassword(s: S): Promise<void> {
  const secret = 'hunter2-conformance'
  const { tab } = await opened(s, '/form')
  const report = await act(s, tab, [
    { do: 'fill', on: named('textbox', 'Secret'), value: { kind: 'text', text: secret } },
  ])
  assert.equal(report.outcomes[0]?.kind, 'done')
  const structure = await read(s, tab, 'structure')
  const seen = [
    JSON.stringify(report),
    await read(s, tab, 'text'),
    structure,
    JSON.stringify(
      done(await s.facility.find({ ...s.request(), tab, query: 'Secret', role: null })),
    ),
  ]
  for (const each of seen) assert.ok(!each.includes(secret))
  assert.ok(structure.includes(PASSWORD_MASK))
}
async function checkSecretFill(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  const fill = (reference: string) =>
    act(s, tab, [
      { do: 'fill', on: named('textbox', 'Name'), value: { kind: 'secret', reference } },
    ])
  const report = await fill(s.secret.reference)
  assert.equal(report.outcomes[0]?.kind, 'done')
  const structure = await read(s, tab, 'structure')
  const seen = [
    JSON.stringify(report),
    await read(s, tab, 'text'),
    structure,
    JSON.stringify(done(await s.facility.find({ ...s.request(), tab, query: 'Name', role: null }))),
  ]
  for (const each of seen) assert.ok(!each.includes(s.secret.text))
  assert.ok(structure.includes(PASSWORD_MASK))
  assert.deepEqual((await fill(`${s.secret.reference}x`)).outcomes[0], {
    kind: 'refused',
    reason: 'no-secret',
    candidates: [],
  })
}

async function checkSignInFacts(s: S): Promise<void> {
  const facts = async (tab: BrowserTabId) =>
    done(await s.facility.signInFacts({ ...s.request(), tab }))
  const none = await opened(s, '/saved')
  assert.equal((await facts(none.tab)).kind, 'none')
  const joining = await facts((await opened(s, '/register')).tab)
  assert.deepEqual(
    joining.kind === 'form' ? [joining.fields.map(field => field.name), joining.submit] : joining,
    [['username', 'password'], null],
  )
  const paged = await facts((await opened(s, '/login-email')).tab)
  assert.deepEqual(paged.kind === 'form' ? paged.fields.map(field => field.name) : paged, [
    'username',
  ])
  const { tab } = await opened(s, '/login')
  const first = await facts(tab)
  if (first.kind !== 'form') assert.fail('a sign-in form of two fields was not found')
  assert.deepEqual(
    [first.origin, first.fields.map(field => field.name), first.rememberedFailed],
    [new URL(s.site('/login')).origin, ['username', 'password'], false],
  )
  const password = first.fields.find(field => field.name === 'password')?.ref ?? ''
  const typed = await act(s, tab, [
    {
      do: 'fill',
      on: { by: 'ref', ref: password },
      value: { kind: 'secret', reference: s.remembered.reference },
    },
  ])
  assert.equal(typed.outcomes[0]?.kind, 'done')
  const after = await facts(tab)
  assert.equal(after.kind === 'form' ? after.rememberedFailed : after.kind, true)
  assert.notEqual(first.submit, null)
  await act(s, tab, [{ do: 'click', on: { by: 'ref', ref: first.submit ?? '' } }])
  done(await s.facility.open({ ...s.request(), tab, destination: { url: s.site('/login') } }))
  const again = await facts(tab)
  assert.equal(again.kind === 'form' ? again.rememberedFailed : again.kind, false)
}

async function checkEvents(s: S): Promise<void> {
  const { tab } = await opened(s, '/popup')
  const report = await act(s, tab, [{ do: 'click', on: named('button', 'Open help') }])
  assert.equal(report.outcomes[0]?.kind, 'done')
  assert.ok(
    report.events.some(event => event.kind === 'window-refused' && event.url === s.site('/help')),
  )
}
function declared(bytes: Uint8Array): readonly [number, number] {
  const view = Buffer.from(bytes)
  assert.deepEqual([...view.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return [view.readUInt32BE(16), view.readUInt32BE(20)]
}
async function checkShot(s: S): Promise<void> {
  const page = await opened(s, '/form')
  for (const scope of [null, item(page.outline, 'button', 'Save').ref]) {
    const frame = done(
      await s.facility.shot({ ...s.request(), tab: page.tab, scope, longSide: SIDE }),
    )
    assert.equal(frame.image.mediaType, 'image/png')
    assert.deepEqual(declared(frame.image.bytes), [frame.image.width, frame.image.height])
    assert.ok(Math.max(frame.image.width, frame.image.height) <= SIDE)
    assert.ok(Number.isFinite(Date.parse(frame.takenAt)))
  }
}
async function checkActByPosition(s: S): Promise<void> {
  const { tab, outline } = await opened(s, '/board')
  const heading = item(outline, 'heading', 'Board').ref
  const shoot = async (scope: string | null) =>
    done(await s.facility.shot({ ...s.request(), tab, scope, longSide: SIDE })).image
  const first = async (x: number, y: number) =>
    (await act(s, tab, [{ do: 'click', on: { by: 'point', x, y } }])).outcomes[0]
  const refused = (reason: string) => ({ kind: 'refused', reason, candidates: [] })

  const { width, height } = await shoot(null)
  const [x, y] = [Math.floor(width / 2), Math.floor((height * 3) / 4)]
  assert.deepEqual(await first(width, y), refused('off-shot'))
  assert.deepEqual(await first(x, y), refused('no-shot'))
  await shoot(null)
  assert.deepEqual(await first(x, y), { kind: 'done' })
  assert.deepEqual(await first(x, y), refused('no-shot'))
  await shoot(null)
  await shoot(heading)
  assert.deepEqual(await first(x, y), refused('no-shot'))
  await shoot(null)
  done(await s.facility.give({ ...s.request(), tab, token: 'card-1', returnAfterMs: null }))
  done(await s.facility.takeBack({ ...s.request(), tab, token: 'card-1', answered: true }))
  assert.deepEqual(await first(x, y), refused('no-shot'))
}
async function checkTabs(s: S): Promise<void> {
  const first = await opened(s, '/form')
  const second = await opened(s, '/help')
  const listed = done(await s.facility.tabs({ ...s.request(), close: null }))
  for (const page of [first, second])
    assert.ok(
      listed.some(
        each =>
          each.tab === page.tab &&
          each.url === page.url &&
          each.title === page.title &&
          each.hold.holder === 'agent',
      ),
    )
  const left = done(await s.facility.tabs({ ...s.request(), close: first.tab }))
  assert.ok(
    !left.some(each => each.tab === first.tab) && left.some(each => each.tab === second.tab),
  )
  assert.equal(
    refusal(await s.facility.find({ ...s.request(), tab: first.tab, query: 'Save', role: null })),
    'notFound',
  )
}
async function checkGiveAndTakeBack(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  const holdOf = async () =>
    done(await s.facility.tabs({ ...s.request(), close: null })).find(each => each.tab === tab)
      ?.hold
  assert.equal(
    done(await s.facility.give({ ...s.request(), tab, token: 'card-1', returnAfterMs: null })).tab,
    tab,
  )
  assert.deepEqual(await holdOf(), {
    holder: 'person',
    locked: false,
    operating: false,
    why: 'card',
    token: 'card-1',
  })
  const refusals = [
    await s.facility.read({ ...s.request(), tab, what: 'text', scope: null, cursor: null }),
    await s.facility.find({ ...s.request(), tab, query: 'Save', role: null }),
    await s.facility.act({ ...s.request(), tab, steps: [{ do: 'press', key: 'Tab' }] }),
    await s.facility.shot({ ...s.request(), tab, scope: null, longSide: SIDE }),
    await s.facility.open({ ...s.request(), tab, destination: { go: 'reload' } }),
    await s.facility.tabs({ ...s.request(), close: tab }),
  ]
  assert.deepEqual(
    refusals.map(refusal),
    Array.from({ length: 6 }, () => 'conflict'),
  )
  assert.equal(
    refusal(await s.facility.give({ ...s.request(), tab, token: 'card-2', returnAfterMs: null })),
    'conflict',
  )
  assert.equal(
    refusal(await s.facility.takeBack({ ...s.request(), tab, token: 'card-0', answered: true })),
    'conflict',
  )
  const back = done(
    await s.facility.takeBack({ ...s.request(), tab, token: 'card-1', answered: true }),
  )
  assert.ok(back.events.some(event => event.kind === 'person-used'))
  assert.deepEqual(await holdOf(), { holder: 'agent', locked: false })
  assert.deepEqual(
    (await act(s, tab, [{ do: 'press', key: 'Tab' }])).outcomes.map(outcome => outcome.kind),
    ['done'],
  )
}
async function checkUnknownTab(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  const stranger = `${tab}0`
  const answers = [
    await s.facility.open({ ...s.request(), tab: stranger, destination: { go: 'reload' } }),
    await s.facility.find({ ...s.request(), tab: stranger, query: 'Save', role: null }),
    await s.facility.read({
      ...s.request(),
      tab: stranger,
      what: 'text',
      scope: null,
      cursor: null,
    }),
    await s.facility.act({ ...s.request(), tab: stranger, steps: [{ do: 'press', key: 'Tab' }] }),
    await s.facility.shot({ ...s.request(), tab: stranger, scope: null, longSide: SIDE }),
    await s.facility.tabs({ ...s.request(), close: stranger }),
  ]
  for (const answer of answers) assert.equal(refusal(answer), 'notFound')
}
async function checkInvalid(s: S): Promise<void> {
  const { tab } = await opened(s, '/form')
  for (const url of ['javascript:alert(1)', 'file:///etc/hosts', 'not a url'])
    assert.equal(
      refusal(await s.facility.open({ ...s.request(), tab: null, destination: { url } })),
      'invalidInput',
    )
  assert.equal(refusal(await s.facility.act({ ...s.request(), tab, steps: [] })), 'invalidInput')
  assert.equal(
    refusal(await s.facility.find({ ...s.request(), tab, query: ' ', role: null })),
    'invalidInput',
  )
  assert.equal(
    refusal(
      await s.facility.read({ ...s.request(), tab, what: 'text', scope: null, cursor: 'garbage' }),
    ),
    'invalidInput',
  )
}
async function checkClosed(s: S): Promise<void> {
  if (!s.control) throw new NotApplicable('the subject cannot end the browser process')
  const old = await opened(s, '/form')
  await s.control.crash()
  assert.equal(
    refusal(await s.facility.find({ ...s.request(), tab: old.tab, query: 'Save', role: null })),
    'closed',
  )
  assert.equal(
    refusal(
      await s.facility.act({ ...s.request(), tab: old.tab, steps: [{ do: 'press', key: 'Tab' }] }),
    ),
    'closed',
  )
  const fresh = await opened(s, '/form')
  assert.notEqual(fresh.tab, old.tab)
}

export function browserFacilityConformance(
  options: BrowserConformanceOptions,
): readonly ConformanceCase[] {
  const cases = [
    ['browser.open-new-tab', checkOpenNew],
    ['browser.open-in-tab', checkOpenInTab],
    ['browser.find', checkFind],
    ['browser.read', checkRead],
    ['browser.act-steps', checkActSteps],
    ['browser.act-stops-at-a-refusal', checkActStops],
    ['browser.act-lands-on-its-site', checkActLandsOnItsSite],
    ['browser.act-ambiguous', checkAmbiguous],
    ['browser.act-disabled', checkDisabled],
    ['browser.act-obscured', checkObscured],
    ['browser.act-unsuitable', checkUnsuitable],
    ['browser.act-wait', checkWait],
    ['browser.act-by-position', checkActByPosition],
    ['browser.stale-ref', checkStale],
    ['browser.password-masked', checkPassword],
    ['browser.secret-typed-only-into-its-site', checkSecretFill],
    ['browser.sign-in-facts', checkSignInFacts],
    ['browser.page-events', checkEvents],
    ['browser.shot', checkShot],
    ['browser.tabs', checkTabs],
    ['browser.give-and-take-back', checkGiveAndTakeBack],
    ['browser.unknown-tab', checkUnknownTab],
    ['browser.invalid-input', checkInvalid],
    ['browser.closed-after-the-process-ends', checkClosed],
  ] as const
  return cases.map(([name, check]) => ({
    name,
    async run() {
      const subject = await options.subject()
      try {
        await bounded(check(subject), options.waitMs ?? 1000)
      } finally {
        await subject.dispose?.()
      }
    },
  }))
}
