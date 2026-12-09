// How a history of a tuning walk is read (C505): every tool call as `<tool> <command>`, sorted into task,
// disclosure (asking for usage, reading a Skill, looking a point up) and error (the answer says it was not done).
const keyed = (text, key) =>
  text.match(new RegExp(`"key":"${key}","value":\\{"kind":"string","value":"([^"]+)"`, 'u'))?.[1]
const BACKGROUND_FAILED =
  /^#\d+ message\.system_reminder: This is background call \S+ \((\S+) (\S+?):?[ )][^\n]*\n\s+The background call \S+ failed[^\n]*?: ([^\n]*)/gmu

/** Every tool call of a history with what it answered first: `done …` or anything else.
 * With `background`, a call that went on in the background and failed there is an error too (C501). */
export function trajectory(history, { background = false } = {}) {
  const calls = []
  for (const match of history.matchAll(/\[tool call (\S+) (\S+)\] ([^\n]*)/gu)) {
    const [, tool, callId, rest] = match
    const command = keyed(rest, 'command') ?? ''
    const target = tool === 'Tools' ? (keyed(rest, 'name') ?? '') : ''
    calls.push({ tool, command, target, callId, at: match.index })
  }
  const heads = [...history.matchAll(/^#\d+ message\.tool: [^\n]*\n\s+([^\n]*)/gmu)].map(m =>
    m[1].trim(),
  )
  const read = calls.map((call, index) => {
    const head = heads[index] ?? ''
    const disclosure =
      call.command === 'help' ||
      call.tool === 'Skills' ||
      (call.tool === 'Tools' && call.command !== 'execute') ||
      call.tool === 'OmneExtensionPoints'
    // An answer that is a value (a JSON text), the `OK` of a forwarded call, or the notice that the call went on in the background is no refusal;
    // one that is neither of these nor `done` says why it was not done.
    const error = !/^(done\b|OK\b|[{["]|The call \S+ started in the background)/u.test(head)
    return {
      ...call,
      head: head.slice(0, 160),
      class: error ? 'error' : disclosure ? 'disclosure' : 'task',
    }
  })
  if (background)
    for (const found of history.matchAll(BACKGROUND_FAILED)) {
      const [, tool, command, why] = found
      const call = read.findLast(
        each =>
          each.at < found.index &&
          each.tool === tool &&
          each.command === command &&
          each.head.startsWith('The call ') &&
          each.class !== 'error',
      )
      if (call !== undefined) Object.assign(call, { class: 'error', head: why.slice(0, 160) })
    }
  return read.map(({ at: _at, ...call }) => call)
}
