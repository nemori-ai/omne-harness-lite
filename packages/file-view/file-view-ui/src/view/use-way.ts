import {
  AS_TEXT,
  goOn,
  hasEnding,
  sameView,
  shownContent,
  viewKeysOf,
  type Choosing,
  type FileSource,
  type SourceFacts,
  type ViewName,
} from '@omne-harness/file-view-contract'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { AsleepPlugins, AsleepRead } from '../host.ts'
import type { FileDesk } from '../model/file-desk.ts'
import type { OpenedFile } from '../model/open-file.ts'
import { contentIsText, sniffed, type ToldAsText } from '../model/told-as-text.ts'
import { offeredOf, type Offered, type ViewOffer, type WayToDraw } from '../model/view-offer.ts'
import { fileViews } from '../view-point.ts'
import type { WayOffered } from './open-with.tsx'

/** A file nothing but the text can show is read to see whether it is text only when it is no larger than this. */
export const FALLBACK_LIMIT = 1_048_576

type Asked = Readonly<{
  id: number
  source: FileSource
  facts: SourceFacts
  opened: OpenedFile | null
  desk: FileDesk
  /** Something typed here is kept, whether it was read again or not. */
  isKept: boolean
  offer: ViewOffer
  maxBytes: number
  asleep: AsleepPlugins | undefined
}>

export type Way = Readonly<{
  now: Choosing<WayToDraw>
  /** What the file could be drawn as by now, while what was typed keeps it in the text. */
  instead: WayToDraw | null
  toldAsText: ToldAsText
  /** The text stands in for want of anything else, and is too much to read unasked. */
  isHeldBack: boolean
  /** Something typed in the text is not saved. */
  isDrafted: boolean
  readUnasked: () => void
  offered: Offered
  asleep: AsleepRead
  ways: readonly WayOffered[]
  nowKey: string | null
  /** Opens it that way this once: only what the person picks among the ways is kept for files of its kind. */
  turnTo: (view: ViewName) => void
}>

const keyOf = ({ by, id }: ViewName): string => `${by} ${id}`
const TEXT_TITLE = '文字与代码'
const NONE_ASLEEP: AsleepRead = { plugins: [], rest: 'known' }
const NOT_WATCHED = () => () => undefined

const sameChoosing = (one: Choosing<WayToDraw>, other: Choosing<WayToDraw>): boolean => {
  if (one.kind === 'view' && other.kind === 'view') return one.view.item === other.view.item
  if (one.kind === 'text' && other.kind === 'text') return one.isPicked === other.isPicked
  if (one.kind === 'ask' && other.kind === 'ask')
    return one.among.map(keyOf).join() === other.among.map(keyOf).join()
  return one.kind === 'none' && other.kind === 'none'
}

/** Whether the file is text, as far as it was read. */
function useToldAsText({ source, facts, opened, id }: Asked, isReadByParts: boolean): ToldAsText {
  const [told, tell] = useState<Readonly<{ of: string; is: ToldAsText }> | null>(null)
  const of = `${String(id)} ${facts.version}`
  useEffect(() => {
    if (!isReadByParts || opened !== null) return undefined
    let live = true
    void sniffed(source).then(is => {
      if (live) tell({ of, is })
    })
    return () => {
      live = false
    }
  }, [source, of, isReadByParts, opened === null])
  if (opened !== null) return contentIsText(opened.state.read.content) ? 'yes' : 'no'
  return told?.of === of ? told.is : 'unknown'
}

/** What a file is opened in, for as long as it is open: what comes and goes meanwhile changes it by the rules alone. */
export function useWay(asked: Asked): Way {
  const { id, facts, opened, desk, isKept, offer, maxBytes, asleep } = asked
  const { name, mediaType, bytes } = facts
  const keys = useMemo(() => viewKeysOf({ name, mediaType }), [name, mediaType])
  const read = useSyncExternalStore(offer.watch, () => offer.on(keys))
  const offered = useMemo(() => offeredOf(read, keys), [read, keys])
  const [held, hold] = useState<Readonly<{ id: number; now: Choosing<WayToDraw> }> | null>(null)
  const before = held?.id === id ? held.now : null
  const isByParts = before?.kind === 'view' && before.view.item.reads === 'parts'
  const toldAsText = useToldAsText(asked, isByParts)
  const isText = toldAsText !== 'no' && bytes <= maxBytes
  const isDrafted =
    opened === null
      ? isKept
      : opened.state.kind !== 'clean' && typeof shownContent(opened.state) === 'string'
  const { now, offer: instead } = goOn(before, offered.ways, {
    picked: desk.picks.of({ name }),
    isText,
    isDrafted,
  })
  if (before === null || !sameChoosing(before, now)) hold({ id, now })
  const [readFor, setReadFor] = useState<number | null>(null)
  const sleeping = useSyncExternalStore(asleep?.watch ?? NOT_WATCHED, () =>
    offered.ways.length > 0 ? NONE_ASLEEP : (asleep?.on(fileViews.name, keys) ?? NONE_ASLEEP),
  )
  const turnTo = useCallback(
    (view: ViewName): void => {
      const found = offered.ways.find(way => sameView(way, view))
      hold({
        id,
        now: found === undefined ? { kind: 'text', isPicked: true } : { kind: 'view', view: found },
      })
    },
    [id, offered],
  )
  const pick = useCallback(
    (view: ViewName): void => {
      desk.picks.keep({ name }, new Set(offered.ways.map(way => way.key)), view)
      turnTo(view)
    },
    [desk, name, offered, turnTo],
  )
  const ways = useMemo((): readonly WayOffered[] => {
    const titles = offered.ways.map(way => way.title)
    const drawn = offered.ways.map(way => ({
      key: keyOf(way),
      title:
        titles.filter(title => title === way.title).length > 1 && !way.official
          ? `${way.title}（${way.by.replace(/^plugin:/u, '')}）`
          : way.title,
      pick: () => pick(way),
    }))
    const hasText = offered.ways.some(way => sameView(way, AS_TEXT))
    return hasText || toldAsText !== 'yes' || bytes > maxBytes
      ? drawn
      : [...drawn, { key: keyOf(AS_TEXT), title: TEXT_TITLE, pick: () => pick(AS_TEXT) }]
  }, [offered, pick, toldAsText, bytes, maxBytes])
  return {
    now,
    instead,
    toldAsText,
    isHeldBack:
      now.kind === 'text' &&
      !now.isPicked &&
      bytes > FALLBACK_LIMIT &&
      readFor !== id &&
      opened === null &&
      !isDrafted,
    isDrafted,
    readUnasked: () => setReadFor(id),
    offered,
    asleep: sleeping,
    ways,
    nowKey: now.kind === 'view' ? keyOf(now.view) : now.kind === 'text' ? keyOf(AS_TEXT) : null,
    turnTo,
  }
}

/** Only a file with an ending is of a kind something could be missing for. */
export const lacksWay = ({ now, offered }: Way, name: string): boolean =>
  offered.ways.length === 0 && hasEnding(name) && !(now.kind === 'text' && now.isPicked)
