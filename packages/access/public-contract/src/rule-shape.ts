import type { Shape } from '@omne-harness/shape'
import { LEAF_ALLOWS } from './leaf-codec.ts'
import type { LeafKind, Rule } from './rule.ts'

// A read-only projection, for printing one description of three writings. The rule keeps its own checking.
const WHOLE_NUMBERS: readonly LeafKind[] = ['positive-integer', 'count', 'page-limit']

function leafShape(kind: LeafKind): Shape {
  const says = LEAF_ALLOWS[kind]
  if (kind === 'boolean') return { kind: 'boolean', says }
  if (kind === 'null') return { kind: 'null', says }
  if (kind === 'json') return { kind: 'json', says }
  if (kind === 'parameters' || kind === 'user-message')
    return { kind: 'record', value: { kind: 'json' }, says }
  if (WHOLE_NUMBERS.includes(kind)) return { kind: 'integer', says }
  return { kind: 'text', says }
}

/** The shape a protocol rule reads as, for a description alone. */
export function shapeOfRule(rule: Rule): Shape {
  switch (rule.kind) {
    case 'literal':
      return { kind: 'literal', values: [...rule.values] }
    case 'object': {
      const fields: Record<string, { shape: Shape; optional?: true; since?: number }> = {}
      for (const [name, field] of Object.entries(rule.fields)) {
        const optional = field.optional === true
        const since = field.since
        fields[name] = {
          shape: shapeOfRule(field.rule),
          ...(optional ? { optional: true as const } : {}),
          ...(since === undefined ? {} : { since }),
        }
      }
      return { kind: 'object', fields }
    }
    case 'array':
      return {
        kind: 'array',
        item: shapeOfRule(rule.item),
        ...(rule.nonempty === true ? { nonempty: true as const } : {}),
        ...(rule.max === undefined ? {} : { max: rule.max }),
      }
    case 'one-of':
      return { kind: 'one-of', shapes: rule.rules.map(each => shapeOfRule(each)) }
    default:
      return leafShape(rule.kind)
  }
}
