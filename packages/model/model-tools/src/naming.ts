// Why a model a call names cannot be used: turned off, locked, withdrawn, of another kind, or no name at all.
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import { given } from '@omne-harness/tool-contract/provider'
import { listed, resolved, resolvedOf, type Kind, type Resolved } from './listing.ts'
import type { ModelsCallSource } from './port.ts'
import { SEARCHABLE_KINDS } from './protocol.ts'

const A_KIND: Readonly<Record<Kind, string>> = {
  llm: 'a chat model',
  decisions: 'a decision model',
  live: 'a live model',
  generation: 'a generation model',
  embedding: 'an embedding model',
  rerank: 'a rerank model',
}
const USED_BY: Readonly<Record<Kind, string>> = {
  llm: 'Models chat asks it',
  decisions: 'Models decide asks it',
  live: 'only a live loop starts it',
  generation: 'Models generate asks it',
  embedding: 'Models embed asks it',
  rerank: 'Models rerank asks it',
}
const NEAREST = 3

function distance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, at) => at)
  for (const [row, letter] of [...left].entries()) {
    const next = [row + 1]
    for (const [at, other] of [...right].entries())
      next.push(
        Math.min(
          (previous[at + 1] ?? 0) + 1,
          (next[at] ?? 0) + 1,
          (previous[at] ?? 0) + (letter === other ? 0 : 1),
        ),
      )
    previous = next
  }
  return previous.at(-1) ?? 0
}

function nearest(asked: string, names: readonly string[]): readonly string[] {
  return [...new Set(names)]
    .map(name => ({ name, far: distance(asked.toLowerCase(), name.toLowerCase()) }))
    .filter(({ far }) => far * 2 <= asked.length)
    .toSorted((one, other) => one.far - other.far)
    .slice(0, NEAREST)
    .map(({ name }) => name)
}

const searchOf = (kind: Kind | undefined): string =>
  kind === undefined ? 'Models search lists all' : `Models search with kind "${kind}" lists all`

function unusable(model: string, { reasons }: Resolved, kind: Kind): CallFailure {
  const other = `use another: ${searchOf(kind)}`
  if (reasons.includes('locked'))
    return {
      kind: 'denied',
      why: `the organization of this tenant locked ${model}`,
      change: `Only the organization can unlock it: ${other}`,
    }
  if (reasons.includes('not-enabled'))
    return {
      kind: 'denied',
      why: `${model} is turned off for this tenant`,
      change: `A person turns it on in the model list: ask them, or ${other}`,
    }
  return reasons.length === 0
    ? { kind: 'busy', why: `${model} was changing in the model list`, again: 'now' }
    : { kind: 'closed', why: `${model} is not for a call like this`, instead: other }
}

function unknownName(model: string, names: readonly string[], kind: Kind | undefined): CallFailure {
  const near = nearest(model, names)
  const like = near.length === 0 ? '' : ` the nearest: ${near.join(', ')};`
  const takes =
    names.length === 0
      ? `this tenant has no model of the kind; ${searchOf(undefined)}`
      : `no model has this name;${like} ${searchOf(kind)}`
  return { kind: 'invalid', problems: [{ at: 'model', got: given(model), takes }] }
}

/** Why `model` is not one this call can use; `wanted` is the kind the command needs. */
export async function modelRefused(
  source: ModelsCallSource,
  model: string,
  wanted?: Kind,
): Promise<CallFailure> {
  const all: Readonly<{ kind: Kind; is: Resolved }>[] = []
  for (const kind of SEARCHABLE_KINDS) {
    const read = await listed(source, kind)
    if ('failure' in read) return read.failure
    all.push(...resolvedOf(read.ok).map(is => ({ kind, is })))
  }
  const named = all.filter(({ is }) => is.profile.identity.route === model)
  const own = named.find(({ kind }) => wanted === undefined || kind === wanted)
  if (own !== undefined) return unusable(model, own.is, own.kind)
  const [other] = named
  if (other !== undefined && wanted !== undefined)
    return {
      kind: 'closed',
      why: `${model} is ${A_KIND[other.kind]}, not ${A_KIND[wanted]}`,
      instead: `${USED_BY[other.kind]}, or ${searchOf(wanted)}`,
    }
  for (const kind of wanted === undefined ? SEARCHABLE_KINDS : [wanted]) {
    const read = await resolved(source, kind, model)
    if ('ok' in read && read.ok.kind === 'absent' && read.ok.reason === 'withdrawn')
      return { kind: 'closed', why: `${model} was withdrawn`, instead: searchOf(kind) }
  }
  const names = all.flatMap(({ kind, is }) =>
    wanted === undefined || kind === wanted ? [is.profile.identity.route] : [],
  )
  return unknownName(model, names, wanted)
}
