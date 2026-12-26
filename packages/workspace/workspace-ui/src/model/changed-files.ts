import { readTenantText } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import type { AttachedReader, FileMention } from '../ports.ts'
import { mentionedFile } from './file-identity.ts'
import type { FreshMarks } from './fresh-marks.ts'

/** The files others changed where a session works, that the person has not looked at: the latest first. */
export type ChangedFiles = Readonly<{
  recent: (
    at: Readonly<{ tenant: string; session: string }>,
  ) => readonly Pick<FileMention, 'source' | 'identity'>[]
}>

const MOST = 32

export const changedFiles = (
  attached: Reader<AttachedReader>,
  fresh: Pick<FreshMarks, 'of'>,
): ChangedFiles => ({
  recent({ tenant: scope, session }) {
    const tenant = readTenantText(scope)
    const now = attached.get()?.read(scope, session)
    if (tenant === undefined || now?.kind !== 'attached') return []
    return now.places
      .flatMap(({ workspace, instance, name }) => {
        const at = { tenant, workspace, instance }
        return [...fresh.of(at)]
          .toSorted(([, one], [, other]) => other.position - one.position)
          .slice(0, MOST)
          .map(([path]) => mentionedFile({ at, path }, name))
      })
      .map(({ source, identity }) => ({ source, identity }))
      .slice(0, MOST)
  },
})
