import type { DrbProtocol } from '@omne-harness/drb-protocol'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { Reader } from '@omne-harness/shell-contract'
import {
  Button,
  ChoiceList,
  ChoiceRow,
  ConversationIcon,
  IconButton,
  InlineNotice,
  LoadingState,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@omne-harness/ui-kit'
import { useEffect, useState, type JSX } from 'react'
import { useReader } from '../model/reader.ts'
import type { DrbSessionListing, DrbSessionPicker } from '../model/sessions.ts'
import { refusalText } from '../model/words.ts'
import { drbHand } from '../parts.ts'

type Client = ClientOf<DrbProtocol>

export type HandToSessionProps = Readonly<{
  client: Client
  tenant: TenantId
  drb: string
  sessions: Reader<DrbSessionPicker>
  onUsed: () => void
}>

/** Picks one session that can take the DRB and asks it to use it; none is chosen by default and none is made. */
export function HandToSession(props: HandToSessionProps): JSX.Element | null {
  const picker = useReader(props.sessions)
  const [open, setOpen] = useState(false)
  if (picker === undefined) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton label="交给某个会话">
          <ConversationIcon aria-hidden="true" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" {...drbHand.props}>
        {open ? <Choosing {...props} picker={picker} onClose={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  )
}

const USE_REFUSED: Readonly<Record<string, string>> = {
  unknown: '不知道交没交上。看「谁在用」里有没有那个会话。',
  denied: '你没有权限做这件事。',
  'basis-unavailable': '这次没有交：服务暂时不可用，稍后再试。',
}

function Choosing({
  client,
  tenant,
  drb,
  picker,
  onUsed,
  onClose,
}: HandToSessionProps & Readonly<{ picker: DrbSessionPicker; onClose: () => void }>): JSX.Element {
  const [listing, setListing] = useState<DrbSessionListing | null>(null)
  const [chosen, choose] = useState<string | undefined>(undefined)
  const [sending, setSending] = useState(false)
  const [told, setTold] = useState<string | null>(null)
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
  if (listing === null) return <LoadingState label="正在读取会话" />
  if (listing.kind === 'unavailable')
    return <InlineNotice tone="caution">{listing.reason}</InlineNotice>
  if (listing.sessions.length === 0)
    return <InlineNotice tone="neutral">没有能用它的会话：先开一个会话再交。</InlineNotice>
  const hand = async (session: string): Promise<void> => {
    setSending(true)
    try {
      const answer = await client.use({ tenant, drb, session, controlId: crypto.randomUUID() })
      if (answer.outcome === 'succeeded') {
        onUsed()
        onClose()
      } else if (answer.outcome === 'invalid' || answer.outcome === 'not-found')
        setTold(refusalText(answer.body))
      else setTold(USE_REFUSED[answer.outcome] ?? '没有收到确定的答复。')
    } catch {
      setTold('请求没有发出。')
    } finally {
      setSending(false)
    }
  }
  return (
    <>
      <ChoiceList label="交给哪个会话" value={chosen} onValueChange={choose} disabled={sending}>
        {listing.sessions.map(each => (
          <ChoiceRow key={each.session} value={each.session} label={each.label} />
        ))}
      </ChoiceList>
      <Button
        disabled={chosen === undefined || sending}
        onClick={() => chosen !== undefined && void hand(chosen)}
      >
        交给它
      </Button>
      {told === null ? null : <InlineNotice tone="caution">{told}</InlineNotice>}
    </>
  )
}
