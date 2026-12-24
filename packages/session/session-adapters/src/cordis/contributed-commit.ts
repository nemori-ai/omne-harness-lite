import type { RegistrationChange } from '@omne-harness/runtime-context-contract'
import {
  deriveSessionOperation,
  type SessionCommand,
  type SessionId,
  type SessionRevision,
} from '@omne-harness/session-contract'
import type { DomainRef } from '@omne-harness/sql-contract'
import type { JournalCommitResult } from '../journal-commit.ts'
import { encodeContextRegistrationChange } from './context-input.ts'
import { digestOf, OWNER, SESSION_CONTRIBUTED_BLOCK } from './contributed-block.ts'
import { reminderOutcome } from './model-reminder-commit.ts'
import type { Book, ModelTellingPorts, Told } from './model-telling.ts'

/** The Session command that writes one registration change of a contributed block, on the revision it was read for. */
function contributedCommand(
  change: RegistrationChange,
  session: SessionId,
  at: SessionRevision,
): Extract<SessionCommand, { kind: 'change' }> {
  const operation = deriveSessionOperation({
    kind: 'context-step',
    session,
    scope: change.scope.ref,
    at: String(at),
    value: `registration/${change.kind}/${change.key}`,
  })
  const [binding] = change.kind === 'add' ? change.bindings : []
  const encoded = encodeContextRegistrationChange(
    { change, definition: SESSION_CONTRIBUTED_BLOCK, operation },
    { binding: () => binding, declaration: () => undefined },
  )
  // The change is made here from its key: one that cannot be encoded is a defect.
  if ('failure' in encoded) throw new Error(`the contributed block: ${encoded.failure}`)
  return {
    kind: 'change',
    input: {
      tenant: change.tenant,
      session,
      operation,
      expected: at,
      declaration: {
        kind: 'context-registration',
        registration: {
          owner: OWNER,
          record: `${change.scope.ref}/${change.key}/registration/${change.basedOn}`,
          revision: '1',
          digest: digestOf(encoded.ok),
        },
        ...encoded.ok,
      },
    },
  }
}

type Commit<B> = (
  book: B,
  domain: DomainRef,
  command: SessionCommand,
) => Promise<JournalCommitResult>

const failed = (failure: Extract<Told, { kind: 'answer' }>['value']['failure']): Told => ({
  kind: 'answer',
  value: { failure },
})

/** Writes the registration changes of contributed blocks, each its own Session commit on the revision the one before it made. */
export function createRegistering<P, B extends Book>(
  ports: Pick<ModelTellingPorts<P, B>, 'read'>,
  commit: Commit<B>,
) {
  return async (
    book: B,
    domain: DomainRef,
    changes: readonly RegistrationChange[],
    at: SessionRevision,
  ): Promise<Told> => {
    let revision: SessionRevision | undefined = at
    for (const change of changes) {
      if (revision === undefined) {
        const read = await ports.read(book, domain)
        if ('failure' in read) return failed(read.failure)
        if (read.ok === null) break
        revision = read.ok.revision
      }
      const outcome = reminderOutcome(
        await commit(book, domain, contributedCommand(change, book.session, revision)),
        'the registration of a contributed block',
      )
      if (typeof outcome !== 'string') return failed(outcome)
      if (outcome === 'changed') break
      revision = undefined
    }
    // Written or not, the step reads the session again: what is still to change is found there.
    return { kind: 'again' }
  }
}
