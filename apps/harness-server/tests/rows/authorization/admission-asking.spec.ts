import { noSandbox } from '../../support/tool-places.ts'
import { describe, expect, it } from 'vitest'
import {
  canonicalText,
  decisionEvidence,
  effectiveArgumentsOf,
  type AdmissionCheck,
} from '@omne-harness/authorization'
import { writeJsonText } from '@omne-harness/json-text'
import {
  createToolActionResolution,
  createToolCallLabeling,
} from '../../../src/entry/tool-action-resolution.ts'
import { createActionAdmission } from '../../../src/rows/authorization/action-admission.ts'
import { actionRulesSchema } from '../../../src/rows/authorization/action-rules.ts'
import {
  createCurrentToolPermission,
  type ToolPermissionAction,
  type ToolPermissionCheck,
  type ToolPermissionDecision,
} from '../../../src/rows/authorization/current-tool-permission.ts'
import type { SessionDenials } from '../../../src/rows/authorization/session-denials.ts'
import type { TenantPicks } from '../../../src/rows/authorization/tenant-picks.ts'
import type { ToolReleaseDetails } from '@omne-harness/tool-contract'
import { echoCall, toolsCall } from '../../entry/tool-call-support.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'
import { VERDICT_RELEASE } from '../../support/permission-release.ts'

const evidence = decisionEvidence('admission-asking-test', '1', {})
const gate = { capabilityId: 'tool.ToyEcho', enforcementKey: 'tool.invoke', basis: 'verdict-7' }
const rules = (...tools: string[]) => ({
  revision: 'r1',
  rules: tools.map(tool => ({ id: tool.toLowerCase(), effect: 'allow', tool })),
})
const card = { owner: 'cards', record: 'card-1', revision: '1', digest: 'c' }
const said = { owner: 'cards', record: 'answer-1', revision: '1', digest: 'a' }
const valueOf = (asked: typeof gate) => ({
  kind: 'object',
  entries: Object.entries(asked).map(([key, value]) => ({ key, value: { kind: 'string', value } })),
})
/** An answer hands back what its card holds of the gate. */
const chose = (option: string) => ({
  card,
  answer: { kind: 'chosen', option, value: valueOf(gate), evidence: said },
})

type Setup = Readonly<{
  target?: ToolReleaseDetails<unknown>['target']
  rules?: unknown
  decide?: (
    action: ToolPermissionAction,
  ) => ToolPermissionDecision | Promise<ToolPermissionDecision> | undefined
  picks?: TenantPicks | null
  denials?: SessionDenials | null
  writer?: true
  details?: Pick<ToolReleaseDetails<unknown>, 'describe'>
  express?: (input: unknown) => Promise<'written'>
  resolved?: (input: unknown) => void
  ungated?: true
  targeted?: true
  warn?: (line: string) => void
}>

async function world(setup: Setup = {}) {
  const forward = await forwardWorld()
  const judged: ToolPermissionAction[] = []
  const identities: unknown[] = []
  const previews: unknown[] = []
  const allowing = {
    check: async (input: unknown) => {
      identities.push(input)
      return { kind: 'allowed', evidence }
    },
  } as unknown as AdmissionCheck
  const check: ToolPermissionCheck = {
    check: async input => {
      judged.push(input)
      return (
        (await setup.decide?.(input)) ??
        (input.definition.name === 'ToyEcho'
          ? { kind: 'ask', evidence, gate }
          : { kind: 'allow', evidence, release: VERDICT_RELEASE })
      )
    },
  }
  const picks: TenantPicks = setup.picks ?? {
    writable: async asked => {
      previews.push(asked)
      return { allow: true, deny: false }
    },
    deniesTarget: async () => false,
    write: async () => 'written',
  }
  const denials: SessionDenials = setup.denials ?? {
    writable: () => true,
    deny: async () => 'written',
  }
  const forwarding = {
    places: noSandbox,
    release: () => forward.release,
    catalog: () => forward.catalog,
    view: () => forward.view,
  }
  const resolution = createToolActionResolution(forwarding)
  const details: ToolReleaseDetails<unknown> | undefined =
    setup.details === undefined && setup.target === undefined
      ? undefined
      : {
          describe: setup.details?.describe ?? (async () => ({ kind: 'none' })),
          target: setup.target ?? (async () => ({ kind: 'none' })),
        }
  const labeling = createToolCallLabeling({
    ...forwarding,
    ...(details === undefined ? {} : { details: () => details }),
  })
  const admission = createActionAdmission({
    ...(setup.warn === undefined ? {} : { warn: setup.warn }),
    actionRules: setup.rules ?? rules('Tools', 'ToyEcho'),
    readAdmission: () => allowing,
    readPermission: () => check,
    readResolution: () => ({
      resolve: async input => {
        setup.resolved?.(input)
        const answer = await resolution.resolve(input)
        if (!('ok' in answer) || answer.ok.kind !== 'own') return answer
        if (setup.ungated) return { ok: { ...answer.ok, gate: { kind: 'ungated' } } }
        const { gate } = answer.ok
        return setup.targeted && gate.kind !== 'ungated'
          ? { ok: { ...answer.ok, gate: { ...gate, gate: { ...gate.gate, targeted: true } } } }
          : answer
      },
    }),
    readLabeling: () => labeling,
    readTargets: () => labeling,
    ...(setup.picks === null ? {} : { readPicks: () => picks }),
    ...(setup.denials === null ? {} : { readDenials: () => denials }),
    ...(setup.writer
      ? {
          readAuthorizations: () => ({
            express: setup.express ?? (async () => 'written' as const),
          }),
        }
      : {}),
  })
  const adoption = (name: 'Tools' | 'ToyEcho' | 'Web') => {
    const availability = forward.request(name).availability
    if (availability.kind !== 'available') throw new Error(`${name} unavailable`)
    return availability.definition.adoption
  }
  const admit = async (
    name: 'Tools' | 'ToyEcho' | 'Web',
    args: string,
    more: Readonly<Record<string, unknown>> = {},
  ) => {
    const answer = await admission.admit({
      principal: forward.principal,
      tenant: forward.tenant,
      execution: 'e',
      passage: 'p',
      action: 'a',
      advance: {},
      permissions: [],
      decision: null,
      original: { name, arguments: args },
      effectiveArguments: args,
      definition: adoption(name),
      ...more,
    } as never)
    if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
    return answer.ok
  }
  return { forward, judged, identities, previews, admit, adoption }
}

const offeredOf = (decision: Awaited<ReturnType<Awaited<ReturnType<typeof world>>['admit']>>) => {
  if (decision.kind !== 'need-decision') throw new Error(JSON.stringify(decision))
  const detail = JSON.parse(writeJsonText(decision.card.detail!)) as {
    gate?: unknown
    options: { id: string; offered: boolean }[]
  }
  return {
    gate: detail.gate,
    offered: Object.fromEntries(detail.options.map(option => [option.id, option.offered])),
  }
}

describe('an action whose gate asks', () => {
  it('gets a card that names the gate and offers the lasting options the tenant setting can take', async () => {
    const w = await world()
    const decision = await w.admit('ToyEcho', echoCall(w.forward, {}))
    expect(decision).toMatchObject({ kind: 'need-decision', evidence })
    expect(offeredOf(decision)).toEqual({
      gate,
      offered: {
        'deny-once': true,
        'allow-once': true,
        'allow-session': true,
        'deny-session': true,
        'allow-always': true,
        'deny-always': false,
      },
    })
    expect(w.previews).toEqual([
      {
        principal: w.forward.principal,
        tenant: w.forward.tenant,
        capability: { category: 'tool', name: 'ToyEcho' },
        definition: w.adoption('ToyEcho'),
        gate: { id: 'read', title: '查看', default: 'auto' },
      },
    ])
  })

  it('previews the target a call carries through Tools, not the carrier', async () => {
    const w = await world()
    const carried = toolsCall(w.forward, { name: 'ToyEcho', command: 'info', arguments: {} })
    expect(offeredOf(await w.admit('Tools', carried)).gate).toEqual(gate)
    expect(w.previews).toMatchObject([{ definition: w.adoption('ToyEcho') }])
  })

  it('offers no lasting option in a deployment that installs no tenant settings for it', async () => {
    const w = await world({ picks: null })
    expect(offeredOf(await w.admit('ToyEcho', echoCall(w.forward, {}))).offered).toMatchObject({
      'allow-session': true,
      'allow-always': false,
      'deny-always': false,
    })
  })

  it('waits when the tenant setting of the gate cannot be read now', async () => {
    const w = await world({
      picks: {
        writable: async () => 'unavailable',
        deniesTarget: async () => false,
        write: async () => 'written',
      },
    })
    expect(await w.admit('ToyEcho', echoCall(w.forward, {}))).toEqual({
      kind: 'unavailable',
      diagnostic: 'the tenant setting of the gate could not be read now',
    })
  })

  it('gets a card without a gate when the permission names none', async () => {
    const w = await world({ decide: () => ({ kind: 'ask', evidence }) })
    expect(offeredOf(await w.admit('ToyEcho', echoCall(w.forward, {}))).gate).toBeUndefined()
  })
})

describe('the detail on the card of an asked action', () => {
  type Asked = Readonly<{
    effectiveArguments: string
    availability: { definition: { name: string } }
  }>
  const rows = [{ label: '命令', value: 'info' }] as const
  const recording = () => {
    const asked: Asked[] = []
    const details: Pick<ToolReleaseDetails<unknown>, 'describe'> = {
      describe: async input => {
        asked.push(input as unknown as Asked)
        return { kind: 'detail', rows }
      },
    }
    return { asked, details }
  }
  const allow = { kind: 'allow', evidence, release: VERDICT_RELEASE } as const
  const ask = { kind: 'ask', evidence, gate } as const
  const detailOf = (decision: Awaited<ReturnType<Awaited<ReturnType<typeof world>>['admit']>>) => {
    if (decision.kind !== 'need-decision') throw new Error(JSON.stringify(decision))
    return (JSON.parse(writeJsonText(decision.card.detail!)) as { detail?: unknown }).detail
  }

  it('is asked of the tool only when the gate asks', async () => {
    const r = recording()
    const allowed = await world({ details: r.details, decide: () => allow })
    expect((await allowed.admit('ToyEcho', echoCall(allowed.forward, {}))).kind).toBe('allow')
    expect(r.asked).toEqual([])
    const w = await world({ details: r.details })
    expect(detailOf(await w.admit('ToyEcho', echoCall(w.forward, {})))).toEqual({
      state: 'given',
      rows,
    })
    expect(r.asked).toHaveLength(1)
  })

  it('reads the permission and the detail of an ungated call not at all', async () => {
    const r = recording()
    const w = await world({ details: r.details, ungated: true })
    const allowed = await w.admit('ToyEcho', echoCall(w.forward, {}))
    expect(allowed).toMatchObject({
      kind: 'allow',
      evidence: { owner: 'authorization', record: 'action-ungated' },
    })
    // The evidence names the rule it rests on, not an empty record.
    expect(allowed).not.toMatchObject({
      evidence: { digest: decisionEvidence('action-ungated', '0', {}).digest },
    })
    expect(w.judged).toEqual([])
    expect(r.asked).toEqual([])
  })

  it('asks the tool for a detail once for each action of a batch that asks, and never for a batch released at once', async () => {
    const r = recording()
    const verdicts = [ask, allow, ask]
    const w = await world({ details: r.details, decide: () => verdicts.shift() ?? allow })
    const batch = { id: 'batch-1', pass: 'pass-1' }
    for (const action of ['a1', 'a2', 'a3'])
      await w.admit('ToyEcho', echoCall(w.forward, {}), { batch, action })
    expect(r.asked).toHaveLength(2)
    const released = recording()
    const all = await world({ details: released.details, decide: () => allow })
    for (const action of ['a1', 'a2', 'a3'])
      await all.admit('ToyEcho', echoCall(all.forward, {}), { batch, action })
    expect(released.asked).toEqual([])
    expect(all.judged).toHaveLength(3)
  })

  it.each([
    ['a call of the tool itself', 'ToyEcho'],
    ['a call carried through Tools', 'Tools'],
  ] as const)(
    'is asked once, and resolution, the detail and the one-time release read the same arguments, for %s',
    async (_what, name) => {
      const r = recording()
      const resolved: string[] = []
      const expressed: Readonly<{ expression: { scope: { argumentsDigest: string } } }>[] = []
      let granted = false
      const w = await world({
        details: r.details,
        writer: true,
        resolved: input =>
          resolved.push((input as { effectiveArguments: string }).effectiveArguments),
        express: async input => {
          expressed.push(input as never)
          granted = true
          return 'written'
        },
        decide: action => (granted || action.definition.name !== 'ToyEcho' ? allow : ask),
      })
      const args =
        name === 'ToyEcho'
          ? echoCall(w.forward, {})
          : toolsCall(w.forward, { name: 'ToyEcho', command: 'info', arguments: {} })
      expect((await w.admit(name, args)).kind).toBe('need-decision')
      expect((await w.admit(name, args, { decision: chose('allow-once') })).kind).toBe('allow')
      expect(r.asked).toHaveLength(1)
      expect(r.asked[0]!.availability.definition.name).toBe('ToyEcho')
      const digest = (text: string) => effectiveArgumentsOf(text).digest
      const acted = digest(r.asked[0]!.effectiveArguments)
      expect(expressed.map(entry => entry.expression.scope.argumentsDigest)).toEqual([acted])
      if (name === 'ToyEcho') expect(resolved.map(digest)).toEqual([acted, acted])
      else expect(resolved).toEqual([args, args])
    },
  )
})

describe('what admission asks the current permission', () => {
  it('names the judging pass of a batch, and none for an action that comes with an answer', async () => {
    const w = await world({
      writer: true,
      decide: () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }),
    })
    const args = echoCall(w.forward, {})
    const batch = { id: 'batch-1', pass: 'pass-1' }
    await w.admit('ToyEcho', args, { batch })
    await w.admit('ToyEcho', args)
    await w.admit('ToyEcho', args, { batch, decision: chose('allow-once') })
    const passes = w.judged.map(action =>
      action.origin.kind === 'agent-action' ? action.origin.pass : 'tool',
    )
    expect(passes).toEqual([canonicalText(['batch-1', 'pass-1']), undefined, undefined])
  })

  it('judges a carried call as the carrier and then as its target, which names the call that carries it', async () => {
    const w = await world({
      decide: () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }),
    })
    const carried = toolsCall(w.forward, { name: 'ToyEcho', command: 'info', arguments: {} })
    expect(await w.admit('Tools', carried)).toMatchObject({ kind: 'allow' })
    expect(w.judged.map(action => [action.definition.name, action.carrier ?? false])).toEqual([
      ['Tools', true],
      ['ToyEcho', false],
    ])
    const [carrier, target] = w.judged.map(action =>
      action.origin.kind === 'agent-action' ? action.origin.carrier : null,
    )
    expect(carrier).toBeUndefined()
    expect(target).toEqual({ definition: w.adoption('Tools'), effectiveArguments: carried })
    const own = await world({
      decide: () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }),
    })
    await own.admit('ToyEcho', echoCall(own.forward, {}))
    expect(own.judged[0]?.origin).not.toHaveProperty('carrier')
  })

  it('lets a carrier no action rule names go on to its permission, and does not decide a target no rule names', async () => {
    const carrierOnly = await world({
      rules: rules('ToyEcho'),
      decide: () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }),
    })
    const carried = toolsCall(carrierOnly.forward, {
      name: 'ToyEcho',
      command: 'info',
      arguments: {},
    })
    const unruled = await carrierOnly.admit('Tools', carried)
    expect(unruled).toMatchObject({ kind: 'allow' })
    const ruled = await world({
      decide: () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }),
    })
    const both = await ruled.admit('Tools', carried)
    if (unruled.kind !== 'allow' || both.kind !== 'allow') throw new Error('kind')
    expect(unruled.evidence.digest).toBe(both.evidence.digest)
    const targetOnly = await world({ rules: rules('Tools') })
    expect(await targetOnly.admit('Tools', carried)).toMatchObject({ kind: 'undecidable' })
    expect(targetOnly.judged.map(action => action.definition.name)).toEqual(['Tools'])
  })

  it('asks nothing more once the carrier is refused', async () => {
    const w = await world({
      decide: action =>
        action.carrier === true
          ? { kind: 'deny', category: 'rule', reason: 'permission-policy', evidence }
          : { kind: 'allow', evidence, release: VERDICT_RELEASE },
    })
    const carried = toolsCall(w.forward, { name: 'ToyEcho', command: 'info', arguments: {} })
    expect(await w.admit('Tools', carried)).toMatchObject({
      kind: 'deny',
      reason: 'permission-policy',
    })
    expect(w.judged).toHaveLength(1)
  })
})

describe('an action that comes with an answer', () => {
  it('is refused by an answer that releases nothing, before anything is read', async () => {
    const w = await world()
    expect(
      await w.admit('ToyEcho', echoCall(w.forward, {}), { decision: chose('deny-once') }),
    ).toMatchObject({ kind: 'deny', category: 'not-released', reason: 'deny-once' })
    expect(w.identities).toEqual([])
    expect(w.judged).toEqual([])
  })

  it('waits when no writer of authorizations is installed', async () => {
    const w = await world()
    expect(
      await w.admit('ToyEcho', echoCall(w.forward, {}), { decision: chose('allow-once') }),
    ).toEqual({
      kind: 'unavailable',
      diagnostic: 'the session authorization writer is unavailable',
    })
    expect(w.judged).toEqual([])
  })

  const unsaved: TenantPicks = {
    writable: async () => ({ allow: true, deny: true }),
    deniesTarget: async () => false,
    write: async () => 'not-writable',
  }

  it('says on the allow that always allow was not saved, when judging again allows this call', async () => {
    const w = await world({
      picks: unsaved,
      writer: true,
      decide: () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }),
    })
    const answer = await w.admit('ToyEcho', echoCall(w.forward, {}), {
      decision: chose('allow-always'),
    })
    expect(answer).toMatchObject({
      kind: 'allow',
      notice: expect.stringContaining('could not be saved. This call was allowed'),
    })
  })

  it('puts that notice on no answer other than an allow', async () => {
    const w = await world({ picks: unsaved, writer: true })
    const answer = await w.admit('ToyEcho', echoCall(w.forward, {}), {
      decision: chose('allow-always'),
    })
    expect(answer.kind).toBe('need-decision')
    expect(answer).not.toHaveProperty('notice')
  })
})

describe('the evidence and the refusal of a judged action', () => {
  const allowing = () => ({
    kind: 'allow' as const,
    evidence,
    release: VERDICT_RELEASE,
  })
  const target = { owner: 'agent', kind: 'action', key: canonicalText(['e', 'p', 'a']) }
  const released = canonicalText({ decision: 'action-current-permission', ...VERDICT_RELEASE })
  const ruleEvidence = (rulesGiven: ReturnType<typeof rules>, id: string, args: string) => {
    const rule = actionRulesSchema.parse(rulesGiven).rules.find(item => item.id === id)
    return decisionEvidence(`action-rule/${id}`, 'r1', {
      rule,
      target,
      arguments: effectiveArgumentsOf(args),
      identity: evidence,
    })
  }

  it('gives the rule of the gate it stood on, and the permission of the gate, as the evidence of an allow', async () => {
    const w = await world({ decide: allowing })
    const args = echoCall(w.forward, {})
    expect(await w.admit('ToyEcho', args)).toEqual({
      kind: 'allow',
      evidence: decisionEvidence(released, 'r1', {
        rule: ruleEvidence(rules('Tools', 'ToyEcho'), 'toyecho', args),
        permission: evidence,
        release: VERDICT_RELEASE,
      }),
    })
  })

  it('gives no rule as the evidence of a carrier that no rule names, and judges it alone', async () => {
    const w = await world({ rules: rules('ToyEcho'), decide: allowing })
    const missing = toolsCall(w.forward, { name: 'NoSuchTool', command: null, arguments: {} })
    expect(await w.admit('Tools', missing)).toEqual({
      kind: 'allow',
      evidence: decisionEvidence(released, 'r1', {
        rule: null,
        permission: evidence,
        release: VERDICT_RELEASE,
      }),
    })
    expect(w.judged.map(action => [action.definition.name, action.carrier])).toEqual([
      ['Tools', true],
    ])
  })

  it('refuses a carrier its action rule prohibits, by that rule, and judges no permission', async () => {
    const given = {
      revision: 'r1',
      rules: [
        { id: 'no-tools', effect: 'deny', tool: 'Tools' },
        { id: 'toyecho', effect: 'allow', tool: 'ToyEcho' },
      ],
    }
    const w = await world({ rules: given, decide: allowing })
    const carried = toolsCall(w.forward, { name: 'ToyEcho', command: 'info', arguments: {} })
    expect(await w.admit('Tools', carried)).toEqual({
      kind: 'deny',
      category: 'rule',
      reason: 'rule/no-tools',
      evidence: ruleEvidence(given as never, 'no-tools', carried),
    })
    expect(w.judged).toEqual([])
  })

  it.each([
    ['declined', { kind: 'declined', evidence: said }, 'not-released', 'declined'],
    [
      'deny-once',
      { kind: 'chosen', option: 'deny-once', value: null, evidence: said },
      'not-released',
      'deny-once',
    ],
    ['words', { kind: 'remark', text: 'not now', evidence: said }, 'guidance', 'human-guidance'],
  ] as const)(
    'refuses on %s, with the card and the answer it came from as the evidence',
    async (_what, answer, category, reason) => {
      const w = await world()
      expect(
        await w.admit('ToyEcho', echoCall(w.forward, {}), { decision: { card, answer } }),
      ).toEqual({
        kind: 'deny',
        category,
        reason,
        evidence: decisionEvidence('action-answer', '1', { card, answer: said, reason }),
      })
    },
  )
})

it.each(['Web', 'Tools'] as const)(
  'pins the release target the card shows through %s release and refuses a changed one',
  async name => {
    let current = 'A'
    let granted = false
    const w = await world({
      rules: rules('Web', 'Tools'),
      writer: true,
      express: async () => {
        granted = true
        return 'written'
      },
      decide: action =>
        action.definition.name === 'Web' && !granted
          ? {
              kind: 'ask',
              evidence,
              gate: { ...gate, capabilityId: 'tool.Web', enforcementKey: 'tool.fetch' },
            }
          : { kind: 'allow', evidence, release: VERDICT_RELEASE },
      target: async () => ({
        kind: 'target',
        key: current,
        rows: [
          { label: '搜索配置', value: 'Fixture' },
          { label: '接收地址', value: 'https://' + current + '.test/search' },
        ],
      }),
    })
    try {
      if (name === 'Tools') w.forward.setWebResident(false)
      const args =
        name === 'Web'
          ? JSON.stringify({ command: 'search', params: { query: 'q' } })
          : toolsCall(w.forward, { name: 'Web', command: 'search', arguments: { query: 'q' } })
      const ask = await w.admit(name, args)
      if (ask.kind !== 'need-decision') throw new Error(JSON.stringify(ask))
      expect(writeJsonText(ask.card.detail!)).toContain('https://A.test/search')
      const decision = { ...chose('allow-once'), questionDetail: ask.card.detail }
      current = 'B'
      expect(await w.admit(name, args, { decision })).toMatchObject({ kind: 'undecidable' })
      expect(granted).toBe(false)
      current = 'A'
      expect(await w.admit(name, args, { decision })).toMatchObject({
        kind: 'allow',
        releaseTarget: 'A',
      })
    } finally {
      await w.forward.close()
    }
  },
)

const readCard = (detail: Parameters<typeof writeJsonText>[0]) =>
  JSON.parse(writeJsonText(detail)) as { options: readonly { id: string; offered: boolean }[] }

describe('where a call lands, read through the one opening every command has', () => {
  const search = JSON.stringify({ command: 'search', params: { query: 'omne' } })

  it('judges a call that lands on no target as any other, with no release target', async () => {
    const w = await world({ rules: rules('Web'), target: async () => ({ kind: 'none' }) })
    try {
      const written = await w.admit('Web', search)
      expect(written).toMatchObject({ kind: 'allow' })
      expect(written).not.toHaveProperty('releaseTarget')
    } finally {
      await w.forward.close()
    }
  })

  describe('of which the target cannot be read now', () => {
    const REASON = 'The selected search configuration is unavailable.'
    const unread = { kind: 'unavailable', reason: REASON } as const
    const picksOf = (denies: boolean | 'unavailable'): TenantPicks => ({
      writable: async () => ({ allow: true, deny: true }),
      deniesTarget: async () => denies,
      write: async () => 'written',
    })
    const asking = (denies: boolean | 'unavailable', decide: NonNullable<Setup['decide']>) =>
      world({
        rules: rules('Web'),
        targeted: true,
        target: async () => unread,
        picks: picksOf(denies),
        decide,
      })
    const allowed = () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }) as const
    const webGate = { ...gate, capabilityId: 'tool.Web', enforcementKey: 'tool.fetch' }

    it('is judged as any other, by nothing that names a target, and leaves the reason in the log', async () => {
      const warned: string[] = []
      const w = await world({
        rules: rules('Web'),
        target: async () => unread,
        warn: line => warned.push(line),
      })
      try {
        const written = await w.admit('Web', search)
        expect(written).toMatchObject({ kind: 'allow' })
        expect(written).not.toHaveProperty('releaseTarget')
        expect(w.judged.at(-1)).not.toHaveProperty('target')
        expect(warned).toEqual([expect.stringContaining(REASON)])
        expect(warned[0]).toContain('Web')
      } finally {
        await w.forward.close()
      }
    })

    it('is asked about each time once a target of the gate is prohibited: it may be that one', async () => {
      const w = await asking(true, ({ gate: { ceiling } }) =>
        ceiling === 'ask' ? { kind: 'ask', evidence, gate: webGate } : allowed(),
      )
      try {
        const ask = await w.admit('Web', search)
        if (ask.kind !== 'need-decision') throw new Error(JSON.stringify(ask))
        const offered = readCard(ask.card.detail!).options.filter(each => each.offered)
        expect(offered.map(({ id }) => id).toSorted()).toEqual(['allow-once', 'deny-once'])
      } finally {
        await w.forward.close()
      }
    })

    it('is no stricter for a target that is prohibited when the one it lands on was read', async () => {
      const w = await world({
        rules: rules('Web'),
        targeted: true,
        target: async () => ({
          kind: 'target',
          key: 'exa',
          rows: [{ label: '搜索配置', value: 'Exa' }],
        }),
        picks: picksOf(true),
        decide: allowed,
      })
      try {
        expect(await w.admit('Web', search)).toMatchObject({ kind: 'allow' })
        expect(w.judged.every(({ gate: { ceiling } }) => ceiling === undefined)).toBe(true)
      } finally {
        await w.forward.close()
      }
    })

    it('goes on by the setting where no target of the gate is prohibited, and waits where that cannot be read', async () => {
      for (const [denies, kind] of [
        [false, 'allow'],
        ['unavailable', 'unavailable'],
      ] as const) {
        const w = await asking(denies, allowed)
        try {
          expect(await w.admit('Web', search)).toMatchObject({ kind })
          expect(w.judged.every(({ gate: { ceiling } }) => ceiling === undefined)).toBe(true)
        } finally {
          await w.forward.close()
        }
      }
    })
  })

  it('keeps the answer of the person while its target is only slow to read, and gives it its effect once it is read', async () => {
    let [slow, granted] = [false, false]
    const w = await world({
      rules: rules('Web'),
      writer: true,
      express: async () => {
        granted = true
        return 'written'
      },
      decide: () =>
        granted
          ? { kind: 'allow', evidence, release: VERDICT_RELEASE }
          : {
              kind: 'ask',
              evidence,
              gate: { ...gate, capabilityId: 'tool.Web', enforcementKey: 'tool.fetch' },
            },
      target: async () =>
        slow
          ? { kind: 'unavailable', reason: 'timeout' }
          : { kind: 'target', key: 'A', rows: [{ label: '搜索配置', value: 'Fixture' }] },
    })
    try {
      const ask = await w.admit('Web', search)
      if (ask.kind !== 'need-decision') throw new Error(JSON.stringify(ask))
      const decision = { ...chose('allow-once'), questionDetail: ask.card.detail }
      slow = true
      expect(await w.admit('Web', search, { decision })).toMatchObject({ kind: 'unavailable' })
      expect(granted).toBe(false)
      slow = false
      expect(await w.admit('Web', search, { decision })).toMatchObject({ kind: 'allow' })
    } finally {
      await w.forward.close()
    }
  })

  it('reads no target for a command not declared to land on one', async () => {
    let asked = 0
    const w = await world({
      target: async () => {
        asked += 1
        return { kind: 'none' }
      },
      decide: () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }),
    })
    try {
      expect(await w.admit('ToyEcho', echoCall(w.forward, {}))).not.toHaveProperty('releaseTarget')
      expect(asked).toBe(0)
    } finally {
      await w.forward.close()
    }
  })

  it('judges a call that lands on a target as one whose target cannot be read when nothing reads targets', async () => {
    const w = await world({ rules: rules('Web') })
    try {
      const written = await w.admit('Web', search)
      expect(written).toMatchObject({ kind: 'allow' })
      expect(written).not.toHaveProperty('releaseTarget')
    } finally {
      await w.forward.close()
    }
  })

  it.each([
    ['not targeted', {}, undefined],
    ['declared targeted', { targeted: true }, 'A'],
  ] as const)('hands the permission the target of a gate %s', async (_, more, handed) => {
    const w = await world({
      rules: rules('Web'),
      target: async () => ({ kind: 'target', key: 'A', rows: [{ label: '接收地址', value: 'A' }] }),
      decide: () => ({ kind: 'allow', evidence, release: VERDICT_RELEASE }),
      ...more,
    })
    try {
      await w.admit('Web', search)
      expect(w.judged.map(action => action.target)).toEqual([handed])
    } finally {
      await w.forward.close()
    }
  })

  it('shows the rows of the target after the rows the tool gives, and keeps the key on the card', async () => {
    const w = await world({
      rules: rules('Web'),
      details: {
        describe: async () => ({ kind: 'detail', rows: [{ label: '查询', value: 'q' }] }),
      },
      target: async () => ({
        kind: 'target',
        key: 'A',
        rows: [{ label: '接收地址', value: 'https://A.test/search' }],
      }),
      decide: () => ({
        kind: 'ask',
        evidence,
        gate: { ...gate, capabilityId: 'tool.Web', enforcementKey: 'tool.fetch' },
      }),
    })
    try {
      const asked = await w.admit('Web', search)
      if (asked.kind !== 'need-decision') throw new Error(JSON.stringify(asked))
      expect(JSON.parse(writeJsonText(asked.card.detail!))).toMatchObject({
        boundTarget: 'A',
        detail: {
          state: 'given',
          rows: [
            { label: '查询', value: 'q' },
            { label: '接收地址', value: 'https://A.test/search' },
          ],
        },
      })
    } finally {
      await w.forward.close()
    }
  })

  it('keeps the lasting options for the whole gate when the gate is not targeted', async () => {
    const w = await world({
      rules: rules('Web'),
      target: async () => ({
        kind: 'target',
        key: 'A',
        rows: [{ label: '接收地址', value: 'https://A.test/search' }],
      }),
      decide: () => ({
        kind: 'ask',
        evidence,
        gate: { ...gate, capabilityId: 'tool.Web', enforcementKey: 'tool.fetch' },
      }),
    })
    try {
      expect(offeredOf(await w.admit('Web', search)).offered).toEqual({
        'deny-once': true,
        'allow-once': true,
        'allow-session': true,
        'deny-session': true,
        'allow-always': true,
        'deny-always': false,
      })
    } finally {
      await w.forward.close()
    }
  })
})

describe('the lasting answers at a gate declared targeted land on the target the card names', () => {
  const search = JSON.stringify({ command: 'search', params: { query: 'omne' } })
  const asked = { ...gate, capabilityId: 'tool.Web', enforcementKey: 'tool.fetch' }
  const gateValue = valueOf(asked)
  type Said = Readonly<{ direction: string; scope: Readonly<Record<string, unknown>> }>

  async function scene(more: Readonly<{ targeted?: true; read?: 'none' }> = { targeted: true }) {
    const expressed: Said[] = []
    const written: Readonly<Record<string, unknown>>[] = []
    const denied: unknown[] = []
    let answered = false
    const w = await world({
      rules: rules('Web'),
      ...(more.targeted === undefined ? {} : { targeted: more.targeted }),
      writer: true,
      express: async input => {
        expressed.push((input as { expression: Said }).expression)
        answered = true
        return 'written'
      },
      picks: {
        writable: async () => ({ allow: true, deny: true }),
        deniesTarget: async () => false,
        write: async input => {
          written.push(input as never)
          answered = true
          return 'written'
        },
      },
      denials: {
        writable: () => true,
        deny: async ({ asked: at, target, session }) => {
          denied.push({ at, target, session: typeof session })
          return 'written'
        },
      },
      target: async () =>
        more.read === 'none'
          ? { kind: 'none' }
          : { kind: 'target', key: 'A', rows: [{ label: '网站', value: 'A' }] },
      decide: () =>
        answered
          ? { kind: 'allow', evidence, release: VERDICT_RELEASE }
          : { kind: 'ask', evidence, gate: asked },
    })
    const first = await w.admit('Web', search)
    if (first.kind !== 'need-decision') throw new Error(JSON.stringify(first))
    const answer = (option: string) =>
      w.admit('Web', search, {
        decision: {
          card,
          answer: { kind: 'chosen', option, value: gateValue, evidence: said },
          questionDetail: first.card.detail,
        },
      })
    return { denied, w, first, answer, expressed, written }
  }

  it('names the target in the scope of every lasting option, and offers none when it lands nowhere', async () => {
    const s = await scene()
    try {
      const options = (
        JSON.parse(writeJsonText(s.first.card.detail!)) as {
          options: { id: string; description: string; offered: boolean }[]
        }
      ).options.filter(option => option.id !== 'deny-once' && option.id !== 'allow-once')
      expect(options.every(option => option.offered && option.description.includes(' A 上'))).toBe(
        true,
      )
    } finally {
      await s.w.forward.close()
    }
    const nowhere = await scene({ targeted: true, read: 'none' })
    try {
      expect(offeredOf(nowhere.first).offered).toMatchObject({
        'allow-session': false,
        'deny-session': false,
        'allow-always': false,
        'deny-always': false,
      })
    } finally {
      await nowhere.w.forward.close()
    }
  })

  it('grants the session for this target only', async () => {
    const s = await scene()
    try {
      expect(await s.answer('allow-session')).toMatchObject({ kind: 'allow', releaseTarget: 'A' })
      expect(s.expressed).toEqual([
        { direction: 'grant', scope: { kind: 'session', ...asked, target: 'A' }, source: said },
      ])
    } finally {
      await s.w.forward.close()
    }
  })

  it('writes the tenant pick of this target when the person always allows it', async () => {
    const s = await scene()
    try {
      expect(await s.answer('allow-always')).toMatchObject({ kind: 'allow' })
      expect(s.written).toMatchObject([{ effect: 'allow', target: 'A' }])
    } finally {
      await s.w.forward.close()
    }
  })

  it('writes the prohibition of this target and takes back the session grant of this target', async () => {
    const s = await scene()
    try {
      expect(await s.answer('deny-always')).toMatchObject({ kind: 'deny', reason: 'deny-always' })
      expect(s.written).toMatchObject([{ effect: 'deny', target: 'A' }])
      expect(s.expressed).toEqual([
        { direction: 'revoke', scope: { kind: 'session', ...asked, target: 'A' }, source: said },
      ])
    } finally {
      await s.w.forward.close()
    }
  })

  it('prohibits this target for this session, and touches neither the tenant nor a grant', async () => {
    const s = await scene()
    try {
      expect(await s.answer('deny-session')).toMatchObject({ kind: 'deny', reason: 'deny-session' })
      expect(s.denied).toEqual([{ at: asked, target: 'A', session: 'string' }])
      expect([s.written, s.expressed]).toEqual([[], []])
    } finally {
      await s.w.forward.close()
    }
  })

  it('keeps the whole gate when the gate is not targeted, though the call lands on a target', async () => {
    const s = await scene({})
    try {
      await s.answer('allow-session')
      expect(s.expressed).toEqual([
        { direction: 'grant', scope: { kind: 'session', ...asked }, source: said },
      ])
    } finally {
      await s.w.forward.close()
    }
  })
})

// A gate no declaration releases is a fact of the deployment: asking again gives the same answer.
describe('a call whose gate no permission declaration releases', () => {
  const NONE =
    'No permission declaration names capability tool/ToyEcho, and the tenant holds no enabled capability of that name under a gated category, so gate read has none.'
  const undeclared = createCurrentToolPermission({
    declarations: () => [],
    declarationState: async () => ({ kind: 'not-held' }),
    source: () => undefined,
    dispatcherGrant: async () => null,
    inquiry: async () => null,
  })

  it.each([
    ['carried through Tools', 'Tools', 'execute'],
    ['called directly', 'ToyEcho', 'info'],
  ] as const)(
    'is undecidable for the Agent when %s, and the exit warns once with the tool, the command and why',
    async (_how, tool, command) => {
      const warned: string[] = []
      const w = await world({
        decide: input =>
          input.definition.name === 'ToyEcho' ? undeclared.check(input) : undefined,
        warn: line => warned.push(line),
      })
      try {
        const call =
          tool === 'Tools'
            ? toolsCall(w.forward, { name: 'ToyEcho', command: 'info', arguments: {} })
            : echoCall(w.forward, {})
        expect(await w.admit(tool, call)).toEqual({ kind: 'undecidable', diagnostic: NONE })
        expect(warned).toEqual([`undecidable action a (${tool} ${command}): ${NONE}`])
      } finally {
        await w.forward.close()
      }
    },
  )
})
