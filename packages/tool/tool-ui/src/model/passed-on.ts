/** The tool that finds and calls the others. */
const TOOLS = 'Tools'

const isMap = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const handed = (command: unknown, args: unknown): unknown =>
  typeof command === 'string' && command !== '' ? { command, params: args ?? {} } : (args ?? null)

/** What one call of a tool passes on to another: for whom, with what, and the blocks of its result that are its own. */
export type PassedOn = Readonly<{
  name: string
  arguments: unknown
  notItsBlock: (block: string | undefined) => boolean
}>

const ownOfTools = (block: string | undefined): boolean => block?.startsWith(`${TOOLS}.`) === true

/** The call a `Tools` execute passes on; null for any other call, and while it does not say for whom yet. A field written beside `params` counts as one in it, as the tool itself reads it. */
export function passedOnCall(name: string, args: unknown): PassedOn | null {
  if (name !== TOOLS || !isMap(args) || args['command'] !== 'execute') return null
  const { command: _command, params: inside = {}, ...beside } = args
  if (!isMap(inside)) return null
  const params: Readonly<Record<string, unknown>> = { ...beside, ...inside }
  const target = params['name']
  return typeof target === 'string' && target !== ''
    ? {
        name: target,
        arguments: handed(params['command'], params['arguments']),
        notItsBlock: ownOfTools,
      }
    : null
}
