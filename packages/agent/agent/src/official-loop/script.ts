// The official loop as the program facility runs it: the order of the current loop, step by step.
export const OFFICIAL_SCRIPT = `let vetoed = false
for (;;) {
  const { progression } = await (vetoed ? take({ wait: true }) : take())
  vetoed = false
  let reply = await model()
  while (reply.blocked === 'needs-compaction') {
    const before = await extend({ point: 'before_compaction', object: {} })
    if (before.veto !== undefined) return fail({ reason: before.veto, cause: 'cannot-fit' })
    await compact()
    await extend({ point: 'after_compaction', object: {} })
    reply = await model()
  }
  if (reply.rejected !== undefined || reply.lost) continue
  if (reply.blocked === 'extension') {
    vetoed = true
    continue
  }
  if (reply.ok && reply.actions.length > 0) {
    const done = await act({ ids: reply.actions.map(action => action.id) })
    if (done.outcomes.some(outcome => outcome.kind !== 'denied'))
      await extend({
        point: 'batch_ready',
        object: { outcomes: done.outcomes.map(({ id, kind }) => ({ id, kind })) },
      })
    continue
  }
  if (progression === 'continue') continue
  await finish()
}
`
