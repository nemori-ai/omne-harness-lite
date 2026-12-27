/** However many ask of the same at once, it is looked at once at a time: who asks while that goes on gets the one look that begins after it, and never one that began before the question. */
export function oneBehind<T>() {
  const running = new Map<string, Readonly<{ now: Promise<T>; next: Promise<T> | null }>>()

  function begin(key: string, look: () => Promise<T>): Promise<T> {
    const now = look()
    running.set(key, { now, next: null })
    const over = () => {
      if (running.get(key)?.now === now) running.delete(key)
    }
    now.then(over, over)
    return now
  }

  return (key: string, look: () => Promise<T>): Promise<T> => {
    const at = running.get(key)
    if (at === undefined) return begin(key, look)
    if (at.next !== null) return at.next
    const after = () => begin(key, look)
    const next = at.now.then(after, after)
    running.set(key, { now: at.now, next })
    return next
  }
}
