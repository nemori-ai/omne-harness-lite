import type { FileSource, SourceNews } from '@omne-harness/file-view-contract'

export const identity = (path: string) => JSON.stringify(['workspace', 'wsp_1', 'wsi_1', path])

/** The drafts of a device as whoever draws files keeps them: none goes where one is, or while its file is open. */
export function draftsHere(...paths: readonly string[]) {
  const listeners = new Set<() => void>()
  const open = new Map<string, number>()
  let now: ReadonlyMap<string, unknown> = new Map(paths.map(path => [identity(path), path]))
  const become = (next: ReadonlyMap<string, unknown>) => {
    now = next
    for (const listener of listeners) listener()
  }
  const put = (from: string, to: string) => {
    const words = now.get(from)
    become(new Map([...now].filter(([each]) => each !== from)).set(to, words))
  }
  const count = (of: string, by: number) => open.set(of, (open.get(of) ?? 0) + by)
  return {
    read: () => now,
    watch(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async relocate(from: string, to: string) {
      await Promise.resolve()
      if ((open.get(from) ?? 0) > 0 || (open.get(to) ?? 0) > 0) return
      if (now.has(from) && !now.has(to)) put(from, to)
    },
    type: (at: string, words: string) => become(new Map(now).set(at, words)),
    /** What was typed, by the path of its file and whether it is the draft of the file there. */
    words: () =>
      [...now].map(([key, words]) => {
        const [, , , path, ...apart] = JSON.parse(key) as string[]
        return `${String(path)}${apart.length > 0 ? ' (apart)' : ''}: ${String(words)}`
      }),
    /** A tab as whoever draws files has it: it goes with its file, and its draft with it. */
    tab(first: FileSource) {
      const state = { source: first, news: [] as SourceNews[] }
      let stop: () => void = () => undefined
      const follow = (source: FileSource) => {
        stop()
        count(state.source.identity, -1)
        state.source = source
        stop = source.watch(hear)
        count(source.identity, 1)
      }
      const hear = (news: SourceNews) => {
        state.news.push(news)
        if (news.kind !== 'moved') return
        const { identity: from } = state.source
        follow(news.to)
        if (now.has(from) && !now.has(news.to.identity)) put(from, news.to.identity)
      }
      count(first.identity, 1)
      follow(first)
      return Object.assign(state, {
        close() {
          stop()
          count(state.source.identity, -1)
          for (const listener of listeners) listener()
        },
      })
    },
  }
}
