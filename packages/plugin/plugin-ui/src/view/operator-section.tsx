import type { OperatorRowView } from '@omne-harness/plugin-protocol'
import {
  Button,
  DisclosureContent,
  DisclosureTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FactList,
  FactRow,
  formatBytes,
  IconButton,
  ImpactPanel,
  MoreIcon,
} from '@omne-harness/ui-kit'
import { useEffect, useId, useState, type JSX } from 'react'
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

const NAME_ENDS = '：'
/** Its title up to the first full-width colon is what it is called; the rest says what it does. */
const nameText = ({ title }: OperatorRowView): string => title.split(NAME_ENDS, 1)[0] ?? title
const doesText = ({ title }: OperatorRowView): string =>
  title.includes(NAME_ENDS) ? title.slice(title.indexOf(NAME_ENDS) + 1) : ''

const RUNS = {
  added: {
    yes: '在运行。',
    no: '装上了，但没在运行，原因在「详情」里。',
    untold: '装上了；这一次读不到它在不在运行。',
  },
  other: {
    yes: '在运行。装着的是服务端自己配置的一份，要换或撤下，在服务端改。',
    no: '没在运行，原因在「详情」里。装着的是服务端自己配置的一份，在服务端改。',
    untold: '装着的是服务端自己配置的一份；这一次读不到它在不在运行。',
  },
} as const

const ABSENT = {
  consent: '还没装。靠它的工具和服务，装上才用得了。',
  operator: '还没装。在服务端那台机器上运行 harness-server external add 装上它。',
} as const

const standsText = (row: OperatorRowView, here: 'consent' | 'operator'): string =>
  row.state === 'absent' ? ABSENT[here] : RUNS[row.state][row.running ?? 'untold']

type Asking = Readonly<{ row: OperatorRowView; to: 'add' | 'remove' }>

/** One trusted part: whether what needs it works, in a line; what it is made of stays under 详情. */
function OperatorRow({
  row,
  here,
  ask,
}: Readonly<{
  row: OperatorRowView
  here: 'consent' | 'operator'
  ask: (asking: Asking) => void
}>): JSX.Element {
  const [open, setOpen] = useState(false)
  const region = useId()
  const does = doesText(row)
  return (
    <section
      className="plugin-view-operator"
      data-operator-row={row.id}
      aria-label={`受信部分：${nameText(row)}`}
    >
      <h3 className="plugin-view-operator-title">受信部分：{nameText(row)}</h3>
      <p className="plugin-view-description plugin-view-operator-stands">{standsText(row, here)}</p>
      <div className="plugin-view-operator-actions">
        <DisclosureTrigger
          open={open}
          controls={region}
          onToggle={() => setOpen(!open)}
          size="compact"
        >
          详情
        </DisclosureTrigger>
        {here === 'consent' && row.state === 'absent' && (
          <Button onClick={() => ask({ row, to: 'add' })}>同意并装上</Button>
        )}
        {here === 'consent' && row.state === 'added' && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={`「${nameText(row)}」的更多`}>
                <MoreIcon aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => ask({ row, to: 'remove' })}>撤下…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div id={region} className="plugin-view-operator-detail">
        <DisclosureContent open={open}>
          {does !== '' && <p className="plugin-view-description">{does}</p>}
          <FactList>
            {row.running === 'no' && row.detail !== null && (
              <FactRow term="没在运行的原因">{row.detail}</FactRow>
            )}
            <FactRow term="名字">{row.id}</FactRow>
            <FactRow term="要用宿主的服务">
              {row.requires.length === 0 ? '不用' : row.requires.join('、')}
            </FactRow>
            <FactRow term="这份插件带的">
              {row.files} 个文件，共 {formatBytes(row.bytes)}；指纹 <code>{pinText(row.pin)}</code>
            </FactRow>
          </FactList>
        </DisclosureContent>
      </div>
    </section>
  )
}

/** It runs with the services of the host, so it is added only once the person agrees, with its services and pin in front of them. */
export function OperatorSection({
  face,
  name,
  onChanged,
}: Readonly<{
  face: OperatorRowsFace | undefined
  name: string
  onChanged: () => void
}>): JSX.Element | null {
  const { read, reread } = useOperatorRows(face, name)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const ask = (next: Asking): void => {
    setError(undefined)
    setAsking(next)
    setOpen(true)
  }
  if (face === undefined || read.kind === 'reading') return null
  if (read.kind === 'read' && read.rows.length === 0) return null
  return (
    <>
      {read.kind === 'unavailable' ? (
        <p className="plugin-view-hint">这一次读不到它的受信部分。</p>
      ) : (
        read.rows.map(row => <OperatorRow key={row.id} row={row} here={read.here} ask={ask} />)
      )}
      <ImpactPanel
        open={open}
        onOpenChange={setOpen}
        title={
          asking?.to === 'remove'
            ? `撤下「${nameText(asking.row)}」`
            : `同意装上「${asking === null ? '' : nameText(asking.row)}」`
        }
        affected={
          asking === null ? null : asking.to === 'add' ? (
            <p>
              {doesText(asking.row) === '' ? '' : `${doesText(asking.row)}。`}它会在服务端里运行（
              {asking.row.id}，指纹 <code>{pinText(asking.row.pin)}</code>），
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
          if (asking === null) return
          setPending(true)
          const done =
            asking.to === 'add' ? face.add(name, asking.row.id) : face.remove(name, asking.row.id)
          void done.then(changed => {
            setPending(false)
            if (changed.kind === 'done') {
              setOpen(false)
              reread()
              onChanged()
            } else if (changed.kind === 'unknown')
              setError('不知道改成了没有。看一眼这一节的状态再决定；再点一次是安全的。')
            else setError(changed.detail)
          })
        }}
      />
    </>
  )
}
