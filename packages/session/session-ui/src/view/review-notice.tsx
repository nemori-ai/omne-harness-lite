import { InlineNotice } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
  isReviewTold,
  writeReviewTold,
  type PermissionModeStore,
} from '../model/permission-mode.ts'

type Props = Readonly<{
  store: PermissionModeStore
  tenant: string
  session: string
  device?: () => Storage
}>

const deviceStore = (): Storage => window.localStorage

/** Told in the first session found in this mode on this device, which is how a new session starts as shipped. */
export function ReviewNotice({ store, tenant, session, device = deviceStore }: Props) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant, session))
  const [isDue, setDue] = useState(() => !isReviewTold(device))
  const isShown = isDue && view.kind === 'read' && view.mode === 'auto_permission'
  useEffect(() => {
    if (isShown) writeReviewTold(device)
  }, [isShown, device])
  if (!isShown) return null
  return (
    <InlineNotice
      tone="neutral"
      still
      className="omne-session-opening"
      title="这段对话开着「替我审」"
      dismissLabel="知道了"
      onDismiss={() => setDue(false)}
    >
      <p>
        要你许可的动作，先由另一个模型看：像你要的就做；不像的不做，并告诉 agent
        为什么；后果大的才来问你，看不成时也来问你。它看得到你在这段对话里说过的话、这个动作和要跑的脚本。
        不想这样，在页头的「权限处理」里换，页头放不下时它在「…」里。哪几项想每次都自己定，在「资产」里把它设成「询问」。
      </p>
    </InlineNotice>
  )
}
