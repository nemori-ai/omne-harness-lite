// The official loop as the program facility runs it: the order of the current loop, step by step.
export const OFFICIAL_SCRIPT = `for (;;) {
  const { progression } = await take()
  let reply = await model()
  while (reply.blocked === 'needs-compaction') {
    const before = await extend({ point: 'before_compaction', object: {} })
    if (before.veto !== undefined) return fail(before.veto)
    await compact()
    await extend({ point: 'after_compaction', object: {} })
    reply = await model()
  }
  if (reply.rejected !== undefined || reply.lost) continue
  if (reply.ok && reply.actions.length > 0) {
    const done = await act({ ids: reply.actions.map(action => action.id) })
    if (done.outcomes.some(outcome => outcome.kind !== 'denied'))
      await extend({ point: 'batch_ready', object: done })
    continue
  }
  if (progression === 'continue') continue
  await finish()
}
`
