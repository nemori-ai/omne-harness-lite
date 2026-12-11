import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type * as M from '@omne-harness/model-contract'
import { judgeBudget, type AssemblyResult } from '@omne-harness/request-context-contract'
import {
  adoption,
  assemble,
  basis,
  budget,
  epoch,
  fixture,
  message,
  rowWith,
  target,
  upper,
  type Ports,
  type Snapshot,
} from './fixtures.js'

const CASES = 48

function generator(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
    bool: () => next() < 0.5,
  }
}
type Gen = ReturnType<typeof generator>

function canonical(value: unknown): string {
  if (value === undefined || value === null || typeof value !== 'object')
    return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
    .join(',')}}`
}
const sha = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex')

type Materials = Readonly<{ texts: readonly string[] }>

function materials(g: Gen): Materials {
  const texts = Array.from({ length: g.int(1, 5) }, (_, i) => `t${i}-${g.int(0, 9)}`)
  return { texts }
}

function caseOf(
  m: Materials,
  meter: Readonly<{
    amount: string | ((input: unknown) => string)
    digestOf?: (input: unknown) => string
  }>,
  options: Readonly<{ profile?: Snapshot['selection']['profile'] }> = {},
) {
  const f = fixture()
  const rows = m.texts.map((t, i) => rowWith(i, message(t, String(i).padStart(22, 'a'))))
  const last = rows.length - 1
  const seen: M.AssembledContent[] = []
  const input: Snapshot = {
    ...f.input,
    history: { target, epoch, upper: upper(last) },
    selection:
      options.profile === undefined
        ? f.input.selection
        : { ...f.input.selection, profile: options.profile },
  }
  const ports: Ports = {
    ...f.ports,
    history: {
      ...f.ports.history,
      async read() {
        return { kind: 'page', page: { rows, next: null } }
      },
    },
    plan: value => {
      seen.push(value.assembled)
      return {
        ok: {
          parameters: [],
          representation: {
            kind: 'materialized',
            adoption: value.assembled.representation,
            tokenInput: { kind: 'string', value: canonical(value.assembled.messages) },
            media: [],
            requestBytes: String(Buffer.byteLength(canonical(value.assembled))),
          },
        },
      }
    },
    meter: {
      basis,
      async measure(measured) {
        const report = budget(
          typeof meter.amount === 'string' ? meter.amount : meter.amount(measured),
        )
        return {
          ok: {
            ...report,
            inputDigest:
              meter.digestOf === undefined ? report.inputDigest : meter.digestOf(measured),
          },
        }
      },
    },
  }
  return { input, ports, policies: f.policies, seen, rows }
}

function candidateOf(result: AssemblyResult) {
  if (result.kind !== 'candidate-before-extension' && result.kind !== 'candidate-fixable')
    throw new Error(`No candidate: ${result.kind}`)
  return result.candidate
}
const contentDigest = (measured: unknown) =>
  sha((measured as { representation: unknown }).representation)

describe('FR: the content of a request is a function of its stably read materials', () => {
  it('equal materials give equal content under different meters', async () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const m = materials(generator(seed))
      const a = caseOf(m, { amount: '1' })
      const b = caseOf(m, { amount: '7' })
      const first = candidateOf(await assemble(a.input, a.ports, a.policies))
      const second = candidateOf(await assemble(b.input, b.ports, b.policies))
      expect(canonical(second.assembled), `seed ${seed}`).toBe(canonical(first.assembled))
      expect(second.verdict.report).not.toEqual(first.verdict.report)
    }
  })

  it('the recorded input digest changes with every change of content', async () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const g = generator(seed)
      const m = materials(g)
      const changed: Materials = g.pick([
        { ...m, texts: [...m.texts.slice(0, -1), `${m.texts.at(-1) ?? ''}x`] },
        { ...m, texts: [...m.texts, 'appended'] },
      ])
      const run = async (value: Materials) => {
        const c = caseOf(value, { amount: '1', digestOf: contentDigest })
        return candidateOf(await assemble(c.input, c.ports, c.policies))
      }
      const [base, again, other] = [await run(m), await run(m), await run(changed)]
      expect(again.coverage.budget.inputDigest).toBe(base.coverage.budget.inputDigest)
      expect(canonical(other.assembled)).not.toBe(canonical(base.assembled))
      expect(other.coverage.budget.inputDigest, `seed ${seed}`).not.toBe(
        base.coverage.budget.inputDigest,
      )
    }
  })
})

describe('CF: capacity outcomes are closed and visible', () => {
  const check = (
    metric: string,
    amount: string,
    limit: string,
    estimate: string | null,
  ): M.BudgetCheck =>
    ({
      supplier: adoption,
      metric,
      subject: 'request',
      measurement:
        estimate === null
          ? { kind: 'exact', amount, method: adoption }
          : {
              kind: 'estimate',
              amount,
              margin: estimate,
              method: adoption,
              marginSource: adoption,
            },
      limit,
      constraint: {
        profile: adoption,
        upstream: { kind: 'finite', amount: limit, source: adoption },
      },
    }) as M.BudgetCheck
  const up = (c: M.BudgetCheck) =>
    BigInt(c.measurement.amount) +
    BigInt(c.measurement.kind === 'estimate' ? c.measurement.margin : '0')

  it('judgeBudget never lets a request over a limit or the trigger fit', () => {
    for (let seed = 1; seed <= CASES * 4; seed++) {
      const g = generator(seed)
      const window = g.int(10, 200)
      const output = g.int(0, window - 1)
      const percent = g.int(1, 100)
      const headroom = g.bool() ? g.int(0, 9) : null
      // The meter judges the input of a whole request against the window.
      const limit = window
      const checks = [
        check(
          'input-tokens',
          String(g.int(0, window)),
          String(limit),
          g.bool() ? String(g.int(0, 9)) : null,
        ),
        check('request-bytes', String(g.int(0, 300)), String(g.int(1, 300)), null),
      ]
      const fixedChecks = [check('input-tokens', String(g.int(0, window)), String(limit), null)]
      const report = { ...budget(), checks }
      const verdict = judgeBudget({
        whole: report,
        fixedPart: { ...budget(), checks: fixedChecks },
        context: {
          window: { provided: String(window), upstream: [] },
          input: null,
          output: { provided: String(output), upstream: [] },
          compactionTriggerPercent: String(percent),
        },
        limits: [],
        policy: {
          triggerPercent: null,
          headroomTokens: headroom === null ? null : String(headroom),
          reloadPercent: null,
        },
      })
      // Only the ratio and an explicit headroom set the trigger; the output limit plays no part.
      const trigger = Math.floor((window * percent) / 100) - (headroom ?? 0)
      const fixedOver = fixedChecks.some(c => up(c) > BigInt(c.limit))
      const over = checks.some(c => up(c) > BigInt(c.limit))
      const input = up(checks[0] as M.BudgetCheck)
      expect(verdict.kind === 'fixed-part-over-limit', `seed ${seed}`).toBe(fixedOver)
      if (verdict.kind === 'fits' || verdict.kind === 'limit-unknown') {
        expect(over, `seed ${seed}`).toBe(false)
        expect(input <= BigInt(trigger), `seed ${seed}`).toBe(true)
      }
      if (!fixedOver && (over || input > BigInt(trigger)))
        expect(verdict.kind, `seed ${seed}`).toBe('needs-compaction')
    }
  })

  it('compacts a long-output model only once the input reaches the ratio of its window', () => {
    // minimax-m4: a 1M window and a 524,288 output; the release ratio is 95%.
    const verdict = (amount: string) =>
      judgeBudget({
        whole: { ...budget(), checks: [check('input-tokens', amount, '1000000', null)] },
        fixedPart: { ...budget(), checks: [] },
        context: {
          window: { provided: '1000000', upstream: [] },
          input: null,
          output: { provided: '524288', upstream: [] },
          compactionTriggerPercent: '95',
        },
        limits: [],
        policy: { triggerPercent: null, headroomTokens: null, reloadPercent: null },
      }).kind
    expect(verdict('476000')).toBe('fits')
    expect(verdict('950000')).toBe('fits')
    expect(verdict('950001')).toBe('needs-compaction')
  })

  it('a request that does not fit is never a shortened candidate, and plans at most once', async () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const g = generator(seed)
      const m = materials(g)
      const amount = g.pick(['1', '900', '1001'])
      const c = caseOf(m, { amount })
      const entered = g.bool()
      const input: Snapshot = entered
        ? {
            ...c.input,
            previous: {
              candidate: c.input.identity.candidate,
              enteredCompaction: true,
            },
          }
        : c.input
      const result = await assemble(input, c.ports, c.policies)
      if (result.kind === 'candidate-before-extension' || result.kind === 'candidate-fixable') {
        expect(amount, `seed ${seed}`).toBe('1')
        const ids = result.candidate.assembled.messages.map(x => x.id)
        for (const r of c.rows) expect(ids, `seed ${seed}`).toContain(r.message.id)
      } else if (amount === '1') {
        throw new Error(`seed ${seed}: a fitting request did not give a candidate: ${result.kind}`)
      } else if (amount === '1001') {
        expect(result, `seed ${seed}`).toMatchObject({
          kind: 'cannot-fit',
          reason: 'fixed-part-over-limit',
        })
      } else {
        expect(result.kind, `seed ${seed}`).toBe(entered ? 'cannot-fit' : 'needs-compaction')
      }
    }
  })
})

describe('RA: every Model input takes the representation the profile fixes', () => {
  it('assemble gives rules.plan the profile representation', async () => {
    const base = fixture().input.selection.profile
    for (let seed = 1; seed <= CASES / 4; seed++) {
      const g = generator(seed)
      const representation = { ...adoption, name: `rep-${g.int(0, 999)}`, digest: `d${seed}` }
      const profile = { ...base, definition: { ...base.definition, representation } }
      const fits = caseOf(materials(g), { amount: '1' }, { profile })
      candidateOf(await assemble(fits.input, fits.ports, fits.policies))
      const whole = (measured: unknown) => {
        const tokens = (measured as { representation: { tokenInput: { value: string } } })
          .representation.tokenInput.value
        return (JSON.parse(tokens) as unknown[]).length >= 2 ? '900' : '1'
      }
      const over = caseOf({ texts: ['first', `second ${seed}`] }, { amount: whole }, { profile })
      expect((await assemble(over.input, over.ports, over.policies)).kind).toBe('needs-compaction')
      const seen = [...fits.seen, ...over.seen]
      expect(seen.length).toBeGreaterThanOrEqual(2)
      for (const assembled of seen)
        expect(assembled.representation, `seed ${seed}`).toEqual(representation)
    }
  })
})
