import { originalContent } from './before-intake.ts'
import type { SessionOperationId } from './identity.ts'
import {
  canonicalInitializationValue,
  creationInput,
  tenantText,
  withoutRead,
} from './initialization-plan.ts'
import type { Mention } from './mentions.ts'
import { digestOf } from './operations.ts'
import type { SessionCommand } from './ports.ts'
import type { DeclarationChange, RoutedInput } from './values.ts'

/** A replay is compared by what its sender brought: the facts an intake adds and what a check read are not part of it. */
function asBrought(input: Record<string, unknown>): Record<string, unknown> {
  const out = { ...input }
  for (const key of ['value', 'urgent']) {
    const routed = out[key] as Partial<Extract<RoutedInput, { kind: 'ordinary' }>> | undefined
    if (routed?.kind === 'ordinary' && Array.isArray(routed.message?.blocks)) {
      const { mentions: _mentions, ...brought } = routed
      out[key] = { ...brought, message: originalContent(routed.message) }
    }
  }
  // What the interface sent along may be left out of the same words sent again: it is not what the person sent.
  const { mentions } = out as { mentions?: readonly Mention[] }
  if (mentions !== undefined) out['mentions'] = mentions.filter(({ by }) => by === 'person')
  if ((out['mentions'] as readonly unknown[] | undefined)?.length === 0) delete out['mentions']
  const { declaration } = out as { declaration?: DeclarationChange }
  if (declaration?.kind === 'workspace') out['declaration'] = withoutRead(declaration)
  return out
}

export function commandDigest(command: SessionCommand): string {
  const { operation: _operation, ...given } = command.input as Record<string, unknown> & {
    operation: SessionOperationId
  }
  const rest = asBrought(given)
  const input =
    command.kind === 'create'
      ? {
          ...rest,
          tenant: tenantText(command.input.tenant),
          creation: creationInput(command.input.creation),
        }
      : command.kind === 'completeInitialization'
        ? { ...rest, tenant: tenantText(command.input.tenant) }
        : rest
  return digestOf({
    kind: command.kind,
    input:
      command.kind === 'create' || command.kind === 'completeInitialization'
        ? canonicalInitializationValue(input)
        : input,
  })
}
