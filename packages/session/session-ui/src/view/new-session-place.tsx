import { FolderIcon, IconButton } from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import { standingNew } from '../model/place-actions.ts'
import { placeSaid, startOfOne } from '../model/place-memory.ts'
import type { ResourceChoice } from '../model/session-resources.ts'
import { NOT_SEVERAL } from '../model/workspace-selection.ts'
import { PlacePopover, useLastPlace, type PlacePicking } from './place-picker.tsx'
import { useOffered } from './use-offered.ts'

const LABEL = '新会话的工作区'
const NOTES = ['侧栏、快捷键和对新会话说话开的，都从这里开始']

/** Chooses where new sessions start; not there while nobody lists a place. The place is said on the row of 新建会话. */
export function NewSessionPlace({
  tenant,
  choice,
  ...picking
}: PlacePicking & Readonly<{ tenant: string; choice: ResourceChoice }>) {
  const { store, memory } = picking
  const last = useLastPlace(memory, tenant)
  const [opened, open] = useState<Readonly<{ words: string }> | null>(null)
  const kinds = [useOffered(store, tenant).kind, useOffered(store.drbs, tenant).kind]
  const offered = kinds.some(kind => kind !== 'absent')
  useEffect(
    () =>
      offered
        ? choice.show({ tenant, session: null, why: null, open: words => open({ words }) })
        : undefined,
    [choice, tenant, offered],
  )
  if (!offered) return null
  return (
    <PlacePopover
      {...picking}
      label={LABEL}
      tenant={tenant}
      session={null}
      standing={standingNew(last, store.canStartWithSeveral())}
      how="replace"
      words={opened?.words ?? ''}
      notes={NOTES}
      open={opened !== null}
      onClose={() => open(null)}
      side="bottom"
    >
      <IconButton
        label={LABEL}
        className="omne-sessions-new-place-choice"
        aria-haspopup="dialog"
        aria-expanded={opened !== null}
        onClick={() => open({ words: '' })}
      >
        <FolderIcon aria-hidden="true" />
      </IconButton>
    </PlacePopover>
  )
}

/** How the row of 新建会话 says where new sessions start, once a person used a place. */
export function useNewSessionPlace(
  { memory, store }: Pick<PlacePicking, 'memory' | 'store'>,
  tenant: string,
): ReturnType<typeof placeSaid> {
  const last = useLastPlace(memory, tenant)
  if (last === null) return null
  const { resourceName, leftOut } = store.isOneOnly() ? startOfOne(last) : {}
  if (resourceName === undefined || leftOut === undefined) return placeSaid(last)
  return { words: resourceName, hint: `${NOT_SEVERAL}：新会话只带「${resourceName}」` }
}
