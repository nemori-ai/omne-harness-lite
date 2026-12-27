import type { SessionAccess, SessionTransactionPort } from '@omne-harness/session-contract'
import { evidence, ok, operationId } from './common-journal.ts'
import { nextRun, type SqlScene } from './sql-scene.ts'

type At = Readonly<{
  access: SessionAccess<string>
  port: Pick<SessionTransactionPort<string>, 'commit' | 'readWork'>
}>

export const BATON = '[OMNE_CONTINUITY_BATON_V1]\nThe report is half done.'

/** The compaction of the active Run advised a handoff: its baton is saved, and that Run only closes from here on. */
export async function saveHandoff({ access, port }: At, name = 'handoff') {
  const { run } = ok(await port.readWork(access))
  if (run.kind !== 'active') throw new Error('an active Run is expected')
  return ok(
    await port.commit({
      access,
      command: {
        kind: 'endCompaction',
        input: {
          tenant: access.tenant,
          session: access.session,
          operation: operationId(name),
          participation: {
            execution: run.execution.execution,
            operation: `processed-${name}`,
            joint: 'processed',
            written: '99',
            handover: evidence(`processed/${name}`),
          },
          ended: {
            ending: 'handoff-advised',
            calledFor: 'budget',
            reason: 'sensor',
            baton: { text: BATON, archive: access.session, diagnostic: 'sensor' },
          },
          completion: evidence(`completion/${name}`),
        },
      },
      guards: [],
    }),
  )
}

/** The Run of a scene saves a handoff and is stopped, and the person has the next session begin: its Run, not opened yet. */
export async function nextSession(s: SqlScene, n = 2): Promise<SqlScene> {
  await saveHandoff({ access: s.sessionAccess, port: s.port }, `handoff-${n}`)
  return nextRun(s, n)
}
