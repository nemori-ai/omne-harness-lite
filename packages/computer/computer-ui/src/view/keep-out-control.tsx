import { KEEP_OUT_SETTING, type KeepOutAnswer } from '@omne-harness/computer-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/public-contract'
import {
  AddIcon,
  ChoiceList,
  ChoiceRow,
  CloseIcon,
  EditIcon,
  DirectorySearch,
  IconButton,
  OpenIcon,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ReadBlock,
  UndoIcon,
  type BlockRead,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useState } from 'react'
import { keepOutRead } from '../model/answers.ts'
import type { ComputerClient } from '../model/client.ts'
import {
  addable,
  changesIn,
  entriesOf,
  valueOf,
  withChange,
  without,
  type Change,
  type Entry,
} from '../model/keep-out.ts'
import { computerDenied, computerKeepOut, computerKeepOutRow } from '../parts.ts'
import { WaysOff } from './ways-off.tsx'

/** What the settings page hands the control of one setting. */
export type KeepOutSubject = Readonly<{
  title: string
  value: JsonValue | undefined
  disabled: boolean
  change: (value: JsonValue) => void
}>

type Props = Readonly<{
  client: ComputerClient
  tenant: TenantId
  subject: KeepOutSubject
  /** Where the person takes a lasting answer back. */
  openDenied: () => void
}>

function useKeepOut(client: ComputerClient, tenant: TenantId) {
  const [read, setRead] = useState<BlockRead<KeepOutAnswer>>({ kind: 'reading' })
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    let live = true
    void keepOutRead(() => client['read-keep-out']({ tenant })).then(
      answer => live && setRead(answer),
    )
    return () => {
      live = false
    }
  }, [client, tenant, asked])
  return [read, useCallback(() => setAsked(count => count + 1), []), asked] as const
}

/** The applications an agent keeps out of: who put each there, one more, and those the person answered 始终禁止 to. */
export function KeepOutControl({ client, tenant, subject, openDenied }: Props) {
  const [read, again, round] = useKeepOut(client, tenant)
  const changes = changesIn(subject.value)
  const told = read.kind === 'read' ? read.value : undefined
  const entries = entriesOf(changes, told?.given, told?.lookOnly)
  const change = (next: readonly Change[]) => subject.change(valueOf(next))
  const press = ({ key, name, by, letIn }: Entry) =>
    change(
      by === 'you' || letIn
        ? without(changes, key)
        : withChange(changes, { change: 'let-in', key, name }),
    )
  return (
    <div className="computer-keep-out" {...computerKeepOut.props}>
      {entries.length === 0 ? null : (
        <ul className="computer-keep-out-list" aria-label={subject.title}>
          {entries.map(entry => (
            <Row
              key={entry.key}
              entry={entry}
              disabled={subject.disabled}
              onPress={() => press(entry)}
            />
          ))}
        </ul>
      )}
      <ReadBlock read={read} onRetry={again}>
        {({ apps, denied }) => (
          <>
            <Adding
              apps={apps}
              entries={entries}
              disabled={subject.disabled || changes.length >= KEEP_OUT_SETTING.limit}
              onOpen={again}
              onPick={({ key, name }) =>
                change(withChange(changes, { change: 'keep-out', key, name }))
              }
            />
            {denied.length === 0 ? null : <Denied denied={denied} open={openDenied} />}
          </>
        )}
      </ReadBlock>
      <WaysOff client={client} tenant={tenant} disabled={subject.disabled} round={round} />
    </div>
  )
}

const ACTION = { remove: '移出名单', letIn: '放开', back: '放回名单' } as const
const LOOKED = { letIn: '许它动手', back: '改回只看' } as const
const SOURCE: Readonly<Record<Entry['by'], readonly [kept: string, letIn: string]>> = {
  you: ['你加的', '你加的'],
  assembly: ['装配为分工给的', '装配为分工给的，你放开了'],
  product: ['银行、券商一类，缺省只看不动', '银行、券商一类，你许它动手了'],
  unread: ['你放开了', '你放开了'],
}

function Row({
  entry,
  disabled,
  onPress,
}: Readonly<{ entry: Entry; disabled: boolean; onPress: () => void }>) {
  const { name, by, letIn } = entry
  const action = by === 'you' ? 'remove' : letIn ? 'back' : 'letIn'
  const Icon = action === 'back' ? UndoIcon : by === 'product' ? EditIcon : CloseIcon
  const label = by === 'product' ? LOOKED[letIn ? 'back' : 'letIn'] : ACTION[action]
  return (
    <li
      className="computer-keep-out-row"
      data-let-in={letIn || undefined}
      {...computerKeepOutRow.props}
    >
      <span className="computer-keep-out-text">
        <span className="computer-keep-out-name">{name}</span>
        <span className="computer-keep-out-source">{SOURCE[by][letIn ? 1 : 0]}</span>
      </span>
      <IconButton
        label={`${label}：${name}`}
        size="icon-compact"
        disabled={disabled}
        onClick={onPress}
      >
        <Icon aria-hidden="true" />
      </IconButton>
    </li>
  )
}

function Adding({
  apps,
  entries,
  disabled,
  onOpen,
  onPick,
}: Readonly<{
  apps: KeepOutAnswer['apps']
  entries: readonly Entry[]
  disabled: boolean
  onOpen: () => void
  onPick: (app: KeepOutAnswer['apps'][number]) => void
}>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const shown = addable(apps, entries, query)
  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next)
        setQuery('')
        if (next) onOpen()
      }}
    >
      <PopoverTrigger asChild>
        <IconButton label="加一个应用" size="icon-compact" disabled={disabled}>
          <AddIcon aria-hidden="true" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="start">
        <div className="computer-keep-out-adding">
          <DirectorySearch
            value={query}
            onChange={setQuery}
            label="按名字找应用"
            clearLabel="清空"
          />
          {shown.length === 0 ? (
            <p className="computer-keep-out-source">没有对得上的应用</p>
          ) : (
            <ChoiceList
              label="加哪一个"
              value={undefined}
              className="computer-keep-out-choices"
              onValueChange={key => {
                const app = shown.find(each => each.key === key)
                setOpen(false)
                if (app !== undefined) onPick(app)
              }}
            >
              {shown.map(({ key, name, running }) => (
                <ChoiceRow key={key} value={key} label={name} {...(running && { note: '开着' })} />
              ))}
            </ChoiceList>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function Denied({ denied, open }: Readonly<{ denied: KeepOutAnswer['denied']; open: () => void }>) {
  const names = denied.map(({ name, site }) => (site === undefined ? name : `${name} 里的 ${site}`))
  return (
    <div className="computer-keep-out-row" {...computerDenied.props}>
      <span className="computer-keep-out-text">
        <span className="computer-keep-out-source">你在放行卡上选过「始终禁止」，同样不碰</span>
        <span className="computer-keep-out-name">{names.join('、')}</span>
      </span>
      <IconButton label="去撤回始终禁止" size="icon-compact" onClick={open}>
        <OpenIcon aria-hidden="true" />
      </IconButton>
    </div>
  )
}
