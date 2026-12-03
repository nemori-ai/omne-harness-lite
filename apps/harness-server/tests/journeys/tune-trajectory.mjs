// How a history of a tuning walk is read (C505): every tool call as `<tool> <command>`, sorted into task,
// disclosure (asking for usage, reading a Skill, looking a point up) and error (the answer says it was not done).
const keyed = (text, key) =>
  text.match(new RegExp(`"key":"${key}","value":\\{"kind":"string","value":"([^"]+)"`, 'u'))?.[1]

/** Every tool call of a history with what it answered first: `done …` or anything else. */
export function trajectory(history) {
  const parts = history.split(/^#\d+ /mu)
  const calls = []
  for (const part of parts) {
    for (const [, tool, callId, rest] of part.matchAll(/\[tool call (\S+) (\S+)\] ([^\n]*)/gu)) {
      const command = keyed(rest, 'command') ?? ''
      const target = tool === 'Tools' ? (keyed(rest, 'name') ?? '') : ''
      calls.push({ tool, command, target, callId })
    }
  }
  const heads = [...history.matchAll(/^#\d+ message\.tool: [^\n]*\n\s+([^\n]*)/gmu)].map(m =>
    m[1].trim(),
  )
  return calls.map((call, index) => {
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
}
