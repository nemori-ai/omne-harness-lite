import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  IconButton,
  MoreIcon,
} from '@omne-harness/ui-kit'
import type { SendWay } from '../model/composer-handles.ts'

const WAYS: readonly Readonly<{ way: SendWay; action: string; label: string }>[] = [
  { way: 'send', action: 'session.send', label: '发送：交进这一轮' },
  { way: 'first', action: 'session.send-first', label: '插队：排到别的待处理之前' },
  { way: 'after', action: 'session.send-after', label: '等这一轮结束再发' },
]

/** While a run goes on: the three ways to send, each with its key, and the hard stop with what it costs. */
export function SendWays({
  canSend,
  onSend,
  onForceStop,
  keyOf,
}: {
  readonly canSend: boolean
  readonly onSend: (way: SendWay) => void
  readonly onForceStop: () => void
  readonly keyOf: (action: string) => string | null
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="更多发法" tooltipSide="top">
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {WAYS.map(({ way, action, label }) => {
          const key = keyOf(action)
          return (
            <DropdownMenuItem key={way} disabled={!canSend} onSelect={() => onSend(way)}>
              {label}
              {key === null ? null : <DropdownMenuShortcut>{key}</DropdownMenuShortcut>}
            </DropdownMenuItem>
          )
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="omne-send-ways-force" onSelect={onForceStop}>
          强制停止这一轮
          <span>{FORCE_CONSEQUENCE}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const FORCE_CONSEQUENCE = '不等调用收尾，做到一半的事可能停在半路'
