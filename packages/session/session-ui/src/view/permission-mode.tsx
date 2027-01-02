import {
  DropdownMenuItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { memo, useCallback, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  MODE_LABELS,
  type PermissionMode,
  type PermissionModeStore,
} from '../model/permission-mode.ts'
import {
  FOLD_RANK,
  FoldedChoice,
  HeadingChoice,
  useHeadingOpening,
  useHeadingRead,
  useSaidOnce,
} from './heading-fold.tsx'
import { sessionHeaderPermission } from '../parts.ts'
import { outcomeSentence } from '../model/notices.ts'

type Props = Readonly<{ store: PermissionModeStore; tenant: string; session: string }>

const MODES = Object.keys(MODE_LABELS) as PermissionMode[]

const modeOf = (value: string): PermissionMode | undefined => MODES.find(mode => mode === value)

/** What each mode does to the agent's actions, read before choosing: a choice that takes asks nothing more. */
const CONSEQUENCE: Readonly<Record<PermissionMode, string>> = {
  never: 'agent 要你许可的动作直接不做',
  auto_permission: '要你许可的动作先由另一个模型看：像你要的就做，后果大的才来问你',
  'bypass-permissions': 'agent 的动作直接做，只有每次都问的那些还问你',
}

const OPTIONS = MODES.map(mode => ({
  value: mode,
  label: MODE_LABELS[mode],
  detail: CONSEQUENCE[mode],
}))

/** How the session handles permissions: a quiet dropdown in the heading whose face is the mode in force. */
export function PermissionModeAction(props: Props) {
  useHeadingRead(props.store, 'mode', props.tenant, props.session)
  return <PermissionModeChoice {...props} />
}

const PermissionModeChoice = memo(function PermissionModeChoice({
  store,
  tenant,
  session,
}: Props): ReactNode {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant, session))
  const [said, say] = useState<string | null>(null)
  useSaidOnce(said, say)
  const opening = useHeadingOpening(FOLD_RANK.mode)
  if (view.kind === 'unread') return null
  if (view.kind === 'unreadable') {
    const reason = `权限处理读不到：${outcomeSentence(view.reason)}`
    return (
      <HeadingChoice
        rank={FOLD_RANK.mode}
        bar={
          <span className="omne-session-mode" {...sessionHeaderPermission.props} role="status">
            {reason}
          </span>
        }
        menu={() => <DropdownMenuItem disabled>{reason}</DropdownMenuItem>}
      />
    )
  }
  // Only a change that did not take is told; one that took shows as the dropdown's new face.
  const change = (value: string, tell: (text: string) => void) => {
    const mode = modeOf(value)
    if (mode === undefined) return
    say(null)
    void store.change(tenant, session, mode).then(text => {
      if (text !== null) tell(text)
    })
  }
  return (
    <HeadingChoice
      rank={FOLD_RANK.mode}
      bar={
        <span className="omne-session-mode" {...sessionHeaderPermission.props}>
          <Select value={view.mode} onValueChange={value => change(value, say)}>
            <SelectTrigger aria-label="权限处理" size="sm">
              <SelectValue>{MODE_LABELS[view.mode]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {MODES.map(mode => (
                <SelectItem key={mode} value={mode}>
                  <span className="omne-session-option-text">
                    {MODE_LABELS[mode]}
                    <span className="omne-session-option-detail">{CONSEQUENCE[mode]}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {said === null ? null : (
            <span className="omne-session-receipt" role="status">
              {said}
            </span>
          )}
        </span>
      }
      menu={tell => (
        <FoldedChoice
          label="权限处理"
          value={view.mode}
          shown={MODE_LABELS[view.mode]}
          options={OPTIONS}
          onPick={value => change(value, tell)}
          opened={opening}
        />
      )}
    />
  )
})
