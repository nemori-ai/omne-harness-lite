import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  contentOf,
  sameAsk,
  type HistorySearchStore,
  type SearchAsk,
} from '../model/history-search.ts'
import type { TitleSearchStore } from '../model/title-search.ts'

const NOTHING_ASKED: SearchAsk = {
  text: '',
  mode: 'words',
  caseSensitive: false,
  onlyMine: false,
  workspace: null,
}
/** How long the typing rests before the words are looked for. */
const REST_MS = 150

type Given = Readonly<{
  store: HistorySearchStore
  titles: TitleSearchStore
  tenant: string
  shown: boolean
}>

/** What the search box holds, and when it is asked: words while they are typed, a pattern on Enter. */
export function useSearchForm({ store, titles, tenant, shown }: Given) {
  const [ask, setAsk] = useState<SearchAsk>(() => {
    const last = store.read(tenant)
    return last.kind === 'idle' ? NOTHING_ASKED : last.ask
  })
  // Each change builds on the form as it is now: two of them may come before the next render.
  const latest = useRef(ask)
  const box = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const field = shown ? box.current?.querySelector('input') : null
    field?.focus()
    field?.select()
  }, [shown])
  const change = (part: Partial<SearchAsk>): SearchAsk => {
    latest.current = { ...latest.current, ...part }
    setAsk(latest.current)
    return latest.current
  }
  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const composing = useRef(false)
  useEffect(() => () => clearTimeout(resting.current), [])
  const search = (now: SearchAsk) => {
    clearTimeout(resting.current)
    void store.search(tenant, now)
    void titles.search(tenant, now)
  }
  // Words are looked for once the typing rests; a pattern half written is not asked, nor is what an input method still holds.
  const searchAtRest = () => {
    clearTimeout(resting.current)
    const now = latest.current
    if (now.mode !== 'words' || composing.current) return
    resting.current = setTimeout(() => {
      const last = store.read(tenant)
      if (last.kind === 'idle' ? contentOf(now) !== null : !sameAsk(now, last.ask)) search(now)
    }, REST_MS)
  }
  const write = (text: string) => {
    const now = change({ text })
    if (text === '') search(now)
    else searchAtRest()
  }
  const choose = (part: Partial<SearchAsk>) => {
    const now = change(part)
    if (contentOf(now) !== null) search(now)
  }
  const clear = () => {
    write('')
    box.current?.querySelector('input')?.focus()
  }
  const form = {
    ref: box,
    onSubmit: (event: FormEvent) => {
      event.preventDefault()
      search(latest.current)
    },
    onCompositionStart: () => {
      composing.current = true
    },
    onCompositionEnd: () => {
      composing.current = false
      searchAtRest()
    },
  }
  return { ask, write, choose, clear, form }
}
