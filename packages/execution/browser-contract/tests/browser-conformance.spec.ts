import { expect, it } from 'vitest'
import { originRef, type FacilityResult } from '@omne-harness/execution-environment-contract'
import { type BrowserFacility } from '../src/index.ts'
import {
  browserFacilityConformance,
  browserTestPage,
  runConformanceCase,
  createScriptedBrowserFacility,
  SCRIPTED_SITE_ORIGIN,
  type BrowserConformanceSubject,
} from '../src/testing/index.ts'

const NAMES = [
  'browser.open-new-tab',
  'browser.open-in-tab',
  'browser.find',
  'browser.read',
  'browser.act-steps',
  'browser.act-stops-at-a-refusal',
  'browser.act-lands-on-its-site',
  'browser.act-ambiguous',
  'browser.act-disabled',
  'browser.act-obscured',
  'browser.act-unsuitable',
  'browser.act-wait',
  'browser.act-by-position',
  'browser.stale-ref',
  'browser.password-masked',
  'browser.secret-typed-only-into-its-site',
  'browser.sign-in-facts',
  'browser.page-events',
  'browser.shot',
  'browser.tabs',
  'browser.give-and-take-back',
  'browser.unknown-tab',
  'browser.invalid-input',
  'browser.closed-after-the-process-ends',
] as const
type Name = (typeof NAMES)[number]
const SECRET = { reference: 'secret-ref:test:c2NyaXB0ZWQ', text: 'hunter2-scripted' }
const REMEMBERED = { reference: 'secret-ref:test:a2VwdA', text: 'kept-scripted' }

let request = 0
function subject(
  change: (facility: BrowserFacility<unknown>) => BrowserFacility<unknown> = facility => facility,
): BrowserConformanceSubject {
  const scripted = createScriptedBrowserFacility({
    [SECRET.reference]: { text: SECRET.text, destination: SCRIPTED_SITE_ORIGIN },
    [REMEMBERED.reference]: {
      text: REMEMBERED.text,
      destination: SCRIPTED_SITE_ORIGIN,
      remembered: true,
    },
  })
  return {
    facility: change(scripted.facility),
    request: () => ({
      requestId: `request-${String(++request)}`,
      access: { principal: 'someone', tenant: 'tenant' as never },
      origin: originRef('conformance'),
      binding: { kind: 'host_machine' },
    }),
    site: path => `${SCRIPTED_SITE_ORIGIN}${path}`,
    secret: SECRET,
    remembered: REMEMBERED,
    control: { crash: scripted.crash },
  }
}
const one = (name: Name, made: () => BrowserConformanceSubject) => {
  const test = browserFacilityConformance({ subject: made }).find(each => each.name === name)
  if (!test) throw new Error(`missing conformance case ${name}`)
  return runConformanceCase(test)
}

it('names its cases', () => {
  expect(browserFacilityConformance({ subject }).map(test => test.name)).toEqual([...NAMES])
})

it.each(NAMES)('%s accepts the scripted facility', async name => {
  expect(await one(name, subject)).toEqual({ name, status: 'pass' })
})

it('says a case does not apply where the browser process cannot be ended', async () => {
  const name = 'browser.closed-after-the-process-ends'
  const { control: _, ...without } = subject()
  expect(await one(name, () => without)).toMatchObject({ status: 'not-applicable' })
})

it('rejects a facility that answers unsupported to everything', async () => {
  const unsupported = <T>({ requestId }: { requestId: string }): Promise<FacilityResult<T>> =>
    Promise.resolve({ kind: 'rejected', requestId, reason: 'unsupported' })
  const empty = (): BrowserFacility<unknown> => ({
    open: unsupported,
    find: unsupported,
    read: unsupported,
    act: unsupported,
    shot: unsupported,
    tabs: unsupported,
    give: unsupported,
    takeBack: unsupported,
    signInFacts: unsupported,
  })
  for (const name of NAMES) await expect(one(name, () => subject(empty))).rejects.toThrow()
})

it('rejects a facility that takes the first of two elements with the same name', async () => {
  const guessing = (facility: BrowserFacility<unknown>): BrowserFacility<unknown> => ({
    ...facility,
    act: async input => {
      const answer = await facility.act(input)
      if (answer.kind !== 'done') return answer
      const outcomes = answer.value.outcomes.map(outcome =>
        outcome.kind === 'refused' && outcome.reason === 'ambiguous'
          ? { kind: 'done' as const }
          : outcome,
      )
      return { ...answer, value: { ...answer.value, outcomes } }
    },
  })
  await expect(one('browser.act-ambiguous', () => subject(guessing))).rejects.toThrow()
})

it('rejects a facility that finds a stale element again by its name', async () => {
  const lenient = (facility: BrowserFacility<unknown>): BrowserFacility<unknown> => ({
    ...facility,
    act: async input => {
      const steps = input.steps.map(step =>
        'on' in step && step.on.by === 'ref'
          ? { ...step, on: { by: 'name' as const, role: 'textbox', name: 'Name' } }
          : step,
      )
      return facility.act({ ...input, steps })
    },
  })
  await expect(one('browser.stale-ref', () => subject(lenient))).rejects.toThrow()
})

it('rejects a facility that shows the value of a password field', async () => {
  const showing = (facility: BrowserFacility<unknown>): BrowserFacility<unknown> => ({
    ...facility,
    read: async input => {
      const answer = await facility.read(input)
      return answer.kind === 'done'
        ? {
            ...answer,
            value: { ...answer.value, content: `${answer.value.content}\nhunter2-conformance` },
          }
        : answer
    },
  })
  await expect(one('browser.password-masked', () => subject(showing))).rejects.toThrow()
})

it('rejects a facility that lets a refused step be followed by the next one', async () => {
  const going = (facility: BrowserFacility<unknown>): BrowserFacility<unknown> => ({
    ...facility,
    act: async input => {
      const answer = await facility.act({ ...input, steps: input.steps.slice(1) })
      if (answer.kind !== 'done') return answer
      return {
        ...answer,
        value: {
          ...answer.value,
          outcomes: [
            { kind: 'refused', reason: 'not-found', candidates: [] },
            ...answer.value.outcomes,
          ],
        },
      }
    },
  })
  await expect(one('browser.act-stops-at-a-refusal', () => subject(going))).rejects.toThrow()
})

it('rejects a facility that does steps on a page of another site than the action was released for', async () => {
  const careless = (facility: BrowserFacility<unknown>): BrowserFacility<unknown> => ({
    ...facility,
    act: async ({ expect: _site, ...input }) => facility.act(input),
  })
  await expect(one('browser.act-lands-on-its-site', () => subject(careless))).rejects.toThrow()
})

it('rejects a facility that lets a step by position stand on a shot that is spent', async () => {
  const shooting = (facility: BrowserFacility<unknown>): BrowserFacility<unknown> => ({
    ...facility,
    act: async input => {
      if (input.steps.some(step => 'on' in step && step.on.by === 'point'))
        await facility.shot({ ...input, scope: null, longSide: 800 })
      return facility.act(input)
    },
  })
  await expect(one('browser.act-by-position', () => subject(shooting))).rejects.toThrow()
})

it('rejects a facility that lets the agent read a tab the person holds', async () => {
  const leaky = (facility: BrowserFacility<unknown>): BrowserFacility<unknown> => ({
    ...facility,
    read: async input => {
      await facility.takeBack({ ...input, token: 'card-1', answered: true })
      const answer = await facility.read(input)
      await facility.give({ ...input, token: 'card-1', returnAfterMs: null })
      return answer
    },
  })
  await expect(one('browser.give-and-take-back', () => subject(leaky))).rejects.toThrow()
})

it('renders every page of the test site, and a page that says it is not there', () => {
  for (const path of [
    '/form',
    '/saved',
    '/help',
    '/twins',
    '/covered',
    '/late',
    '/popup',
    '/board',
    '/check',
  ])
    expect(browserTestPage(path)).toMatch(/^<!doctype html>.*<title>[^<]+<\/title>/s)
  expect(browserTestPage('/form')).toContain('<input type="password">')
  expect(browserTestPage('/nowhere')).toContain('<title>Not found</title>')
})
