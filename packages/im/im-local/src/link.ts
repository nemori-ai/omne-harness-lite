import type { AccountInUse, Im, Owed, PersonDesk } from '@omne-harness/im'
import {
  listensTo,
  type AccountFault,
  type AccountStanding,
  type ImLink,
  type ImProvider,
  type LinkInput,
} from '@omne-harness/im-contract'
import type { ImPolicy } from './policy.ts'

export type Timers = Readonly<{ after(delayMs: number, fire: () => void): () => void }>
export type LinkDeps = Readonly<{
  im: Pick<Im, 'hearing' | 'goingOn' | 'noteOf' | 'notes'>
  policy: ImPolicy['link']
  clock: Readonly<{ now(): string }>
  timers: Timers
  mayLeave(): Promise<void>
  person: Pick<PersonDesk, 'opens' | 'asks' | 'pressed'>
  report(error: unknown): void
}>

const faultsOf = (error: unknown): readonly AccountFault[] => {
  const { fault } = (error ?? {}) as Readonly<{ fault?: AccountFault }>
  return [fault ?? { kind: 'unreachable', what: null }]
}

const boundUnder = (platform: string, team: string | null): string =>
  team === null ? platform : `${platform}/${team}`

async function goesOn(
  { im, person }: Pick<LinkDeps, 'im' | 'person'>,
  tenant: string,
  account: string,
): ReturnType<LinkInput['goingOn']> {
  const read = await im.goingOn(tenant, account)
  // Until it is known where the last word to a group went, neither is it which thread to ask for.
  if (read.kind !== 'read' || read.value.some(({ isUnsettled }) => isUnsettled))
    throw new Error('what goes on cannot be told yet')
  const cards = await person.asks(tenant, account)
  if (cards.kind !== 'read') throw new Error('what is asked of the person cannot be told yet')
  const talks = read.value.map(({ exchange: { place, topic }, sent }) => ({
    place: place.id,
    topic,
    sent,
  }))
  return cards.value.length === 0
    ? talks
    : [{ place: null, topic: null, sent: cards.value }, ...talks]
}

const notHearing = (account: string, place: string, since: string): Owed => ({
  id: `not-hearing/${account}/${since}`,
  kind: 'not-hearing',
  exchange: null,
  place,
  who: '',
  text: '',
  at: since,
})

/** One account as it is used: linked while it can be, tried again while it cannot, and told of when nothing was heard for a while. */
export function createAccountLink(
  { im, policy, clock, timers, mayLeave, person, report }: LinkDeps,
  tenant: string,
  use: AccountInUse,
  { provider, isOfDeployment }: Readonly<{ provider: ImProvider; isOfDeployment: boolean }>,
) {
  const stop = new AbortController()
  const { account, options, keys } = use
  const access = { account, options, keys, signal: stop.signal }
  let link: ImLink | null = null
  let failed = 0
  let name: string | null = null
  let boundAs: string | null = null
  let told = ''
  let again = (): void => {}
  let tells = (): void => {}
  let leaves = (): Promise<void> => Promise.resolve()
  let working: Promise<void> = Promise.resolve()

  async function stands(
    state: AccountStanding['state'],
    faults: readonly AccountFault[] = [],
    owes: readonly Owed[] = [],
  ): Promise<void> {
    const print = JSON.stringify([state, faults])
    if (stop.signal.aborted || print === told) return
    told = print
    const standing = { state, faults, name, since: clock.now(), boundAs }
    await im.notes(tenant, account, { standing }, owes)
  }
  /** Nothing can be heard from now on. Said once, and only where something was heard before. */
  function goesAway(): void {
    const since = clock.now()
    tells()
    tells = timers.after(policy.awayMs, () => {
      im.notes(tenant, account, {}, [notHearing(account, provider.form.title, since)]).catch(report)
    })
  }
  let spoken = 0
  /** Said to them alone, once. Whether it arrived is not looked into: it is no word to a colleague, and nothing waits for it. */
  const says = (to: string, text: string): void => {
    const id = `says/${account}/${clock.now()}/${String((spoken += 1))}`
    mayLeave()
      .then(() =>
        provider.send({ ...access, id, to: { place: null, person: to, topic: null }, text }),
      )
      .catch(report)
  }
  function triesLater(): void {
    if (stop.signal.aborted) return
    const ms = Math.min(policy.againMs * 2 ** failed, policy.againAtMostMs)
    failed += 1
    again()
    again = timers.after(ms, start)
  }
  const does = (work: () => Promise<void>): void => {
    working = working.then(() => (stop.signal.aborted ? undefined : work())).catch(report)
  }

  async function links(): Promise<void> {
    // What is wrong stays told while it is tried again.
    if (told === '') await stands('linking')
    const checked = await provider.check(access)
    if (checked.kind === 'fault' || use.person === '') {
      const unnamed = use.person === '' ? [{ kind: 'key-missing', what: 'person' } as const] : []
      await stands('fault', [...unnamed, ...(checked.kind === 'fault' ? checked.faults : [])])
      return triesLater()
    }
    const { self } = checked
    name = self.name
    const note = await im.noteOf(tenant, account)
    if (note.kind !== 'read') return triesLater()
    const asPerson = provider.about.speaksAs === 'person'
    boundAs = isOfDeployment && !asPerson ? boundUnder(use.platform, self.team) : null
    const on = { use, self: self.id, asPerson, boundAs, says }
    const { cursor } = note.value
    const input: LinkInput = {
      ...access,
      cursor,
      taken: (heard, at) => im.hearing.taken(tenant, on, heard, at),
      async pressed(press) {
        if (boundAs !== null) await person.pressed(tenant, { use }, press)
      },
      moved: (place, now) =>
        now === 'out' ? im.hearing.removed(tenant, account, place) : Promise.resolve(),
      goingOn: () => goesOn({ im, person }, tenant, account),
      state(now) {
        if (now === 'linked') tells()
        else goesAway()
        does(() => stands(now))
      },
      lost(fault) {
        goesAway()
        does(async () => {
          await link?.close()
          link = null
          await stands('fault', [fault])
          triesLater()
        })
      },
    }
    const made = await listensTo(provider, input, {
      everyMs: policy.pullMs,
      atMostMs: policy.againAtMostMs,
      after: timers.after,
    })
    link = made
    failed = 0
    if (boundAs !== null) {
      await leaves()
      if (stop.signal.aborted) return
      leaves = person.opens(tenant, { use, boundAs, provider, signal: stop.signal, says })
    }
    tells()
    if (cursor === null) await im.notes(tenant, account, { cursor: made.cursor() })
    await stands('linked')
  }

  function start(): void {
    does(() =>
      links().catch(async error => {
        await stands('fault', faultsOf(error))
        triesLater()
      }),
    )
  }
  start()

  return {
    async close(): Promise<void> {
      again()
      tells()
      stop.abort()
      await leaves()
      const held = link
      await held?.close()
      await working
      // It may have been on its way while this was called.
      const last = link
      link = null
      if (last !== held) await last?.close()
      const cursor = last?.cursor() ?? null
      if (cursor !== null) await im.notes(tenant, account, { cursor, standing: null })
    },
  }
}
export type AccountLink = ReturnType<typeof createAccountLink>
