import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { BlockRead, BlockReads, ReadsPoint } from '../model/block-reads.ts'
import { lastStartedRun } from '../model/content.ts'
import type { State } from '../model/session-machine.ts'

/** The same point until the log position or the latest run (the running one, else the last started) moves. */
export function useReadsPoint(state: State): ReadsPoint {
  const open = state.kind === 'open' ? state : null
  const running =
    open?.run.kind === 'running' || open?.run.kind === 'cancelling' ? open.run.run : null
  const entries = open?.content.entries
  const started = useMemo(() => (entries === undefined ? null : lastStartedRun(entries)), [entries])
  const revision = open?.revision ?? null
  const run = running ?? started
  return useMemo(() => ({ revision, run }), [revision, run])
}

/** It moves with every commit of the session: only what reads again by it listens, so that the transcript around it is not drawn again. */
export const ReadsPointContext = createContext<ReadsPoint>({ revision: null, run: null })

type ReadBlockProps = Readonly<{
  reads: BlockReads
  tenant: string | undefined
  session: string
  message: string
  block: string
  draw: (read: BlockRead | undefined) => ReactNode
}>

/** A block drawn with what the model read of it, read again when the log of the session moves. */
export function ReadBlock({ reads, tenant, session, message, block, draw }: ReadBlockProps) {
  const point = useContext(ReadsPointContext)
  const version = useSyncExternalStore(reads.subscribe, reads.version)
  useEffect(() => {
    if (tenant !== undefined) reads.want(tenant, session, point)
  }, [reads, tenant, session, point, version])
  return draw(tenant === undefined ? undefined : reads.readOf(tenant, session, message, block))
}

type ReplyReceiptProps = Readonly<{
  reads: BlockReads
  tenant: string | undefined
  session: string
  run: string
}>

/** The line under the reply of a run: the model and reasoning effort of its last dispatch; none when not known. */
export function ReplyReceipt({ reads, tenant, session, run }: ReplyReceiptProps) {
  const point = useContext(ReadsPointContext)
  const version = useSyncExternalStore(reads.subscribe, reads.version)
  useEffect(() => {
    if (tenant !== undefined) reads.want(tenant, session, point)
  }, [reads, tenant, session, point, version])
  const said = tenant === undefined ? undefined : reads.replyOf(tenant, session, run)
  return said === undefined ? null : <p className="omne-session-reply-receipt">{said}</p>
}
