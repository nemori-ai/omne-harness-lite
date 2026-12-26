import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
} from './answers.ts'
import type { OpenedWork } from './ports.ts'

export type ReadTouchedFilePorts = Readonly<{
  openedWork: () => OpenedWork | undefined
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
}>

/** Answered by the session itself, which is opened for it when it is at rest. */
export async function readTouchedFile(
  ports: ReadTouchedFilePorts,
  login: LoginIdentity,
  { tenant, session, workspace, instance, path }: Body<'read-touched-file'>,
): Promise<Answer<'read-touched-file'>> {
  const admitted = await ports.admit(login, tenant, session)
  if ('outcome' in admitted) return admitted
  const read = ports.openedWork()
  if (read === undefined) return UNAVAILABLE
  const work = await readCall(() => read(admitted.access))
  if (work === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in work) return refused('read-touched-file', work.failure)
  const { touchedFiles = [], run } = work.ok
  const touched = touchedFiles.some(
    file => file.workspace === workspace && file.instance === instance && file.path === path,
  )
  return { outcome: 'succeeded', body: { touched, working: run.kind === 'active' } }
}
