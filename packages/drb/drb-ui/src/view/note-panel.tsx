import type { DrbProtocol, DrbViewBody } from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  ChoiceList,
  ChoiceRow,
  Field,
  ImpactPanel,
  InlineNotice,
  Textarea,
} from '@omne-harness/ui-kit'
import { useId, useState, type JSX } from 'react'
import { refusalText } from '../model/words.ts'

type Client = ClientOf<DrbProtocol>

export type NotePanelProps = Readonly<{
  client: Client
  tenant: TenantId
  view: DrbViewBody
  /** The member the remark opens on; null or left out is the whole DRB. */
  member?: string | null
  newId: () => string
  onDone: () => void
  onCancel: () => void
}>

const WHOLE = ''
const UNKNOWN = '不知道留没留上：再按「留下」用的是同一个请求，不会留两条。'
const REFUSED: Readonly<Record<string, string>> = {
  denied: '你没有权限做这件事。',
  'basis-unavailable': '这次没有留上：服务暂时不可用，稍后再试。',
}

type Told = Readonly<{ text: string; unknown: boolean }>

/** One remark per opening: asked again after an unknown answer, it carries the same key and the same words. */
export function NotePanel(props: NotePanelProps): JSX.Element {
  const { client, tenant, view } = props
  const [request] = useState(props.newId)
  const [member, setMember] = useState(props.member ?? WHOLE)
  const [words, setWords] = useState('')
  const [pending, setPending] = useState(false)
  const [told, setTold] = useState<Told | null>(null)
  const id = useId()
  const locked = pending || told?.unknown === true
  const { members } = view.drb.definition
  const send = async (): Promise<void> => {
    setPending(true)
    try {
      const body = {
        tenant,
        drb: view.drb.id,
        member: member === WHOLE ? null : member,
        words,
        request,
      }
      const answer = await client.note(body)
      if (answer.outcome === 'succeeded' || answer.outcome === 'no-change') return props.onDone()
      if (answer.outcome === 'invalid' || answer.outcome === 'not-found')
        setTold({ text: refusalText(answer.body), unknown: false })
      else if (answer.outcome === 'unknown') setTold({ text: UNKNOWN, unknown: true })
      else setTold({ text: REFUSED[answer.outcome] ?? '没有收到确定的答复。', unknown: false })
    } catch {
      setTold({ text: '请求没有发出。', unknown: false })
    } finally {
      setPending(false)
    }
  }
  return (
    <ImpactPanel
      open
      onOpenChange={open => !open && props.onCancel()}
      title="留下反馈"
      description="订了这份 DRB 的会话会看到这句话。它只是一句话：要哪个会话接着做，用「请求接手」。"
      confirmLabel="留下"
      pending={pending}
      confirmDisabled={words.trim() === ''}
      onConfirm={() => void send()}
      error={told === null ? undefined : <InlineNotice tone="caution">{told.text}</InlineNotice>}
    >
      {members.length === 0 ? null : (
        <ChoiceList label="说的是哪一样" value={member} onValueChange={setMember} disabled={locked}>
          <ChoiceRow value={WHOLE} label="整份 DRB" />
          {members.map(each => (
            <ChoiceRow key={each.id} value={each.id} label={each.role.name} />
          ))}
        </ChoiceList>
      )}
      <Field id={id} label="反馈">
        <Textarea
          id={id}
          value={words}
          disabled={locked}
          onChange={event => setWords(event.target.value)}
        />
      </Field>
    </ImpactPanel>
  )
}
