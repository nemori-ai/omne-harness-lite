import { InlineNotice } from '@omne-harness/ui-kit'
import { nameOf, placeKey, resourceOf, type PlaceMemory } from '../model/place-memory.ts'
import type { SessionDriver } from '../model/session-driver.ts'
import type { Placeless } from '../model/session-machine.ts'
import { reasonText } from '../model/workspace-selection.ts'

/** A session was not made because its place cannot be worked in: which one, why, and how to make it all the same. */
export function PlacelessNotice({
  refused,
  memory,
  tenant,
  driver,
}: {
  readonly refused: Placeless
  readonly memory: PlaceMemory
  readonly tenant: string | undefined
  readonly driver: SessionDriver
}) {
  const last = tenant === undefined ? null : memory.read(tenant).last
  const { choice, reason } = refused
  const named =
    last !== null && placeKey(resourceOf(last)) === placeKey(choice.resource) ? nameOf(last) : null
  return (
    <InlineNotice
      tone="danger"
      action={{
        label: '不选工作区建',
        onClick: () => {
          if (tenant !== undefined) memory.use(tenant, { kind: 'none' })
          driver.createSession({ ...choice, resource: null })
        },
      }}
    >
      {`没有建成会话：${named === null ? '' : `「${named}」`}${reasonText(reason)}。不选工作区时不限目录。`}
    </InlineNotice>
  )
}
