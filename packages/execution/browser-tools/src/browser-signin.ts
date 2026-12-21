import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import type { ActReport, BrowserStep, FillValue, SignInFacts } from '@omne-harness/browser-contract'
import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  describedAdoption,
  type CheckpointedToolExecutor,
} from '@omne-harness/tool-contract/provider'
import {
  formCard,
  type FormCard,
  type FormFieldInput,
} from '@omne-harness/tool-definitions/authoring'
import { answersOf } from '@omne-harness/tool-definitions/authoring'
import { browserKeepingOf, type BrowserKeepingPort } from './browser-keeping.ts'
import { browserFacility } from '@omne-harness/browser-contract'
import type { Browser, BrowserAuthorEnvironment } from './environment.ts'
import { tree, type Arguments } from '@omne-harness/tool-definitions/authoring'
import { everyStepDone } from './steps.ts'
import { releaseTargetOf } from '@omne-harness/tool-definitions/authoring'

type Form = Extract<SignInFacts, { kind: 'form' }>
type SignInState = Readonly<Pick<Form, 'tab' | 'origin' | 'fields' | 'submit'> & { card: string }>
export type SignInText = Readonly<{
  act(report: ActReport, steps: number, command: string): string
  refused(answer: Exclude<FacilityResult<unknown>, { kind: 'done' }>, subject: string): string
}>

const STATE_MAX_BYTES = 8192
const closedResult =
  'The sign-in card was closed before the person answered. Nothing was typed into the page.'
const FIELDS: Readonly<Record<Form['fields'][number]['name'], FormFieldInput>> = {
  username: {
    name: 'username',
    label: '用户名',
    description: '你在这个网站的账号。',
    kind: 'text',
    values: [],
    required: true,
    secret: false,
  },
  password: {
    name: 'password',
    label: '密码',
    description: '只填进这个网站，agent 看不到。',
    kind: 'text',
    values: [],
    required: true,
    secret: true,
  },
}

// A sign-in form has at least one field, so at most one of the two is missing from a page.
function missingText(fields: Form['fields']): string {
  const missing = (['username', 'password'] as const).find(
    name => !fields.some(field => field.name === name),
  )
  return missing === undefined
    ? ''
    : `; this page has no ${missing} field: call signin again on the next page`
}

function stepsFor(
  form: Pick<Form, 'fields' | 'submit'>,
  values: ReadonlyMap<string, FillValue>,
): BrowserStep[] {
  const fills = form.fields.flatMap(field => {
    const value = values.get(field.name)
    return value === undefined
      ? []
      : [{ do: 'fill', on: { by: 'ref', ref: field.ref }, value } as const]
  })
  const submit: BrowserStep =
    form.submit === null
      ? { do: 'press', key: 'Enter' }
      : { do: 'click', on: { by: 'ref', ref: form.submit } }
  return [...fills, submit]
}

function cardFor(form: Form): Outcome<FormCard, string> {
  const failed = form.rememberedFailed ? '上次用记住的账号没有登进去，请重新填。' : ''
  return formCard({
    command: 'form',
    title: `登录 ${new URL(form.origin).host}`,
    description: `agent 要登录 ${form.origin}。${failed}勾上记住，下次这个网站不再问你。`,
    fields: form.fields.map(field => FIELDS[field.name]),
    destination: form.origin,
    options: [],
    remember: true,
  })
}

// The runtime hands back only the bytes this executor wrote under its schema, so they are read as written.
const encoder = new TextEncoder()
function readState(bytes: Uint8Array): SignInState | undefined {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as SignInState
  } catch {
    return undefined
  }
}

type FormAnswer = Extract<NonNullable<ReturnType<typeof answersOf>>[number], { kind: 'form' }>
function valuesOf(answer: FormAnswer): ReadonlyMap<string, FillValue> {
  const values = new Map<string, FillValue>()
  for (const { name, value } of answer.fields) {
    const fill: FillValue | undefined =
      value.kind === 'text'
        ? { kind: 'text', text: value.text }
        : value.kind === 'secret'
          ? { kind: 'secret', reference: value.reference }
          : undefined
    if (fill !== undefined) values.set(name, fill)
  }
  return values
}

/** The remembered references for every field of the page, while what was remembered has not failed here. */
async function usableRemembered(
  keeping: BrowserKeepingPort,
  form: Form,
): Promise<ReadonlyMap<string, FillValue> | undefined> {
  if (form.rememberedFailed) return undefined
  const remembered = await keeping.remembered(form.origin)
  if (remembered === 'unavailable') return undefined
  const known = new Map(remembered.map(each => [each.name, each.reference]))
  const values = new Map<string, FillValue>()
  for (const field of form.fields) {
    const reference = known.get(field.name)
    if (reference === undefined) return undefined
    values.set(field.name, { kind: 'secret', reference })
  }
  return values
}

async function typed(
  browser: Browser,
  text: SignInText,
  state: Pick<SignInState, 'tab' | 'origin' | 'fields' | 'submit'>,
  values: ReadonlyMap<string, FillValue>,
  said: string,
): Promise<string> {
  const steps = stepsFor(state, values)
  const acted = await browser.act({ tab: state.tab, steps, expect: state.origin })
  if (acted.kind !== 'done') return text.refused(acted, `Browser signin tab=${state.tab}`)
  const report = text.act(acted.value, steps.length, 'signin')
  return everyStepDone(acted.value, steps.length)
    ? `${report}\n${said}${missingText(state.fields)}`
    : report
}

/** `signin`: types what the tenant remembered for the site, or asks the person on a form card and types that. */
export function signinExecutor(
  text: SignInText,
): CheckpointedToolExecutor<Arguments, string, BrowserAuthorEnvironment> {
  const done = (value: string) => succeed({ kind: 'completed' as const, value })
  const codec = describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'browser-signin-state-json',
    revision: '1',
    changes: 'The tab, site, fields, submit button and card of one sign-in as UTF-8 JSON text.',
  })
  const ask = async (keeping: BrowserKeepingPort, form: Form, subject: string) => {
    const person = await keeping.personAnswers()
    if (person === 'unavailable')
      return done(
        `rejected reason=unavailable ${subject}: whether a person can be asked in this session cannot be read now; nothing was typed`,
      )
    if (person === 'cannot-ask')
      return done(
        `rejected reason=unavailable ${subject}: no person can be asked for an answer in this session now, and nothing remembered for ${form.origin} can be used`,
      )
    const card = cardFor(form)
    if ('failure' in card) return done(`rejected reason=invalidInput ${subject}: ${card.failure}`)
    const { tab, origin, fields, submit } = form
    const state: SignInState = { tab, origin, fields, submit, card: card.ok.cardId }
    return succeed({
      kind: 'suspended' as const,
      state: encoder.encode(JSON.stringify(state)),
      closedResult,
      wait: {
        kind: 'ask' as const,
        key: 'signin',
        contract: hitlDecisionWait,
        request: tree({ questions: [card.ok] }),
      },
    })
  }
  return {
    checkpoint: {
      schema: {
        id: '@omne-harness/tool-definitions/browser/signin-state',
        revision: '1',
        digest: codec.digest,
      },
      codec,
      maxBytes: STATE_MAX_BYTES,
    },
    async initial(args, environment, context) {
      const browser = environment.device(browserFacility)
      const tab = args.text('tab')
      const subject = `Browser signin tab=${tab}`
      const keeping = browserKeepingOf(context)
      if (keeping === undefined)
        return done(`rejected reason=unavailable ${subject}: nothing keeps sign-ins here`)
      const facts = await browser.signInFacts({ tab })
      if (facts.kind !== 'done') return done(text.refused(facts, subject))
      const form = facts.value
      if (form.kind === 'none')
        return done(
          `done ${subject}: this page has no sign-in form (url=${form.url}); for QR-code, SMS/OTP, passkey or OAuth login call Browser handoff so the person can sign in directly`,
        )
      if ((releaseTargetOf(context) ?? form.origin) !== form.origin)
        return done(
          `failed ${subject}: the page went to ${form.origin} after the action was allowed; nothing was typed`,
        )
      const remembered = await usableRemembered(keeping, form)
      return remembered === undefined
        ? ask(keeping, form, subject)
        : done(
            await typed(
              browser,
              text,
              form,
              remembered,
              `typed what was remembered for ${form.origin}`,
            ),
          )
    },
    async resume({ checkpoint, response }, environment, context) {
      const browser = environment.device(browserFacility)
      const state = readState(checkpoint)
      if (state === undefined) return fail({ kind: 'invalid', reason: 'signin-state-unreadable' })
      const [answer] = answersOf(response, 1) ?? []
      if (answer?.kind !== 'form' || answer.cardId !== state.card)
        return done(
          `failed Browser signin tab=${state.tab}: the person did not give the sign-in; nothing was typed`,
        )
      const values = valuesOf(answer)
      const said = await typed(browser, text, state, values, 'typed what the person gave')
      if (!answer.remember) return done(said)
      const kept = await browserKeepingOf(context)?.remember(
        state.origin,
        [...values].map(([name, value]) => ({ name, value })),
      )
      return done(
        `${said}\n${kept === 'remembered' ? `remembered for ${state.origin}: the next signin there types it` : `not remembered for ${state.origin}: the next signin there asks again`}`,
      )
    },
  }
}

export const signinWaits = [hitlDecisionWait] as const
