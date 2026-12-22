import { InlineNotice, LoadingState, RetryIcon, type NoticeTone } from '@omne-harness/ui-kit'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import type { RangeWindow } from '../model/range.ts'
import type { QueryBody, QueryResult } from '../model/shapes.ts'
import type { WidgetSubject } from '../points.ts'
import { usePanel } from './present.tsx'
import { TENANT_UNREADABLE, useLoaded, type Loaded } from './reads.ts'

export const dateOf = (at: unknown): Date => new Date(encodeInstant(at as Instant))
const dayLabel = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' })
const hourLabel = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const momentLabel = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
/** What a bucket is called on the axis: the hour inside a day, else the day. */
export const bucketLabel =
  (bucket: RangeWindow['bucket']) =>
  (start: unknown): string =>
    (bucket === 'hour' ? hourLabel : dayLabel).format(dateOf(start))

export const momentOf = (at: unknown): string => momentLabel.format(dateOf(at))

/** One question of the usage protocol, the last answer to it kept on screen until the next is in. `settled` is for a
 * stretch that is over: it is read again only when the person asks for it. */
export function useQuery(
  subject: Pick<WidgetSubject, 'session'>,
  window: RangeWindow,
  groupBy: QueryBody['groupBy'],
  { settled = false }: Readonly<{ settled?: boolean }> = {},
): Loaded<QueryResult> {
  const { reads, tenant } = usePanel()
  const shape = { session: subject.session, window, groupBy, settled }
  return useLoaded(
    reads,
    JSON.stringify(['query', tenant, shape]),
    () => reads.query(tenant, shape),
    JSON.stringify(['query', tenant, subject.session, groupBy, settled]),
  )
}

/** The tone of each reason a card could not be read; the ones that may pass by themselves can be tried again. */
const REFUSED_TONE: Readonly<Partial<Record<string, NoticeTone>>> = {
  denied: 'neutral',
  'not-found': 'neutral',
  unsupported: 'neutral',
  uncertain: 'neutral',
  'basis-unavailable': 'caution',
  unavailable: 'caution',
  limited: 'caution',
  invalid: 'danger',
  [TENANT_UNREADABLE]: 'danger',
}
const RETRIED: ReadonlySet<string> = new Set(['basis-unavailable', 'unavailable'])

export function Refused({
  outcome,
  text,
}: Readonly<{ outcome: string; text: string }>): React.JSX.Element {
  const { reads } = usePanel()
  const tone = REFUSED_TONE[outcome]
  return (
    <InlineNotice
      tone={tone ?? 'danger'}
      {...(RETRIED.has(outcome)
        ? { action: { label: '重试', icon: RetryIcon, onClick: () => reads.refresh() } }
        : {})}
    >
      {text}
    </InlineNotice>
  )
}

export function Waiting<T>({
  loaded,
  label,
  children,
}: {
  readonly loaded: Loaded<T>
  readonly label: string
  readonly children: (value: T) => React.ReactNode
}): React.JSX.Element {
  if (loaded.kind === 'ready') return <>{children(loaded.value)}</>
  return (
    <div className="usage-card-wait" role="group" aria-label={label}>
      <span className="usage-card-title">{label}</span>
      {loaded.kind === 'loading' ? (
        <LoadingState label={`正在读取${label}`} />
      ) : (
        <Refused outcome={loaded.outcome} text={loaded.text} />
      )}
    </div>
  )
}
