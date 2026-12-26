import { InlineNotice, LoadingState } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { SourceRead } from '@omne-harness/file-view-contract'
import type { FileViewGiven } from '../view-point.ts'
import { sizeWords } from '../model/size-words.ts'
import { useKeepWords } from './fallback-preview.tsx'
import { useObjectUrl } from './object-url.ts'

/** A file no larger than this is read whole where the host gives no address to play it from. */
export const PLAYED_WHOLE = 64 * 1024 * 1024

type Lost = Exclude<SourceRead, { kind: 'read' }>

const LOST: Readonly<Record<Lost['kind'], string>> = {
  changed: '这个文件刚变过，正在换成新的一版',
  gone: '这个文件不在了，可能改了名',
  unreadable: '读不到这个文件',
}

type PlayerProps = Readonly<{ kind: 'audio' | 'video'; name: string; url: string }>

function Player({ kind, name, url }: PlayerProps) {
  const [isUnplayable, setUnplayable] = useState(false)
  const keep = useKeepWords()
  if (isUnplayable) return <p role="status">{`这里放不出这个文件${keep}`}</p>
  const given = {
    controls: true,
    preload: 'metadata',
    'aria-label': name,
    src: url,
    onError: () => setUnplayable(true),
  } as const
  return kind === 'audio' ? (
    <audio className="omne-media-audio" {...given} />
  ) : (
    <video className="omne-media-video" {...given} />
  )
}

function StoppedAt({ lost, again }: Readonly<{ lost: Lost; again: () => void }>) {
  const isUnread = lost.kind === 'unreadable'
  return (
    <InlineNotice
      tone={isUnread ? 'danger' : 'neutral'}
      role="status"
      {...(isUnread && { action: { label: '再试一次', onClick: again } })}
    >
      <p>{`${LOST[lost.kind]}${isUnread ? `：${lost.reason}` : ''}`}</p>
    </InlineNotice>
  )
}

/** Plays from an address of the host that reads the file a part at a time. */
function FromAddress({
  kind,
  given,
}: Readonly<{ kind: PlayerProps['kind']; given: FileViewGiven }>) {
  const { file, read, host } = given
  const { identity, version, name, mediaType, bytes } = file
  const [lost, setLost] = useState<Lost | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  const { addressOf } = host
  useEffect(() => {
    if (addressOf === undefined) return undefined
    setLost(null)
    const address = addressOf({
      mediaType,
      bytes,
      read: async range => {
        const answer = await read(range).catch(
          () => ({ kind: 'unreadable', reason: '连不上' }) as const,
        )
        if (answer.kind === 'read') return answer.bytes
        setLost(answer)
        return null
      },
    })
    setUrl(address.url)
    return () => {
      address.close()
      setUrl(null)
    }
  }, [addressOf, identity, version, mediaType, bytes, tries])
  if (lost !== null) return <StoppedAt lost={lost} again={() => setTries(tries + 1)} />
  return url === null ? null : <Player kind={kind} name={name} url={url} />
}

function FromAllOfIt({
  kind,
  given,
}: Readonly<{ kind: PlayerProps['kind']; given: FileViewGiven }>) {
  const { file, read } = given
  const { name, mediaType, bytes: size, identity, version } = file
  const [answer, setAnswer] = useState<SourceRead | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    setAnswer(null)
    void read({ from: 0, to: size })
      .catch(() => ({ kind: 'unreadable', reason: '连不上' }) as const)
      .then(got => {
        if (live) setAnswer(got)
      })
    return () => {
      live = false
    }
  }, [identity, version, size, tries])
  const again = useCallback(() => setTries(count => count + 1), [])
  if (answer === null) return <LoadingState label="正在读文件…" />
  if (answer.kind !== 'read') return <StoppedAt lost={answer} again={again} />
  return <OfBytes kind={kind} name={name} bytes={answer.bytes} mediaType={mediaType} />
}

function OfBytes({
  bytes,
  mediaType,
  ...player
}: Omit<PlayerProps, 'url'> & Readonly<{ bytes: Uint8Array; mediaType: string }>) {
  const url = useObjectUrl(bytes, mediaType)
  return url === undefined ? null : <Player {...player} url={url} />
}

/** A recording: read as it is played where the host can, and otherwise all at once while it is small enough. */
export function PlayedFile({
  kind,
  given,
}: Readonly<{ kind: PlayerProps['kind']; given: FileViewGiven }>) {
  const { file, host } = given
  const keep = useKeepWords()
  const isTooLarge = useMemo(() => file.bytes > PLAYED_WHOLE, [file.bytes])
  if (host.addressOf !== undefined) return <FromAddress kind={kind} given={given} />
  return isTooLarge ? (
    <p role="status">{`这个文件有 ${sizeWords(file.bytes)}，在这里放不了这么大的${keep}`}</p>
  ) : (
    <FromAllOfIt kind={kind} given={given} />
  )
}
