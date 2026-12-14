import { ReceiptPill } from '@omne-harness/ui-kit'
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import { EMPTY_DRAFT, type Recorded, type State } from '../model/cards-machine.ts'

const LINGER = ['--omne-motion-enter', '--omne-motion-state'] as const

function lingerMs(): number {
  const style = getComputedStyle(document.documentElement)
  return LINGER.reduce((sum, name) => {
    const value = style.getPropertyValue(name).trim()
    const parsed = Number.parseFloat(value)
    if (!Number.isFinite(parsed)) return sum
    return sum + (value.endsWith('ms') ? parsed : parsed * 1000)
  }, 0)
}

/** What is held or being sent now: a section among these that is gone, and not closed, was recorded. */
function inFlight(state: State): readonly Recorded[] {
  const sending = state.entries
    .filter(entry => entry.submit.kind === 'submitting')
    .map(entry => ({
      key: entry.key,
      item: entry.item,
      draft: state.drafts[entry.key] ?? EMPTY_DRAFT,
    }))
  return [...state.recorded, ...sending]
}

/** The sections recorded by a submit that just ended: they stay a moment as receipts, then leave together. */
export function useReceipts(state: State): readonly Recorded[] {
  const seen = useRef<readonly Recorded[]>(inFlight(state))
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const [shown, setShown] = useState<readonly Recorded[]>([])
  useLayoutEffect(() => {
    const still = new Set([
      ...state.recorded.map(held => held.key),
      ...state.entries.map(entry => entry.key),
      ...state.closed.map(closed => closed.key),
    ])
    const left = seen.current.filter(held => !still.has(held.key))
    seen.current = inFlight(state)
    if (left.length === 0) return
    setShown(current => [...current, ...left])
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      setShown(current => current.filter(held => !left.includes(held)))
    }, lingerMs())
    timers.current.add(timer)
  }, [state])
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending) clearTimeout(timer)
    }
  }, [])
  return shown
}

function answerOf({ item, draft }: Recorded): Readonly<{ text: string; declined: boolean }> {
  const choice = draft.choice
  if (choice.kind === 'decline') return { text: '不回答这一题', declined: true }
  if (choice.kind === 'form') return { text: '填了这张表', declined: false }
  if (choice.kind !== 'option') return { text: draft.text.trim(), declined: false }
  const question = item.card.question
  const option = question.options.find(each => each.id === choice.optionId)
  const role = option !== undefined && 'role' in option ? option.role : undefined
  return { text: option?.label ?? choice.optionId, declined: role === 'reject' }
}

/** Where a group's paper stood: one line per recorded section, its question and what was answered. */
export function ReceiptLines({
  receipts,
}: Readonly<{ receipts: readonly Recorded[] }>): JSX.Element {
  return (
    <ul className="hitl-receipts" role="status">
      {receipts.map(receipt => {
        const answer = answerOf(receipt)
        return (
          <li key={receipt.key} className="hitl-receipt">
            <span className="hitl-receipt-title">{receipt.item.card.question.title}</span>
            <ReceiptPill tone={answer.declined ? 'declined' : 'accepted'}>
              {answer.text}
            </ReceiptPill>
          </li>
        )
      })}
    </ul>
  )
}
