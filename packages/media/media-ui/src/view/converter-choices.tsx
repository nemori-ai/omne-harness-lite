import type { JsonValue } from '@omne-harness/json-text'
import {
  InlineNotice,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StateWord,
} from '@omne-harness/ui-kit'
import { useEffect, useState, useSyncExternalStore, type JSX } from 'react'
import {
  choicesOf,
  namesIn,
  withName,
  type ConverterRow,
  type KindChoice,
} from '../model/converter-choices.ts'
import { mediaConverters } from '../parts.ts'

type Waiting = Readonly<{ kind: 'reading' }> | Readonly<{ kind: 'unreadable' }>
type Listed =
  | Waiting
  | Readonly<{
      kind: 'read'
      entries: readonly Readonly<{ row: ConverterRow }>[]
      partial: boolean
    }>
type Snapshot = Waiting | Readonly<{ kind: 'read'; assets: Listed }>
type ListView = Readonly<{
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => Snapshot
  close: () => void
}>
/** What this control reads of the converters a tenant sees: the shape it needs of the asset governance port. */
export type ConverterList = Readonly<{ open: (tenantText: string, category: string) => ListView }>

/** What the settings page hands the control of one setting. */
export type ConverterChoicesSubject = Readonly<{
  title: string
  value: JsonValue | undefined
  disabled: boolean
  change: (value: JsonValue) => void
}>

const READING: Waiting = { kind: 'reading' }
const idle: ListView = {
  subscribe: () => () => undefined,
  getSnapshot: () => READING,
  close: () => {},
}

const KINDS: Readonly<Record<string, string>> = {
  voice: '语音',
  video: '视频',
  image: '图片',
  file: '文件',
  'application-pdf': 'PDF',
}
const kindText = (kind: string) => KINDS[kind] ?? kind.replaceAll('-', '/')
// No name of a converter is empty, so this value of the select is never one.
const OFFICIAL = '-'
const officialText = (choice: KindChoice) => (choice.official ? '官方的' : '没有官方的，不转')

function KindRow({
  choice,
  disabled,
  pick,
}: Readonly<{
  choice: KindChoice
  disabled: boolean
  pick: (name: string | undefined) => void
}>): JSX.Element {
  const { kind, chosen, own, broken } = choice
  return (
    <li className="omne-media-converters-row">
      <span className="omne-media-converters-kind">{kindText(kind)}</span>
      <Select
        value={chosen ?? OFFICIAL}
        disabled={disabled}
        onValueChange={name => pick(name === OFFICIAL ? undefined : name)}
      >
        <SelectTrigger size="sm" aria-label={`${kindText(kind)}用哪一份转换件`}>
          <SelectValue>{chosen ?? officialText(choice)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={OFFICIAL}>{officialText(choice)}</SelectItem>
          {own.map(({ name, enabled }) => (
            <SelectItem key={name} value={name} disabled={!enabled}>
              {name}
              {!enabled && <StateWord state="unavailable" />}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {broken && (
        <InlineNotice tone="caution">
          <p>「{chosen}」不在、停用了，或管的不是这种媒体，现在转不了。换一份，或选回官方的。</p>
        </InlineNotice>
      )}
    </li>
  )
}

/** Which converter each kind of medium goes through: the official one, or one of the tenant's own by name. */
export function ConverterChoices({
  port,
  tenant,
  category,
  subject,
}: Readonly<{
  port: ConverterList
  tenant: string
  category: string
  subject: ConverterChoicesSubject
}>): JSX.Element {
  const [view, setView] = useState<ListView>(idle)
  useEffect(() => {
    const opened = port.open(tenant, category)
    setView(opened)
    return opened.close
  }, [port, tenant, category])
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const listed = snapshot.kind === 'read' ? snapshot.assets : snapshot
  if (listed.kind === 'reading') return <LoadingState label="正在读取转换件……" />
  if (listed.kind === 'unreadable')
    return (
      <InlineNotice tone="caution">
        <p>转换件列表暂时读不出，原来点的名还在。</p>
      </InlineNotice>
    )
  const names = namesIn(subject.value)
  const rows = listed.entries.map(entry => entry.row)
  return (
    <ul className="omne-media-converters" aria-label={subject.title} {...mediaConverters.props}>
      {choicesOf(rows, names, listed.partial).map(choice => (
        <KindRow
          key={choice.kind}
          choice={choice}
          disabled={subject.disabled}
          pick={name => subject.change(withName(names, choice.kind, name))}
        />
      ))}
    </ul>
  )
}
