import type { OperatorRowView } from '@omne-harness/plugin-protocol'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  formatBytes,
  IconButton,
  ImpactPanel,
  LoadingState,
  MoreIcon,
} from '@omne-harness/ui-kit'
import { useEffect, useState, type JSX } from 'react'
import type { OperatorRowsFace, OperatorRowsRead } from './operator-rows.ts'

type Read = OperatorRowsRead | Readonly<{ kind: 'reading' }>

export function useOperatorRows(face: OperatorRowsFace | undefined, name: string) {
  const [read, setRead] = useState<Read>({ kind: 'reading' })
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (face === undefined) {
      setRead({ kind: 'unavailable' })
      return undefined
    }
    let live = true
    void face.describe(name).then(next => {
      if (live) setRead(next)
    })
    return () => {
      live = false
    }
  }, [face, name, turn])
  return { read, reread: () => setTurn(next => next + 1) }
}

const pinText = (pin: string): string => pin.replace(/^sha256:/u, '').slice(0, 12)
const needsText = (row: OperatorRowView): string =>
  row.requires.length === 0 ? '不用宿主的服务' : `要用宿主的服务：${row.requires.join('、')}`

function stateText(row: OperatorRowView): string {
  if (row.state === 'absent') return '没装。'
  if (row.state === 'other') return '这台服务端已有一份同名的，是从别处装的；这一份没有装。'
  if (row.running === 'yes') return '已装上，在运行。'
  if (row.running === 'no')
    return `已装上，没在运行${row.detail === null ? '' : `：${row.detail}`}。`
  return '已装上。'
}

type Asking = Readonly<{ row: OperatorRowView; to: 'add' | 'remove' }>

/** It runs with the services of the host, so it is added only once the person agrees, with its services and pin in front of them. */
export function OperatorSection({
  face,
  name,
}: Readonly<{ face: OperatorRowsFace | undefined; name: string }>): JSX.Element | null {
  const { read, reread } = useOperatorRows(face, name)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  if (read.kind === 'read' && read.rows.length === 0) return null
  if (read.kind === 'unavailable' && face === undefined) return null
  const consent = read.kind === 'read' && read.here === 'consent'
  return (
    <>
      <h3 className="plugin-view-section">它带的受信部分</h3>
      {read.kind === 'reading' ? (
        <LoadingState label="正在读取它带的受信部分……" />
      ) : read.kind === 'unavailable' ? (
        <p className="plugin-view-hint">这一次读不到它带的受信部分。</p>
      ) : (
        <>
          <p className="plugin-view-hint">
            {consent
              ? '受信部分在服务端里运行，能用宿主的服务，所以要你同意才装。装上马上生效，服务端重启后也在。'
              : '这台服务端的受信部分由运维者装：在服务端那台机器上运行 harness-server external add。'}
          </p>
          <ul className="plugin-view-list" aria-label="它带的受信部分">
            {read.rows.map(row => (
              <li key={row.id} className="plugin-view-description" data-operator-row={row.id}>
                <p>
                  <strong>{row.title}</strong>（{row.id}）
                </p>
                <p className="plugin-view-hint">
                  {needsText(row)}；{row.files} 个文件，共 {formatBytes(row.bytes)}；指纹{' '}
                  <code>{pinText(row.pin)}</code>
                </p>
                <p>{stateText(row)}</p>
                {consent && row.state === 'absent' && (
                  <Button onClick={() => setAsking({ row, to: 'add' })}>同意并装上</Button>
                )}
                {consent && row.state === 'added' && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton label={`「${row.title}」的更多`}>
                        <MoreIcon aria-hidden="true" />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuItem onSelect={() => setAsking({ row, to: 'remove' })}>
                        撤下…
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <ImpactPanel
        open={asking !== null}
        onOpenChange={open => {
          if (!open) {
            setAsking(null)
            setError(undefined)
          }
        }}
        title={
          asking?.to === 'remove'
            ? `撤下「${asking.row.title}」`
            : `同意装上「${asking?.row.title ?? ''}」`
        }
        affected={
          asking === null ? null : asking.to === 'add' ? (
            <p>
              它会在服务端里运行（{asking.row.id}，指纹 <code>{pinText(asking.row.pin)}</code>），
              {needsText(asking.row)}。装上马上生效，服务端重启后也在。
            </p>
          ) : (
            <p>它马上停下，服务端重启后也不再装；用到它的工具随之不可用。</p>
          )
        }
        kept={
          asking?.to === 'remove'
            ? '这份插件本身、它存的东西，以及受信部分自己存下的数据。'
            : undefined
        }
        confirmLabel={asking?.to === 'remove' ? '撤下' : '同意并装上'}
        cancelLabel="不了"
        tone={asking?.to === 'remove' ? 'danger' : 'default'}
        pending={pending}
        error={error}
        onConfirm={() => {
          if (asking === null || face === undefined) return
          setPending(true)
          const done =
            asking.to === 'add' ? face.add(name, asking.row.id) : face.remove(name, asking.row.id)
          void done.then(changed => {
            setPending(false)
            if (changed.kind === 'done') {
              setAsking(null)
              reread()
            } else if (changed.kind === 'unknown')
              setError('不知道改成了没有。看一眼这一节的状态再决定；再点一次是安全的。')
            else setError(changed.detail)
          })
        }}
      />
    </>
  )
}
