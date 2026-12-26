import type { TenantId } from '@omne-harness/public-contract'
import { DownloadIcon, IconButton, RetryIcon, StateWord } from '@omne-harness/ui-kit'
import { useEffect, useRef, useState } from 'react'
import {
  PREVIEW_MAX_BYTES,
  retrieveMedium,
  type Retrieved,
  type SaveFile,
} from '../model/retrieve.ts'
import { saveName } from '../model/save-name.ts'
import type { MediaClient, Reference } from '../model/upload.ts'

type Retrieving =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'reading'; written: number }>
  | Exclude<Retrieved, { kind: 'downloaded' | 'cancelled' }>

export type RetrieveProps = Readonly<{
  client: MediaClient
  tenant: TenantId
  medium: Reference
  name: string | undefined
  saveFile?: SaveFile | undefined
  previewMaxBytes?: number | undefined
  label?: string
}>

const percentOf = (written: number, bytes: string) =>
  Number(bytes) === 0 ? 100 : Math.floor((written * 100) / Number(bytes))

function RetrieveStatus({ state, bytes }: Readonly<{ state: Retrieving; bytes: string }>) {
  if (state.kind === 'reading')
    return <span role="status">正在取回 {percentOf(state.written, bytes)}%</span>
  if (state.kind === 'saved')
    return (
      <span role="status">
        <StateWord state="saved" />
        ，摘要与交付的版本一致
      </span>
    )
  if (state.kind === 'failed') return <span role="status">取回失败：{state.reason}</span>
  return null
}

export function Retrieve({
  client,
  tenant,
  medium,
  name,
  saveFile,
  previewMaxBytes,
  label = '取回',
}: RetrieveProps) {
  const [state, setState] = useState<Retrieving>({ kind: 'idle' })
  const live = useRef(true)
  const kept = useRef<string | null>(null)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      if (kept.current !== null) URL.revokeObjectURL(kept.current)
    }
  }, [])
  const retrieve = async () => {
    setState({ kind: 'reading', written: 0 })
    const answer = await retrieveMedium({
      client,
      tenant,
      ref: medium,
      name: saveName(name, medium.mediaType),
      save: saveFile,
      wholeMaxBytes: previewMaxBytes ?? PREVIEW_MAX_BYTES,
      progress: written => {
        if (live.current) setState({ kind: 'reading', written })
      },
    })
    if (!live.current) return
    if (answer.kind !== 'downloaded')
      return setState(answer.kind === 'cancelled' ? { kind: 'idle' } : answer)
    if (kept.current !== null) URL.revokeObjectURL(kept.current)
    kept.current = answer.url
    const link = document.createElement('a')
    link.href = answer.url
    link.download = answer.name
    link.click()
    setState({ kind: 'idle' })
  }
  const busy = state.kind === 'reading'
  return (
    <>
      <IconButton
        type="button"
        size="icon-compact"
        label={label}
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={() => void retrieve()}
      >
        <DownloadIcon />
      </IconButton>
      <RetrieveStatus state={state} bytes={medium.bytes} />
      {state.kind === 'failed' && state.again ? (
        <IconButton type="button" size="icon-compact" label="重试" onClick={() => void retrieve()}>
          <RetryIcon />
        </IconButton>
      ) : null}
    </>
  )
}
