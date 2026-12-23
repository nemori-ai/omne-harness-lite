import type { JsonValue } from '@omne-harness/json-text'

/** What a call says of itself, read from its arguments alone: it needs no definition, so it holds for a tool that is gone and for a call that never ran. */
export type CallDescription = Readonly<{
  /** The tool, with the command it was asked for where the call names one apart from its parameters. */
  tool: string
  /** What the call works on, as given; null where the arguments name nothing. */
  target: string | null
}>

// The first of these that is given as text names what a call works on. A pattern says more than the place it is
// looked for in, a place more than what is put there, and a name more than the number of an operation.
const TARGET_KEYS = [
  'pattern',
  'query',
  'path',
  'file_path',
  'script',
  'code',
  'url',
  'name',
  'title',
  'text',
  'instruction',
  'skill',
  'session',
  'item',
  'schedule',
  'definition',
  'event',
  'operation',
  'drb',
  'reference',
  'dispatch',
  'model',
  'batch',
  'to',
  'directory',
  'workspace',
  'app',
  'screen',
  'page',
  'part',
  'terminal',
  'tab',
  'date',
  'from',
  'id',
  'cmd',
  'command',
  'description',
  'intent',
]
/** Lists whose first member names what a call works on. */
const LISTS = ['edits', 'items', 'questions']

type ObjectValue = Extract<JsonValue, { kind: 'object' }>

const member = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined

function textOf(value: JsonValue | undefined): string | null {
  const said = value?.kind === 'array' ? value.items[0] : value
  return said?.kind === 'string' && said.value.trim() !== '' ? said.value : null
}

function targetOf(given: ObjectValue): string | null {
  for (const key of TARGET_KEYS) {
    const found = textOf(member(given, key))
    if (found !== null) return found
  }
  for (const key of LISTS) {
    const list = member(given, key)
    if (list?.kind !== 'array') continue
    const [first] = list.items
    const found = first?.kind === 'object' ? targetOf(first) : textOf(list)
    if (found !== null) return found
  }
  return null
}

/** The call a call hands on, where its parameters name a tool and give its arguments. */
function forwarded(params: ObjectValue): CallDescription | null {
  const name = textOf(member(params, 'name'))
  const given = member(params, 'arguments')
  if (name === null || given?.kind !== 'object') return null
  const command = textOf(member(params, 'command'))
  return { tool: command === null ? name : `${name} ${command}`, target: targetOf(given) }
}

export function describeCall(name: string, given: JsonValue): CallDescription {
  if (given.kind !== 'object') return { tool: name, target: null }
  const command = textOf(member(given, 'command'))
  const params = member(given, 'params')
  if (command === null || params?.kind !== 'object') {
    const others = given.entries.some(entry => entry.key !== 'command')
    const named = command !== null && others && /^[a-z][a-z_]*$/u.test(command)
    return named
      ? {
          tool: `${name} ${command}`,
          target: targetOf({ ...given, entries: given.entries.filter(e => e.key !== 'command') }),
        }
      : { tool: name, target: command ?? targetOf(given) }
  }
  const handed = forwarded(params)
  if (handed === null)
    return {
      tool: `${name} ${command}`,
      target: targetOf(params) ?? textOf(member(given, 'intent')),
    }
  const target = handed.target === null ? handed.tool : `${handed.tool} ${handed.target}`
  return { tool: `${name} ${command}`, target }
}
