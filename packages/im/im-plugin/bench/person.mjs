// What the person does in the application, as both stands do it: each answer is read, and each setting is written over what was read.
export const sleep = ms => new Promise(done => setTimeout(done, ms))

export const ok = (what, answer) => {
  if (answer.outcome !== 'succeeded') throw new Error(`${what}: ${JSON.stringify(answer)}`)
  return answer.body
}
export const until = async (what, read, holds, ms = 60_000) => {
  const end = Date.now() + ms
  for (;;) {
    const now = await read()
    if (holds(now)) return now
    if (Date.now() > end) throw new Error(`waited too long for ${what}`)
    await sleep(500)
  }
}

let writes = 0
/** Writes one setting of an asset over what stands there now. */
export async function sets({ assets }, tenant, [category, name], item, value) {
  const at = { tenant, owner: { kind: 'asset', category, name }, item }
  const before = ok(item, await assets['describe-setting'](at))
  const expectedRevision = before.item.revision
  const operation = `sets-${String((writes += 1))}`
  ok(item, await assets['set-setting']({ ...at, operation, expectedRevision, value }))
}
export const secret = given => ({ kind: 'secret', secret: given })
export const words = given => ({ kind: 'ordinary', value: { kind: 'string', value: given } })
/** Lets one thing of the IM go without the person, for one place. */
export const lets = (clients, tenant, item, target) =>
  sets(clients, tenant, ['tool', 'IM'], item, { kind: 'permission', pick: 'auto', target })
