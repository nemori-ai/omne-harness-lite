import type { DrbBody, DrbProtocol, DrbViewBody } from '@omne-harness/drb-protocol'
import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { Reader } from '@omne-harness/shell-contract'
import {
  Ago,
  DirectorySearch,
  EmptyState,
  IconButton,
  InlineNotice,
  ListReadingDirectory,
  ListReadingMain,
  ListReadingPage,
  ListReadingRow,
  ListReadingWorkspace,
  MatterIcon,
  ReadingState,
  RetryIcon,
  Segmented,
  StateWord,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useCallback, useEffect, useState, type JSX } from 'react'
import { useDrbChanges } from '../model/changes.ts'
import { failedText, readOnce, useReading } from '../model/reading.ts'
import type { DrbSessionPicker } from '../model/sessions.ts'
import { refusedText, STANDING_WORD, standingOf } from '../model/words.ts'
import { drbList, drbListRow, drbPage, drbReading, drbRefresh } from '../parts.ts'
import { DrbDetail } from './drb-detail.tsx'
import { Drawn } from './drawn.tsx'

type Client = ClientOf<DrbProtocol>
type State = 'open' | 'released'

const LIST_LIMIT = 100
const TITLE = 'DRB'
const DESCRIPTION = '你为一件事放在一起的几样资源。'

export type DrbPageProps = Readonly<{
  client: Client
  tenant: string
  /** The DRB the page was opened on, when a jump named one. */
  drb?: string
  sessions?: Reader<DrbSessionPicker>
  onOpenSession?: (session: string, run?: string) => void
  /** Where the condition a member of a kind misses is met, as the assembly gives it. */
  placeOf?: (ref: Readonly<{ kind: string; identity: string }>) => (() => void) | undefined
  newId?: () => string
  followMs?: number
  /** Told whenever the DRBs of the tenant may have changed, here or on the server. */
  onChange?: () => void
}>

export function DrbPage({ tenant, ...rest }: DrbPageProps): JSX.Element {
  const id = readTenantText(tenant)
  if (id === undefined)
    return (
      <ListReadingPage title={TITLE} description={DESCRIPTION} detail={false} {...drbPage.props}>
        <ReadingState>
          <InlineNotice tone="danger">读不出当前账户，这一页打不开。重新登录再试。</InlineNotice>
        </ReadingState>
      </ListReadingPage>
    )
  return <Drbs key={tenant} tenant={id} newId={() => crypto.randomUUID()} {...rest} />
}

/** The list and the reading pane; a frame of `changed` reads both again behind what is shown. */
function Drbs({
  client,
  tenant,
  drb: named,
  sessions,
  onOpenSession,
  placeOf,
  newId,
  followMs,
  onChange,
}: Omit<DrbPageProps, 'tenant'> & Readonly<{ tenant: TenantId; newId: () => string }>) {
  const [state, setState] = useState<State>('open')
  const [text, setText] = useState('')
  const [round, setRound] = useState(0)
  const [quiet, setQuiet] = useState(0)
  const [picked, setPicked] = useState<DrbBody | null>(null)
  const changed = useCallback(() => {
    setQuiet(value => value + 1)
    onChange?.()
  }, [onChange])
  useDrbChanges(client, tenant, changed)
  const [missing, setMissing] = useState<string | null>(null)
  useEffect(() => {
    if (named === undefined) return
    let dropped = false
    void readOnce<DrbViewBody>(() => client.show({ tenant, drb: named })).then(reading => {
      if (dropped) return
      setMissing(reading.kind === 'read' ? null : failedText(reading))
      if (reading.kind !== 'read') return
      setState(reading.value.standing === 'released' ? 'released' : 'open')
      setPicked(reading.value.drb)
    })
    return () => {
      dropped = true
    }
  }, [client, tenant, named])
  const [listing, reread] = useReading<{ drbs: readonly DrbBody[] }>(
    `${state} ${text} ${String(round)}`,
    signal => client.list({ tenant, state, text, limit: LIST_LIMIT }, { signal }),
    quiet,
  )
  const empty = listing.kind === 'read' && listing.value.drbs.length === 0
  const open = picked !== null
  return (
    <ListReadingPage
      title={TITLE}
      description={DESCRIPTION}
      detail={open}
      {...drbPage.props}
      actions={
        <IconButton label="刷新" {...drbRefresh.props} onClick={() => setRound(value => value + 1)}>
          <RetryIcon aria-hidden="true" />
        </IconButton>
      }
    >
      <ListReadingWorkspace detail={open} empty={empty}>
        <ListReadingDirectory
          {...drbList.props}
          search={
            <DirectorySearch
              value={text}
              onChange={setText}
              label="按标题、用途找"
              clearLabel="清空"
            />
          }
          filters={
            <Segmented
              label="状态"
              value={state}
              onValueChange={value => {
                setState(value)
                setPicked(null)
              }}
              options={[
                { value: 'open', label: '在用的' },
                { value: 'released', label: '已释放的' },
              ]}
            />
          }
        >
          <Drawn reading={listing} reread={reread} refused={refusedText}>
            {value =>
              value.drbs.map(drb => (
                <ListReadingRow
                  key={drb.id}
                  {...drbListRow.props}
                  mark={<MatterIcon />}
                  title={drb.definition.title}
                  facts={<StandingWord drb={drb} />}
                  time={<Ago at={encodeInstant(drb.updatedAt)} />}
                  selected={drb.id === picked?.id}
                  onSelect={() => setPicked(drb)}
                />
              ))
            }
          </Drawn>
        </ListReadingDirectory>
        <ListReadingMain {...drbReading.props} reading={picked?.id ?? null}>
          {picked === null ? (
            <ReadingState>
              {missing === null ? null : <InlineNotice tone="caution">{missing}</InlineNotice>}
              <EmptyState
                icon={MatterIcon}
                title={
                  empty
                    ? state === 'open'
                      ? '为一件事凑在一起的资源会列在这里。'
                      : '没有释放了的 DRB'
                    : '选一份 DRB 看它的成员与谁在用。'
                }
              />
            </ReadingState>
          ) : (
            <DrbDetail
              key={`${picked.id} ${String(round)}`}
              client={client}
              tenant={tenant}
              picked={picked}
              quiet={quiet}
              newId={newId}
              {...(sessions === undefined ? {} : { sessions })}
              {...(onOpenSession === undefined ? {} : { onOpenSession })}
              {...(placeOf === undefined ? {} : { placeOf })}
              {...(followMs === undefined ? {} : { followMs })}
              onBack={() => setPicked(null)}
              onGone={() => {
                setPicked(null)
                setRound(value => value + 1)
                onChange?.()
              }}
              onChanged={changed}
            />
          )}
        </ListReadingMain>
      </ListReadingWorkspace>
    </ListReadingPage>
  )
}

function StandingWord({ drb }: Readonly<{ drb: DrbBody }>): JSX.Element | null {
  const word = STANDING_WORD[standingOf(drb)]
  return word === null ? null : <StateWord state={word} />
}
