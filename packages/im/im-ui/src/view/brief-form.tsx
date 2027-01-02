import type { ImBriefView, ImFoundView } from '@omne-harness/im-protocol'
import {
  Button,
  ChoiceList,
  ChoiceRow,
  Field,
  IconButton,
  InlineNotice,
  Input,
  LoadingIndicator,
  SearchIcon,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  Switch,
  Textarea,
  fieldHintId,
} from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'
import type { BriefWritten, ImDriver, NotWritten } from '../model/im-driver.ts'
import type { WorkspaceChoice } from '../model/lent.ts'
import type { LookWritten } from '../model/looks.ts'
import { madeThereText, notWrittenText, placeOf } from '../model/words.ts'
import { imBriefForm } from '../parts.ts'
import { LooksField, type Services } from './look-form.tsx'

/** The workspaces to pick from, as they were read last. */
export type PickedFrom = Readonly<{
  choices: readonly WorkspaceChoice[]
  isUnread: boolean
  look: () => void
}>
type Whom = Pick<ImBriefView, 'kind' | 'whom' | 'name'>
export type BriefFormProps = Readonly<{
  driver: ImDriver
  /** The one that is changed; null: a new one. */
  brief: ImBriefView | null
  account: string
  most: number
  workspaces: PickedFrom
  services: Services
  onDone: () => void
}>

const NOTHING = 'nothing'
const placeKey = ({
  workspace,
  instance,
}: Readonly<{ workspace: string | null; instance: string | null }>): string =>
  workspace === null ? NOTHING : `${workspace}/${instance ?? ''}`
const whomKey = ({ kind, id }: ImFoundView): string => `${kind}/${id}`

function WhomField({
  driver,
  onPick,
}: Readonly<{ driver: ImDriver; onPick: (whom: Whom | null) => void }>): JSX.Element {
  const [name, setName] = useState('')
  const [found, setFound] = useState<readonly ImFoundView[] | null>(null)
  const [told, setTold] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const find = async (): Promise<void> => {
    setPicked(undefined)
    onPick(null)
    const answer = await driver.findWhom(name.trim())
    setFound(answer ?? [])
    if (answer === null) return setTold('现在问不到那边，过一会儿再找。')
    setTold(answer.length === 0 ? '没找到。群要先把助理拉进去，它才看得见。' : null)
  }
  return (
    <>
      <Field id="im-brief-whom" label="哪个群，或者哪位同事">
        <div className="im-brief-find">
          <Input
            id="im-brief-whom"
            value={name}
            placeholder="写名字"
            onChange={event => setName(event.target.value)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (name.trim() !== '') void find()
            }}
          />
          <IconButton label="找" disabled={name.trim() === ''} onClick={() => void find()}>
            <SearchIcon aria-hidden="true" />
          </IconButton>
        </div>
      </Field>
      {told === null ? null : (
        <p role="status" className="im-meta">
          {told}
        </p>
      )}
      {found === null || found.length === 0 ? null : (
        <ChoiceList
          label="找到的"
          value={picked}
          onValueChange={key => {
            const one = found.find(each => whomKey(each) === key)
            if (one === undefined) return
            setPicked(key)
            onPick({ kind: one.kind, whom: one.id, name: one.name })
          }}
        >
          {found.map(each => (
            <ChoiceRow
              key={whomKey(each)}
              value={whomKey(each)}
              label={placeOf({ place: each.kind, with: each.name })}
              description={[each.title, each.outside ? '有公司外的人，只能起草给你看' : null]
                .filter(Boolean)
                .join('，')}
            />
          ))}
        </ChoiceList>
      )}
    </>
  )
}

/** What the person tells the assistant about one group or one colleague: what may be said, and the one workspace that may be looked at for it. */
export function BriefForm({
  driver,
  brief,
  account,
  most,
  workspaces,
  services,
  onDone,
}: BriefFormProps): JSX.Element {
  const [whom, setWhom] = useState<Whom | null>(brief)
  const [says, setSays] = useState(brief?.says ?? '')
  const [read] = useState(brief)
  const held = read === null ? NOTHING : placeKey(read)
  const [shows, setShows] = useState(held)
  const [isMadeThere, setMadeThere] = useState(brief?.madeThere === true)
  const [looks, setLooks] = useState<readonly LookWritten[]>(
    () => brief?.looks?.map(({ target: _target, ...look }) => look) ?? [],
  )
  const [isSending, setSending] = useState(false)
  const [refused, setRefused] = useState<NotWritten | null>(null)
  // What is typed here goes over the one that was read, and over a newer one only once that was shown.
  const [version, setVersion] = useState(brief?.version ?? null)
  const isBehind = brief !== null && brief.version !== version && !isSending
  const length = [...says.trim()].length
  const isReady = whom !== null && length > 0 && length <= most
  const save = async (): Promise<void> => {
    if (whom === null || !isReady) return
    if (isBehind) return setVersion(brief.version)
    setSending(true)
    const shown = workspaces.choices.find(each => placeKey(each) === shows)
    const place =
      shows === NOTHING
        ? { workspace: null, instance: null }
        : shows === held && read !== null
          ? { workspace: read.workspace, instance: read.instance }
          : { workspace: shown?.workspace ?? null, instance: shown?.instance ?? null }
    const { kind, name, whom: id } = whom
    const written: BriefWritten = {
      account,
      kind,
      name,
      whom: id,
      says,
      ...place,
      looks,
      version,
      madeThere: shows !== NOTHING && isMadeThere,
    }
    const why = await driver.writeBrief(written)
    setSending(false)
    if (why === null) return onDone()
    setRefused(why)
  }
  const isGone = shows !== NOTHING && !workspaces.choices.some(each => placeKey(each) === shows)
  return (
    <form
      className="im-brief-form"
      aria-label={brief === null ? '写一份代答说明' : `改 ${brief.name} 的代答说明`}
      {...imBriefForm.props}
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
    >
      {brief === null ? <WhomField driver={driver} onPick={setWhom} /> : null}
      <Field
        id="im-brief-says"
        label="怎样答"
        hint={`写清什么照直答，什么先问你。${String(length)} / ${String(most)} 字`}
      >
        <Textarea
          id="im-brief-says"
          aria-describedby={fieldHintId('im-brief-says')}
          aria-invalid={length > most}
          value={says}
          placeholder="问进度就照台账答，说清是哪天的数。报价、承诺日期，先问我。"
          onChange={event => setSays(event.target.value)}
        />
      </Field>
      <Field
        id="im-brief-shows"
        label="给它看哪个工作区"
        hint="只给看，改不了。放进去的，来问的同事都可能问得出来：不想漏的，别放在里面。"
      >
        <Select
          value={shows}
          onValueChange={setShows}
          onOpenChange={isOpen => {
            if (isOpen) workspaces.look()
          }}
        >
          <SelectTrigger id="im-brief-shows" aria-label="给它看哪个工作区">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NOTHING}>什么文件都不给看</SelectItem>
            {isGone ? <SelectItem value={shows}>原来选的那个，现在找不到</SelectItem> : null}
            {workspaces.isUnread ? (
              <SelectItem value="unread" disabled>
                工作区现在读不到，过一会儿再打开看看
              </SelectItem>
            ) : null}
            {workspaces.choices.map(each => (
              <SelectItem key={placeKey(each)} value={placeKey(each)} disabled={!each.selectable}>
                {each.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {shows === NOTHING ? null : (
        <SettingRow
          label="直接在这个工作区里做"
          labelId="im-brief-made-there"
          hint={madeThereText(isMadeThere)}
        >
          <Switch
            aria-labelledby="im-brief-made-there"
            checked={isMadeThere}
            onCheckedChange={setMadeThere}
          />
        </SettingRow>
      )}
      <LooksField looks={looks} services={services} onChange={setLooks} />
      {isBehind ? (
        <InlineNotice tone="caution">
          {`这一份在别处改过了，那边写的是：「${brief.says}」。要用你这里写的换掉它，点「知道了，照我的」，再保存。`}
        </InlineNotice>
      ) : null}
      {refused === null || isBehind ? null : (
        <InlineNotice tone={refused === 'unknown' ? 'unknown' : 'caution'}>
          {notWrittenText(refused)}
        </InlineNotice>
      )}
      <div className="im-brief-ends">
        <Button type="submit" disabled={!isReady || isSending}>
          {isSending ? <LoadingIndicator size="sm" /> : null}
          {isBehind ? '知道了，照我的' : '保存'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          取消
        </Button>
      </div>
    </form>
  )
}
