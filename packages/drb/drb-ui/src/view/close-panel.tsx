import type { DrbImpactBody, DrbProtocol } from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { Checkbox, ImpactPanel, InlineNotice, Label, LoadingState } from '@omne-harness/ui-kit'
import { useEffect, useState, type JSX } from 'react'
import { readOnce, UNREADABLE_TEXT, type Reading } from '../model/reading.ts'
import { refusalText, type SessionNaming } from '../model/words.ts'

type Client = ClientOf<DrbProtocol>
export type Closing = 'release' | 'delete'

const TITLE: Readonly<Record<Closing, string>> = { release: '释放这份 DRB', delete: '删除这份 DRB' }
const DESCRIPTION: Readonly<Record<Closing, string>> = {
  release: '释放之后谁都不能再经它做事，订了它的各收到一次释放通知；成员指向的东西不动。',
  delete: '删除之后不能恢复：它的说明、配置与经手记录都没有了。成员指向的东西、会话的记录都不动。',
}
const CONFIRM: Readonly<Record<Closing, string>> = { release: '释放', delete: '删除' }

export type ClosePanelProps = Readonly<{
  client: Client
  tenant: TenantId
  drb: string
  closing: Closing
  say: SessionNaming
  onDone: () => void
  onCancel: () => void
}>

const lines = (items: readonly string[], empty: string) =>
  items.length === 0 ? (
    <p>{empty}</p>
  ) : (
    <ul>
      {items.map(item => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )

/** The impact is read first; the person confirms on its basis. When it changed meanwhile, the new impact replaces it. */
export function ClosePanel(props: ClosePanelProps): JSX.Element {
  const { client, tenant, drb, closing } = props
  const [impact, setImpact] = useState<Reading<DrbImpactBody>>({ kind: 'reading' })
  const [round, setRound] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [understood, setUnderstood] = useState(false)
  useEffect(() => {
    let live = true
    setImpact({ kind: 'reading' })
    void readOnce<DrbImpactBody>(() => client.impact({ tenant, drb, action: closing })).then(
      read => live && setImpact(read),
    )
    return () => {
      live = false
    }
  }, [client, tenant, drb, closing, round])
  const confirm = async (basis: string): Promise<void> => {
    setPending(true)
    setError(null)
    try {
      const answer = await client[closing]({ tenant, drb, basis })
      if (answer.outcome === 'succeeded') return props.onDone()
      if (answer.outcome === 'invalid' && answer.body.code === 'impact-changed') {
        setError('确认之后影响变了：下面是新的影响，看过再确认。')
        setRound(value => value + 1)
      } else if (answer.outcome === 'invalid' || answer.outcome === 'not-found')
        setError(refusalText(answer.body))
      else if (answer.outcome === 'unknown')
        setError('不知道生效了没有：关掉之后看它的状态，不要换一个依据再确认。')
      else setError('这次没有生效：服务端暂时取不到依据。')
    } catch {
      setError('请求没有发出。')
    } finally {
      setPending(false)
    }
  }
  const read = impact.kind === 'read' ? impact.value : null
  return (
    <ImpactPanel
      open
      onOpenChange={open => !open && props.onCancel()}
      title={TITLE[closing]}
      description={DESCRIPTION[closing]}
      tone={closing === 'delete' ? 'danger' : 'default'}
      confirmLabel={CONFIRM[closing]}
      pending={pending}
      confirmDisabled={read === null || (closing === 'delete' && !understood)}
      onConfirm={() => read !== null && void confirm(read.basis)}
      {...(read === null
        ? {}
        : {
            affected: (
              <>
                <p>在用它的会话</p>
                {lines(read.impact.users.map(props.say), '没有。')}
                <p>订了它的</p>
                {lines(read.impact.subscribers, '没有。')}
                <p>打算用它的日程</p>
                {lines(read.impact.schedules, '没有。')}
              </>
            ),
            kept: lines(read.stays, '没有写明。'),
            unfinished: lines(read.impact.unsettled, '没有没收场的操作。'),
          })}
      error={error === null ? undefined : <InlineNotice tone="caution">{error}</InlineNotice>}
    >
      {impact.kind === 'reading' ? <LoadingState label="读取影响" /> : null}
      {impact.kind === 'unreadable' ? (
        <InlineNotice tone="caution">{`读不出影响：${UNREADABLE_TEXT[impact.reason]}`}</InlineNotice>
      ) : null}
      {impact.kind === 'refused' ? (
        <InlineNotice tone="caution">{refusalText(impact.body as never)}</InlineNotice>
      ) : null}
      {closing === 'delete' && read !== null ? (
        <Label>
          <Checkbox checked={understood} onCheckedChange={value => setUnderstood(value === true)} />
          我明白删了不能恢复
        </Label>
      ) : null}
    </ImpactPanel>
  )
}
