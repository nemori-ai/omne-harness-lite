import { describe, expect, it } from 'vitest'
import { decisionEvidence } from '@omne-harness/authorization'
import { HITL_COMMAND_MAX_BYTES, QuestionSchema } from '@omne-harness/human-intervention'
import { writeJsonText } from '@omne-harness/json-text'
import type { ReleaseDetailAnswer, ReleaseTarget } from '@omne-harness/tool-contract'
import { DEFAULT_RELEASE_DETAIL_POLICY } from '@omne-harness/tool-contract/provider'
import {
  answerEffect,
  askedDecision,
  gateOfAnswer,
  refusal,
} from '../../../src/rows/authorization/release-asking.ts'

const evidence = decisionEvidence('release-asking-test', '1', {})
const card = { owner: 'hitl', record: 'card-1', revision: '1', digest: 'd' }
const said = { owner: 'hitl', record: 'answer-1', revision: '1', digest: 'd' }

describe('a person answer that releases nothing', () => {
  it.each([
    [{ kind: 'remark', text: 'use port 8081', evidence: said }, 'guidance', 'human-guidance'],
    [{ kind: 'declined', evidence: said }, 'not-released', 'declined'],
    [
      { kind: 'chosen', option: 'deny-once', value: null, evidence: said },
      'not-released',
      'deny-once',
    ],
  ] as const)('refuses the action with its category', (answer, category, reason) => {
    expect(answerEffect({ card, answer })).toMatchObject({
      kind: 'decided',
      decision: { kind: 'deny', category, reason },
    })
  })

  it.each(['allow-forever', 'deny-always', 'allow-session'])(
    'cannot read %s on a card that names no gate as an answer',
    option => {
      const answer = { kind: 'chosen', option, value: null, evidence: said } as const
      expect(answerEffect({ card, answer })).toMatchObject({
        kind: 'decided',
        decision: { kind: 'undecidable' },
      })
    },
  )
})

describe('a person who answers for every session of the tenant', () => {
  const gate = { capabilityId: 'tool/Shell', enforcementKey: 'tool.invoke', basis: 'verdict-7' }
  const value = {
    kind: 'object',
    entries: Object.entries(gate).map(([key, text]) => ({
      key,
      value: { kind: 'string', value: text },
    })),
  } as const

  it('has the gate the card names prohibited for the session, and nowhere when it names none', () => {
    const answer = { kind: 'chosen', option: 'deny-session', value, evidence: said }
    expect(answerEffect({ card, answer } as never)).toEqual({
      kind: 'session-deny',
      gate,
      card,
      source: said,
    })
    const unnamed = answerEffect({ card, answer: { ...answer, value: null } } as never)
    expect(unnamed).toMatchObject({ kind: 'decided', decision: { kind: 'undecidable' } })
  })

  it('has the tenant setting made automatic at the gate the card names, and nowhere when it names none', () => {
    const answer = { kind: 'chosen', option: 'allow-always', value, evidence: said }
    expect(answerEffect({ card, answer } as never)).toEqual({
      kind: 'lasting',
      effect: 'allow',
      option: 'allow-always',
      gate,
      card,
      source: said,
    })
    const unnamed = answerEffect({ card, answer: { ...answer, value: null } } as never)
    expect(unnamed).toMatchObject({ kind: 'decided', decision: { kind: 'undecidable' } })
  })

  it('has the tenant setting made prohibited, and the release of the session for the gate withdrawn', () => {
    const answer = { kind: 'chosen', option: 'deny-always', value, evidence: said }
    expect(answerEffect({ card, answer } as never)).toEqual({
      kind: 'lasting',
      effect: 'deny',
      option: 'deny-always',
      gate,
      card,
      source: said,
    })
  })
})

describe('the refusal an answer leads to', () => {
  it('keeps the card, the answer and the reason as its evidence, so two answers differ', () => {
    const one = refusal({ card, source: said }, 'not-released', 'deny-once')
    const other = refusal(
      { card, source: { ...said, record: 'answer-2' } },
      'not-released',
      'deny-once',
    )
    const reasoned = refusal({ card, source: said }, 'not-released', 'declined')
    if (one.kind !== 'deny' || other.kind !== 'deny' || reasoned.kind !== 'deny')
      throw new Error('kind')
    expect(one).toMatchObject({ category: 'not-released', reason: 'deny-once' })
    expect(one.evidence.digest).not.toBe(other.evidence.digest)
    expect(one.evidence.digest).not.toBe(reasoned.evidence.digest)
    const recarded = refusal(
      { card: { ...card, record: 'card-2' }, source: said },
      'not-released',
      'deny-once',
    )
    if (recarded.kind !== 'deny') throw new Error('kind')
    expect(one.evidence.digest).not.toBe(recarded.evidence.digest)
  })
})

describe('a person who releases this one call', () => {
  it('grants a once authorization on the card answer, to be judged again', () => {
    const answer = { kind: 'chosen', option: 'allow-once', value: null, evidence: said } as const
    expect(answerEffect({ card, answer })).toEqual({
      kind: 'grant',
      scope: 'once',
      card,
      source: said,
    })
  })
})

describe('a person who releases the tool for this session', () => {
  const gate = { capabilityId: 'tool/Shell', enforcementKey: 'tool.invoke', basis: 'verdict-7' }
  const handedBack = {
    kind: 'object',
    entries: Object.entries(gate).map(([key, value]) => ({
      key,
      value: { kind: 'string', value },
    })),
  } as const

  it('grants an authorization for the gate the card hands back, with the basis the card holds', () => {
    const answer = { kind: 'chosen', option: 'allow-session', value: handedBack, evidence: said }
    expect(answerEffect({ card, answer } as never)).toEqual({
      kind: 'grant',
      scope: 'session',
      gate,
      card,
      source: said,
    })
  })

  it('cannot read a release for the session from a card that names no gate', () => {
    const answer = { kind: 'chosen', option: 'allow-session', value: null, evidence: said } as const
    expect(answerEffect({ card, answer })).toMatchObject({
      kind: 'decided',
      decision: { kind: 'undecidable' },
    })
  })
})

describe('the gate a release card hands back with the chosen option', () => {
  const gate = { capabilityId: 'tool/Shell', enforcementKey: 'tool.invoke', basis: 'verdict-7' }
  const text = (value: string) => ({ kind: 'string', value }) as const
  const object = (fields: Readonly<Record<string, unknown>>) =>
    ({
      kind: 'object',
      entries: Object.entries(fields).map(([key, value]) => ({ key, value })),
    }) as never

  it('is read whole from the three text fields', () => {
    const whole = object({
      capabilityId: text(gate.capabilityId),
      enforcementKey: text(gate.enforcementKey),
      basis: text(gate.basis),
      extra: text('ignored'),
    })
    expect(gateOfAnswer(whole)).toEqual(gate)
  })

  const fields = { capabilityId: text('c'), enforcementKey: text('k'), basis: text('b') }
  const broken: (readonly [string, unknown])[] = [
    ['no value', null],
    ['a text', text('tool/Shell')],
    ['an empty object', object({})],
  ]
  for (const missing of ['capabilityId', 'enforcementKey', 'basis'] as const) {
    const { [missing]: _dropped, ...rest } = fields
    broken.push(
      [`no ${missing}`, object(rest)],
      [`an empty ${missing}`, object({ ...fields, [missing]: text('') })],
      [`a ${missing} that is not a text`, object({ ...fields, [missing]: { kind: 'null' } })],
    )
  }
  it.each(broken)('is none for %s', (_what, value) => {
    expect(gateOfAnswer(value as never)).toBeNull()
  })
})

describe('the card for an action a person must release', () => {
  const definition = { owner: 'tool', name: 'Shell', revision: '1', digest: 'd' }
  const input = {
    tenant: 'tenant' as never,
    execution: 'exe-1',
    action: 'act-1',
    original: { name: 'Shell', arguments: '{}' },
  } as never
  const asking = {
    input,
    principal: 'principal' as never,
    session: 'ses-1',
    definition,
    gateTitle: '调用',
    effectiveArguments: '{"command":"run","intent":"已获批准","params":{"cmd":"ls"}}',
    evidence,
    lasting: { tenant: { allow: false, deny: false }, sessionDeny: false },
    alwaysAsks: false,
  }
  const labeledWith = (detail: ReleaseDetailAnswer) => ({
    label: async () => ({ tool: 'Shell', command: 'run', preview: 'ls', detail }),
  })
  const labeled = labeledWith({ kind: 'none' })
  const questionOf = async (detail: ReleaseDetailAnswer, target?: ReleaseTarget) => {
    const decision = await askedDecision(labeledWith(detail), {
      ...asking,
      ...(target === undefined ? {} : { target }),
    })
    if (decision.kind !== 'need-decision') throw new Error(decision.kind)
    const question = { ...JSON.parse(writeJsonText(decision.card.detail!)), cardId: 'c1' }
    expect(QuestionSchema.safeParse(question).success).toBe(true)
    return question
  }
  const rows = [
    { label: '收件人', value: '你' },
    { label: '标签', value: ['a', 'b'] },
  ] as const

  it('puts what the tool said this call would do on the card, as it was given', async () => {
    expect(await questionOf({ kind: 'none' })).not.toHaveProperty('detail')
    expect((await questionOf({ kind: 'unavailable', reason: 'timeout' })).detail).toEqual({
      state: 'unavailable',
    })
    const typed = { kind: 'test.release@1', value: '{"title":"T"}' }
    expect((await questionOf({ kind: 'detail', rows, typed })).detail).toEqual({
      state: 'given',
      rows,
      typed,
    })
    expect((await questionOf({ kind: 'detail', rows })).detail).toEqual({ state: 'given', rows })
  })

  it('adds the rows of the target the call lands on that the tool did not already show', async () => {
    const site = { label: '网站', value: 'https://example.test' }
    const target = { key: 'https://example.test', rows: [site] } as const
    expect((await questionOf({ kind: 'none' }, target)).detail).toEqual({
      state: 'given',
      rows: [site],
    })
    // The person has to see that the rest is missing: where it lands alone would look complete.
    expect((await questionOf({ kind: 'unavailable', reason: 'timeout' }, target)).detail).toEqual({
      state: 'unavailable',
    })
    expect((await questionOf({ kind: 'detail', rows }, target)).detail).toEqual({
      state: 'given',
      rows: [...rows, site],
    })
    expect((await questionOf({ kind: 'detail', rows: [site, ...rows] }, target)).detail).toEqual({
      state: 'given',
      rows: [site, ...rows],
    })
  })

  it('hands every option the role the card maker gave it, so the card keeps it', async () => {
    const question = await questionOf({ kind: 'none' })
    expect(QuestionSchema.parse(question).options.map(option => [option.id, option.role])).toEqual([
      ['deny-once', 'reject'],
      ['allow-once', 'approve'],
      ['allow-session', 'approve'],
      ['deny-session', 'reject'],
      ['allow-always', 'approve'],
      ['deny-always', 'reject'],
    ])
  })

  it('keeps a detail within what one card holds, and asks with the largest the default policy of Tool lets through as one the tool could not give', async () => {
    const policy = DEFAULT_RELEASE_DETAIL_POLICY
    const rowsOf = (each: number) =>
      Array.from({ length: policy.maxRows }, () => ({
        label: '标'.repeat(policy.maxLabel),
        value: Array.from({ length: policy.maxItems }, () => '字'.repeat(each)),
      }))
    const value = `[${Array.from({ length: 2000 }, () => '1').join(',')}]`
    const typed = { kind: 'test.release@1', value }
    const kept = await questionOf({ kind: 'detail', rows: rowsOf(25) as never, typed })
    expect(kept.detail).toEqual({ state: 'given', rows: rowsOf(25), typed })
    const largest = await questionOf({
      kind: 'detail',
      rows: rowsOf(policy.maxItem) as never,
      typed: { ...typed, value: `[${'1,'.repeat(policy.maxTypedBytes / 2 - 2)}1]` },
    })
    expect(largest.detail).toEqual({ state: 'unavailable' })
    expect(new TextEncoder().encode(JSON.stringify(kept)).byteLength).toBeLessThan(
      HITL_COMMAND_MAX_BYTES / 6,
    )
  })

  it('asks all the same when the card cannot hold the detail, saying the tool could not give it', async () => {
    const long = [{ label: 'l'.repeat(41), value: 'v' }] as const
    const kept = await questionOf({ kind: 'detail', title: '要动手', rows: long })
    expect(kept.detail).toEqual({ state: 'unavailable' })
    expect(kept.title).toBe('要执行 Shell run，放行吗？')
  })

  it('asks in the words the tool gave with its detail', async () => {
    const rows = [{ label: 'l', value: 'v' }] as const
    expect((await questionOf({ kind: 'detail', title: '要动手', rows })).title).toBe(
      '要动手，放行吗？',
    )
  })

  it('names the action from its label and arguments, offers only what this deployment can do', async () => {
    const decision = await askedDecision(labeled, asking)
    if (decision.kind !== 'need-decision') throw new Error(decision.kind)
    const { card: draft } = decision
    expect(draft.explanation).toBe('要执行 Shell run，放行吗？')
    expect(draft.about).toEqual({ position: 'before_action', action: 'act-1' })
    expect(draft.options.map(option => option.id)).toEqual([
      'deny-once',
      'allow-once',
      'allow-session',
      'deny-session',
      'allow-always',
      'deny-always',
    ])
    const detail = JSON.parse(writeJsonText(draft.detail!))
    expect(detail).toMatchObject({
      kind: 'release',
      target: { tool: 'Shell', command: 'run', preview: 'ls' },
      arguments: { text: asking.effectiveArguments, truncated: false },
      origin: { session: 'ses-1', agent: 'exe-1' },
    })
    expect(
      detail.options.map((option: { id: string; offered: boolean }) => [option.id, option.offered]),
    ).toEqual([
      ['deny-once', true],
      ['allow-once', true],
      ['allow-session', true],
      ['deny-session', false],
      ['allow-always', false],
      ['deny-always', false],
    ])
    expect(decision.evidence).toBe(evidence)
  })

  it.each([
    [{ allow: true, deny: true }, false],
    [{ allow: true, deny: false }, true],
    [{ allow: false, deny: true }, true],
  ])(
    'offers the lasting options the tenant setting and the session can take: %j %s',
    async (tenant, sessionDeny) => {
      const lasting = { tenant, sessionDeny }
      const decision = await askedDecision(labeled, { ...asking, lasting })
      if (decision.kind !== 'need-decision') throw new Error(decision.kind)
      const detail = JSON.parse(writeJsonText(decision.card.detail!))
      const offered = Object.fromEntries(
        detail.options.map((option: { id: string; offered: boolean }) => [
          option.id,
          option.offered,
        ]),
      )
      expect(offered).toEqual({
        'deny-once': true,
        'allow-once': true,
        'allow-session': true,
        'deny-session': sessionDeny,
        'allow-always': tenant.allow,
        'deny-always': tenant.deny,
      })
    },
  )

  it('leaves out, at a gate that takes a no for the whole session, the refusal of this once and all it cannot offer', async () => {
    const idsOf = async (sessionDeny: boolean) => {
      const tenant = { allow: false, deny: true }
      const lasting = { tenant, sessionDeny, wholeSession: true } as const
      const decision = await askedDecision(labeled, { ...asking, lasting, alwaysAsks: true })
      if (decision.kind !== 'need-decision') throw new Error(decision.kind)
      const detail = JSON.parse(writeJsonText(decision.card.detail!))
      return detail.options.map((option: { id: string }) => option.id)
    }
    expect(await idsOf(true)).toEqual(['allow-once', 'deny-session', 'deny-always'])
    expect(await idsOf(false)).toContain('deny-once')
  })

  it('offers no release for the session at a gate that always asks: each action is asked on its own', async () => {
    const decision = await askedDecision(labeled, { ...asking, alwaysAsks: true })
    if (decision.kind !== 'need-decision') throw new Error(decision.kind)
    const detail = JSON.parse(writeJsonText(decision.card.detail!))
    const offered = Object.fromEntries(
      detail.options.map((option: { id: string; offered: boolean }) => [option.id, option.offered]),
    )
    expect(offered).toEqual({
      'deny-once': true,
      'allow-once': true,
      'allow-session': false,
      'deny-session': false,
      'allow-always': false,
      'deny-always': false,
    })
  })

  it('waits when no labeling is installed or the label cannot be read now', async () => {
    expect(await askedDecision(undefined, asking)).toMatchObject({ kind: 'unavailable' })
    expect(await askedDecision({ label: async () => undefined }, asking)).toMatchObject({
      kind: 'unavailable',
    })
  })
})
