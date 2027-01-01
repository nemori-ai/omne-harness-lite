/** One pass of a key at a time. Asked while a pass runs, the key gets one more after it, and that one answers everyone who asked meanwhile. */
export function inTurn<K, V>(pass: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const turns = new Map<K, { running: Promise<V>; next?: Promise<V> }>()
  const start = (key: K): Promise<V> => {
    const turn: { running: Promise<V>; next?: Promise<V> } = { running: pass(key) }
    turns.set(key, turn)
    const ended = () => {
      if (turn.next === undefined) turns.delete(key)
    }
    turn.running.then(ended, ended)
    return turn.running
  }
  return key => {
    const turn = turns.get(key)
    if (turn === undefined) return start(key)
    const after = () => start(key)
    return (turn.next ??= turn.running.then(after, after))
  }
}

/** Answers null, and starts nothing, while the run of the same key asked for before still goes: that one is left to end, and no other key waits for it. */
export function alone<K, V>(run: (key: K) => Promise<V>): (key: K) => Promise<V | null> {
  const running = new Set<K>()
  return async key => {
    if (running.has(key)) return null
    running.add(key)
    try {
      return await run(key)
    } finally {
      running.delete(key)
    }
  }
}
