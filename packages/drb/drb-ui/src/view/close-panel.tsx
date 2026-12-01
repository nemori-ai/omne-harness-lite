import type { DrbImpactBody, DrbProtocol } from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { Checkbox, ImpactPanel, InlineNotice, Label, LoadingState } from '@omne-harness/ui-kit'
import { Fragment, useEffect, useState, type JSX } from 'react'
import { readOnce, UNREADABLE_TEXT, type Reading } from '../model/reading.ts'
import { refusalText, sessionLines, type SessionNaming } from '../model/words.ts'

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

const counted = (count: number, what: string): readonly string[] =>
  count === 0 ? [] : [`${count} ${what}`]

const lines = (items: readonly string[]) =>
  items.length === 0 ? null : (
    <ul>
      {items.map((item, at) => (
        <li key={at}>{item}</li>
      ))}
    </ul>
  )

/** The groups an action changes, each only when it has something: none changed says nothing. */
function affectedOf(groups: readonly (readonly [string, readonly string[]])[]) {
  const some = groups.filter(([, items]) => items.length > 0)
  return some.length === 0
    ? null
    : some.map(([title, items]) => (
        <Fragment key={title}>
          <p>{title}</p>
          {lines(items)}
        </Fragment>
      ))
}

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
      else if (answer.outcome === 'unknown') setError('不知道成没成：关掉之后看它的状态再决定。')
      else setError('这次没有成：服务暂时不可用，稍后再试。')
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
            affected: affectedOf([
              ['在用它的会话', sessionLines(read.impact.users, props.say)],
              ['订了它的会话', sessionLines(read.impact.subscribers, props.say)],
              ['打算用它的日程', counted(new Set(read.impact.schedules).size, '份没结束的日程')],
            ]),
            kept: lines(read.stays),
            unfinished: lines(
              counted(new Set(read.impact.unsettled).size, '次经它发出的调用还没有结局'),
            ),
          })}
      error={error === null ? undefined : <InlineNotice tone="caution">{error}</InlineNotice>}
    >
      {impact.kind === 'reading' ? <LoadingState label="正在读取影响" /> : null}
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
