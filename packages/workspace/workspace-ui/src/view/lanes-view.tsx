import {
  DisclosureTrigger,
  LaneMap,
  STATE_FACT,
  STATE_LABELS,
  StateWord,
  type LaneFace,
  type LaneTone,
  type StateLabel,
} from '@omne-harness/ui-kit'
import type { WorkspaceCopyBody, WorkspaceLandingBody } from '@omne-harness/workspace-protocol'
import { useId, useMemo, useState } from 'react'
import { isClosed, isUnderWay } from '../model/copy-stages.ts'
import { batchOf, lanePicture } from '../model/lane-picture.ts'
import { laneSaid, type LaneSaid } from '../model/lane-words.ts'
import type { SourceNow } from '../model/session-copies.ts'
import type { Doing } from '../ports.ts'
import { RawWords } from './raw-words.tsx'

const MOST_LANES = 8

const TONES: Readonly<Record<(typeof STATE_FACT)[StateLabel], LaneTone>> = {
  'in-progress': 'plain',
  accepted: 'plain',
  unknown: 'plain',
  dormant: 'quiet',
  waiting: 'attention',
  done: 'good',
  failed: 'failed',
  released: 'quiet',
}

export const landingOf = (
  { landings }: Pick<SourceNow, 'landings'>,
  copy: WorkspaceCopyBody,
): WorkspaceLandingBody | null => {
  if (copy.kind !== 'own' || !('landed' in copy.stage) || landings.kind !== 'read') return null
  const id = copy.stage.landed?.landing
  return landings.value.landings.find(({ landing }) => landing === id) ?? null
}

/** How many of them stand so, each word once: 「2 路合进来了，1 路退回了」. */
export function countWords(said: readonly LaneSaid[]): string {
  const counts = new Map<string, number>()
  for (const { standing } of said) {
    const word = STATE_LABELS[standing.state]
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  return [...counts].map(([word, count]) => `${String(count)} 路${word}`).join('，')
}

const faceOf = (
  { name, standing, why, doing, told, raw }: LaneSaid,
  { copy, from, to, marks }: ReturnType<typeof lanePicture>['places'][number],
): LaneFace => ({
  key: copy,
  name,
  tone: TONES[STATE_FACT[standing.state]],
  word: <StateWord state={standing.state} />,
  say: why,
  doing,
  told,
  from,
  to,
  isUndone: standing.state === 'takenBack',
  marks,
  more: raw === null ? null : <RawWords raw={raw} />,
})

/** The lines of work made from one instance: those under way first when there are more than have room. */
export function LanesView({
  now,
  doingOf,
}: Readonly<{ now: SourceNow; doingOf: (copy: WorkspaceCopyBody) => Doing }>) {
  const { copies, name: source } = now
  const rows = useId()
  const [isWhole, setWhole] = useState(false)
  const batch = useMemo(() => batchOf(copies), [copies])
  const saidOf = (copy: WorkspaceCopyBody): LaneSaid =>
    laneSaid(copy, { source, doing: doingOf(copy), landed: landingOf(now, copy) })
  const shown = useMemo(() => {
    const first = batch.toSorted(
      (one, other) =>
        Number(isUnderWay(other)) - Number(isUnderWay(one)) || other.changedAtMs - one.changedAtMs,
    )
    const kept = new Set(isWhole ? batch : first.slice(0, MOST_LANES))
    return batch.filter(copy => kept.has(copy))
  }, [batch, isWhole])
  const picture = useMemo(() => lanePicture(shown), [shown])
  if (batch.length === 0) return null
  if (batch.every(isClosed))
    return <p className="workspace-lanes-over">{countWords(batch.map(saidOf))}</p>
  const others = batch.filter(copy => !shown.includes(copy))
  return (
    <div>
      <div id={rows}>
        <LaneMap
          label={`从 ${source} 分出去的几路`}
          main={source}
          now={picture.now}
          columns={picture.columns}
          lanes={shown.flatMap((copy, index) => {
            const place = picture.places[index]
            return place === undefined ? [] : [faceOf(saidOf(copy), place)]
          })}
        />
      </div>
      {batch.length > MOST_LANES ? (
        <DisclosureTrigger
          open={isWhole}
          controls={rows}
          onToggle={() => setWhole(!isWhole)}
          size="compact"
        >
          {isWhole ? '只看前面几路' : `另外 ${countWords(others.map(saidOf))}`}
        </DisclosureTrigger>
      ) : null}
    </div>
  )
}
