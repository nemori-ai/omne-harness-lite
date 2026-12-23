import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readJsonText } from '@omne-harness/json-text'
import { misfit, shapeProblem, describe as shapeText } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { ruleCodec, type Codec } from '../src/rule-codec.ts'
import { shapeOfRule } from '../src/rule-shape.ts'
import type { Rule } from '../src/rule.ts'

// Reading an arbitrary rule, not a literal one: the generic form instantiates past what tsc will follow.
const codecOf = ruleCodec as unknown as (rule: Rule) => Codec<unknown>

const ROOT = join(import.meta.dirname, '../../../..')
const LIMITS = {
  maxBytes: 1_048_576,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 512,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}

/** Every rule of every protocol contract in the repository, named by where it came from. */
function everyRule(): readonly (readonly [string, Rule])[] {
  const found: (readonly [string, Rule])[] = []
  for (const group of readdirSync(join(ROOT, 'packages'))) {
    const groupDir = join(ROOT, 'packages', group)
    let members: string[] = []
    try {
      members = readdirSync(groupDir)
    } catch {
      continue
    }
    for (const member of members) {
      const dir = join(groupDir, member, 'contract')
      let files: string[] = []
      try {
        files = readdirSync(dir).filter(name => name.endsWith('.json'))
      } catch {
        continue
      }
      for (const file of files) {
        const read: unknown = JSON.parse(readFileSync(join(dir, file), 'utf8'))
        walk(read, `${group}/${member}/${file}`, found)
      }
    }
  }
  return found
}

function walk(value: unknown, at: string, found: (readonly [string, Rule])[]): void {
  if (typeof value !== 'object' || value === null) return
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) walk(item, `${at}[${String(index)}]`, found)
    return
  }
  const record = value as Record<string, unknown>
  if (typeof record['kind'] === 'string' && 'rule' in record === false && isRule(record))
    found.push([at, record as unknown as Rule])
  for (const [key, each] of Object.entries(record)) walk(each, `${at}/${key}`, found)
}

const KINDS = new Set([
  'text',
  'string',
  'boolean',
  'null',
  'account',
  'organization',
  'login',
  'tenant',
  'instant',
  'plain-date',
  'session',
  'page-bytes',
  'bytes',
  'revision',
  'positive-integer',
  'count',
  'page-limit',
  'parameters',
  'json',
  'user-message',
  'literal',
  'object',
  'array',
  'one-of',
])

const isRule = (value: Record<string, unknown>): boolean => KINDS.has(value['kind'] as string)

/** A value the rule's own checker takes, built from the rule itself. */
function valueFor(rule: Rule): unknown {
  switch (rule.kind) {
    case 'literal':
      return rule.values[0]
    case 'object': {
      const made: Record<string, unknown> = {}
      for (const [name, field] of Object.entries(rule.fields))
        if (field.optional !== true) made[name] = valueFor(field.rule)
      return made
    }
    case 'array':
      return rule.nonempty === true ? [valueFor(rule.item)] : []
    case 'one-of':
      return rule.rules[0] === undefined ? null : valueFor(rule.rules[0])
    case 'boolean':
      return true
    case 'null':
      return null
    case 'json':
      return { any: 'thing' }
    case 'parameters':
    case 'user-message':
      return { role: 'user' }
    case 'positive-integer':
    case 'page-limit':
      return 1
    case 'count':
      return 0
    case 'session':
      return 'a'.repeat(64)
    case 'instant':
      return '2026-12-15T00:00:00Z'
    case 'plain-date':
      return '2026-12-15'
    case 'tenant':
      return JSON.stringify({ organization: 'org_x', account: 'acc_x' })
    case 'revision':
    case 'page-bytes':
      return '1'
    case 'bytes':
      return 'AAAA'
    default:
      return 'some text'
  }
}

const rules = everyRule()

it('the repository has protocol rules to project, and each projects to a shape', () => {
  expect(rules.length).toBeGreaterThan(200)
  const kinds = new Set(rules.map(([, rule]) => rule.kind))
  for (const [at, rule] of rules) expect(shapeProblem(shapeOfRule(rule)), at).toBeNull()
  console.log(`projected ${String(rules.length)} rules of ${String(kinds.size)} kinds`)
})

it('what the rule takes, the shape takes too', () => {
  let checked = 0
  for (const [at, rule] of rules) {
    const value = valueFor(rule)
    const written = readJsonText(JSON.stringify(value) ?? 'null', LIMITS)
    if (written.kind !== 'ok') continue
    // A literal stands alone here, where a value of a later revision has nothing to be left out of.
    const alone = rule.kind === 'literal' ? { kind: rule.kind, values: rule.values } : rule
    const read = codecOf(alone).read(written.value, LIMITS, 1)
    if (!read.ok) continue
    checked += 1
    expect(
      misfit(shapeOfRule(rule), value),
      `${at}: ${JSON.stringify(value).slice(0, 80)}`,
    ).toBeNull()
  }
  console.log(`${String(checked)} values the rule took, the shape took as well`)
  expect(checked).toBeGreaterThan(100)
})

it('a projected rule prints as a type declaration an author can read', () => {
  const rule: Rule = {
    kind: 'object',
    fields: {
      tenant: { rule: { kind: 'tenant' } },
      limit: { rule: { kind: 'page-limit' } },
      after: { rule: { kind: 'one-of', rules: [{ kind: 'page-bytes' }, { kind: 'null' }] } },
    },
  }
  const printed = shapeText(shapeOfRule(rule), { depth: 3 }).join('\n')
  expect(printed).toContain('tenant: text')
  expect(printed).toContain('limit: whole number')
  expect(printed).toContain('after: text | null')
})
