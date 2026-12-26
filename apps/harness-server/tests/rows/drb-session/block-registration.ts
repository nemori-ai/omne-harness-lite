import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  encodeInitialContextRegistration,
  workingDirectoryBindings,
  workingDirectoryDescriptor,
} from '@omne-harness/session-adapters/cordis'
import { SESSION_WORKING_DIRECTORY } from '@omne-harness/session-adapters'
import type { DeclarationChange } from '@omne-harness/session-contract'
import { evidence } from '@omne-harness/session-contract/testing'

/** The record a session log holds from where its scope registered the working directory block. */
export function blockRegistration(scope: ScopeRef) {
  const encoded = encodeInitialContextRegistration(
    {
      definition: SESSION_WORKING_DIRECTORY,
      key: workingDirectoryDescriptor.key,
      bindings: workingDirectoryBindings,
      parameters: undefined,
      declaration: workingDirectoryDescriptor,
    },
    {
      binding: ref =>
        workingDirectoryBindings.find(item => item.need.name === ref.need && item.key === ref.key),
      declaration: ref =>
        ref.key === workingDirectoryDescriptor.key ? workingDirectoryDescriptor : undefined,
    },
  )
  if ('failure' in encoded) throw new Error(encoded.failure)
  const declaration: DeclarationChange = {
    kind: 'context-registration',
    registration: evidence('registration'),
    ...encoded.ok,
  }
  return { scope: scope.ref, declaration }
}
