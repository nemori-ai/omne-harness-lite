import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import type { BlockRead, BlockReads, ReadsPoint } from '../model/block-reads.ts'

type ReadBlockProps = Readonly<{
  reads: BlockReads
  tenant: string | undefined
  session: string
  point: ReadsPoint
  message: string
  block: string
  draw: (read: BlockRead | undefined) => ReactNode
}>

/** A block drawn with what the model read of it, read again when the log of the session moves. */
export function ReadBlock({ reads, tenant, session, point, message, block, draw }: ReadBlockProps) {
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
  point: ReadsPoint
  run: string
}>

/** The line under the reply of a run: the model and reasoning effort of its last dispatch; none when not known. */
export function ReplyReceipt({ reads, tenant, session, point, run }: ReplyReceiptProps) {
  const version = useSyncExternalStore(reads.subscribe, reads.version)
  useEffect(() => {
    if (tenant !== undefined) reads.want(tenant, session, point)
  }, [reads, tenant, session, point, version])
  const said = tenant === undefined ? undefined : reads.replyOf(tenant, session, run)
  return said === undefined ? null : <p className="omne-session-reply-receipt">{said}</p>
}
