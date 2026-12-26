import { InlineNotice, LoadingState } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useState } from 'react'
import type { SourceRead } from '@omne-harness/file-view-contract'
import type { AddressOf } from '../host.ts'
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

type PlayerProps = Readonly<{
  kind: 'audio' | 'video'
  name: string
  url: string
  /** Whether what it stopped at had come to it; without it all of it is there. */
  hadCome?: () => Promise<boolean>
}>

const NOT_THERE = { kind: 'unreadable', reason: '连不上' } as const
const isThere = async (): Promise<boolean> => true

function Player({ kind, name, url, hadCome = isThere }: PlayerProps) {
  const [isUnplayable, setUnplayable] = useState(false)
  const keep = useKeepWords()
  if (isUnplayable) return <p role="status">{`这里放不出这个文件${keep}`}</p>
  const given = {
    controls: true,
    preload: 'metadata',
    'aria-label': name,
    src: url,
    onError: () => void hadCome().then(setUnplayable),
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

type Address = ReturnType<AddressOf>
type Way =
  | Readonly<{ kind: 'asking' }>
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'address'; url: string; hadCome: () => Promise<boolean> }>
const ASKING: Way = { kind: 'asking' }

/** Plays from an address of the host that reads the file a part at a time; from all of it where the host has none. */
function FromAddress({
  kind,
  given,
  addressOf,
}: Readonly<{ kind: PlayerProps['kind']; given: FileViewGiven; addressOf: AddressOf }>) {
  const { file, read } = given
  const { identity, version, name, mediaType, bytes } = file
  const [lost, setLost] = useState<Lost | null>(null)
  const [way, setWay] = useState<Way>(ASKING)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    setLost(null)
    const address: Address = addressOf({
      mediaType,
      bytes,
      read: async range => {
        const answer = await read(range).catch(() => NOT_THERE)
        if (answer.kind === 'read') return answer.bytes
        if (live) setLost(answer)
        return null
      },
    })
    if (address === null) {
      setWay({ kind: 'none' })
      return undefined
    }
    const hadCome = async (): Promise<boolean> => {
      const has = await address.arrived()
      if (live && !has) setLost(known => known ?? NOT_THERE)
      return has
    }
    void address.ready.then(isReady => {
      if (!live) return
      if (isReady) setWay({ kind: 'address', url: address.url, hadCome })
      else setLost(NOT_THERE)
    })
    return () => {
      live = false
      address.close()
      setWay(ASKING)
    }
  }, [addressOf, identity, version, mediaType, bytes, tries])
  if (lost !== null) return <StoppedAt lost={lost} again={() => setTries(tries + 1)} />
  if (way.kind === 'none') return <FromAllOfIt kind={kind} given={given} />
  return way.kind === 'asking' ? null : (
    <Player kind={kind} name={name} url={way.url} hadCome={way.hadCome} />
  )
}

function FromAllOfIt({
  kind,
  given,
}: Readonly<{ kind: PlayerProps['kind']; given: FileViewGiven }>) {
  const { file, read } = given
  const { name, mediaType, bytes: size, identity, version } = file
  const isTooLarge = size > PLAYED_WHOLE
  const keep = useKeepWords()
  const [answer, setAnswer] = useState<SourceRead | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (isTooLarge) return undefined
    let live = true
    setAnswer(null)
    void read({ from: 0, to: size })
      .catch(() => NOT_THERE)
      .then(got => {
        if (live) setAnswer(got)
      })
    return () => {
      live = false
    }
  }, [identity, version, size, isTooLarge, tries])
  const again = useCallback(() => setTries(count => count + 1), [])
  if (isTooLarge)
    return <p role="status">{`这个文件有 ${sizeWords(size)}，在这里放不了这么大的${keep}`}</p>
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
  const { addressOf } = given.host
  return addressOf === undefined ? (
    <FromAllOfIt kind={kind} given={given} />
  ) : (
    <FromAddress kind={kind} given={given} addressOf={addressOf} />
  )
}
