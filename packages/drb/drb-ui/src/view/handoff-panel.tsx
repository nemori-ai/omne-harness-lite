import type { DrbProtocol } from '@omne-harness/drb-protocol'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  ChoiceList,
  ChoiceRow,
  Field,
  ImpactPanel,
  InlineNotice,
  LoadingState,
  Textarea,
} from '@omne-harness/ui-kit'
import { useEffect, useId, useState, type JSX } from 'react'
import type { DrbSessionListing, DrbSessionPicker } from '../model/sessions.ts'
import { refusalText } from '../model/words.ts'

type Client = ClientOf<DrbProtocol>

export type HandoffPanelProps = Readonly<{
  client: Client
  tenant: TenantId
  drb: string
  picker: DrbSessionPicker
  newId: () => string
  onDone: () => void
  onCancel: () => void
}>

const UNKNOWN = '不知道交没交上：再按「请求接手」用的是同一个请求，不会多交。'
const REFUSED: Readonly<Record<string, string>> = {
  denied: '你没有权限做这件事。',
  'basis-unavailable': '这次没有交：服务暂时不可用，稍后再试。',
}

type Told = Readonly<{ text: string; unknown: boolean }>

function useSessions(picker: DrbSessionPicker, tenant: TenantId): DrbSessionListing | null {
  const [listing, setListing] = useState<DrbSessionListing | null>(null)
  useEffect(() => {
    let live = true
    picker.list(encodeTenantText(tenant)).then(
      value => live && setListing(value),
      () => live && setListing({ kind: 'unavailable', reason: '会话的清单读不出来。' }),
    )
    return () => {
      live = false
    }
  }, [picker, tenant])
  return listing
}

function Sessions({
  listing,
  chosen,
  locked,
  onChoose,
}: Readonly<{
  listing: DrbSessionListing | null
  chosen: string | undefined
  locked: boolean
  onChoose: (session: string) => void
}>) {
  if (listing === null) return <LoadingState label="正在读取会话" />
  if (listing.kind === 'unavailable')
    return <InlineNotice tone="caution">{listing.reason}</InlineNotice>
  if (listing.sessions.length === 0)
    return <InlineNotice tone="neutral">没有能接手的会话：先开一个会话再请求。</InlineNotice>
  return (
    <ChoiceList label="哪个会话接手" value={chosen} onValueChange={onChoose} disabled={locked}>
      {listing.sessions.map(each => (
        <ChoiceRow key={each.session} value={each.session} label={each.label} />
      ))}
    </ChoiceList>
  )
}

/** One request per opening: asked again after an unknown answer, it carries the same key and the same body. */
export function HandoffPanel(props: HandoffPanelProps): JSX.Element {
  const { client, tenant, drb } = props
  const [request] = useState(props.newId)
  const listing = useSessions(props.picker, tenant)
  const [to, setTo] = useState<string | undefined>(undefined)
  const [words, setWords] = useState('')
  const [pending, setPending] = useState(false)
  const [told, setTold] = useState<Told | null>(null)
  const id = useId()
  const locked = pending || told?.unknown === true
  const send = async (session: string): Promise<void> => {
    setPending(true)
    try {
      const answer = await client.handoff({ tenant, drb, to: session, request, words })
      if (answer.outcome === 'succeeded') return props.onDone()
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
      title="请求接手"
      description="选一个会话，写明要它接着做什么；它收到你写的话，并知道是哪一份 DRB。"
      confirmLabel="请求接手"
      pending={pending}
      confirmDisabled={to === undefined || words.trim() === ''}
      onConfirm={() => to !== undefined && void send(to)}
      error={told === null ? undefined : <InlineNotice tone="caution">{told.text}</InlineNotice>}
    >
      <Sessions listing={listing} chosen={to} locked={locked} onChoose={setTo} />
      <Field id={id} label="要它接手什么">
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
