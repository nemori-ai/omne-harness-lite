import { encodeEntry, type SessionEntry } from './entries.ts'
import { originOf, sourceOf } from './decision-support.ts'
import type { SessionOperationId } from './identity.ts'
import type { EncodedEntry } from './judgments.ts'
import type { DeclarationChange, WorkSnapshot } from './values.ts'

const DECLARED_ENTRY = {
  model: 'session.model-selected',
  loop: 'session.loop-selected',
  title: 'session.declaration-adopted',
  pinned: 'session.declaration-adopted',
  'permission-mode': 'session.mode-changed',
  'collaboration-mode': 'session.mode-changed',
  'environment-mode': 'session.mode-changed',
  'context-registration': 'session.context-registration-changed',
  'context-step-commit': 'session.recovery-input-adopted',
  'recovery-input': 'session.recovery-input-adopted',
  'permission-assignment': 'session.declaration-adopted',
  'authorization-expression': 'session.declaration-adopted',
  declaration: 'session.declaration-adopted',
} as const satisfies Record<Exclude<DeclarationChange['kind'], 'workspace'>, SessionEntry['kind']>

/** What a declaration change writes, under the context scope the session stands in now. */
export function declaredEntries(
  snapshot: WorkSnapshot,
  operation: SessionOperationId,
  declaration: Exclude<DeclarationChange, { kind: 'workspace' }>,
): EncodedEntry[] {
  const source = sourceOf(operation, 'change')
  const scope = snapshot.contextScopes?.at(-1)?.scope ?? null
  return [
    encodeEntry({ kind: DECLARED_ENTRY[declaration.kind], declaration, scope }, originOf(source)),
    ...(declaration.kind === 'environment-mode'
      ? [encodeEntry({ kind: 'session.declaration-adopted', declaration, scope }, originOf(source))]
      : []),
  ]
}
