import {
  decodeCommandCallText,
  selectCommandText,
  type ToolDefinition,
  type ToolInvokeRequest,
} from '@omne-harness/tool-contract'

/** The wait mode a call asks for: run_in_background, or a command that starts in the background; admission judges whether it may. */
export function askedModeOf(
  definition: ToolDefinition,
  effectiveArguments: string,
): ToolInvokeRequest['mode'] {
  if (definition.kind === 'function') return 'foreground'
  const selected = selectCommandText(
    definition.commands.map(command => command.name),
    effectiveArguments,
  )
  const declared =
    'ok' in selected ? definition.commands.find(command => command.name === selected.ok) : undefined
  if (definition.backgroundAllowed && declared?.background?.start === 'launch') return 'background'
  const call = decodeCommandCallText(definition, effectiveArguments)
  if ('failure' in call) return 'foreground'
  const flag = call.ok.params.entries.find(entry => entry.key === 'run_in_background')?.value
  return flag?.kind === 'boolean' && flag.value ? 'background' : 'foreground'
}
