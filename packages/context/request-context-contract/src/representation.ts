import type * as M from '@omne-harness/model-contract'
import {
  judgeContentBlock,
  type ContentBlock,
  type BlockId,
  type ContentReference,
  type InconvertibleReason,
  type SliceOrigin,
} from '@omne-harness/content-block'
import { judgeModelMessage } from '@omne-harness/model-contract/provider'
import type { Message, MessageId, MessagePart } from '@omne-harness/message'
import { judgeMediaType, type Modality } from '@omne-harness/modality'
import type { RepresentationChoice, RepresentationOption } from './values.js'
import type { RepresentationPolicyPort } from './ports.js'
import { blockIdentity, textBlock, nonEmpty } from './internal.js'
import { isFrozenMessage } from './frozen-messages.js'

/** What a model takes as it is: the input modalities of its profile and the file types it lists. */
export type NativeCapability = Pick<M.ModelProfileDefinition<'llm'>, 'input' | 'fileTypes'>
export type RepresentationResult =
  | Readonly<{
      kind: 'chosen'
      choices: readonly RepresentationChoice[]
      messages: readonly Message[]
      modality: M.ModalityRequirement | null
      deferred: readonly ContentReference[]
    }>
  | Readonly<{ kind: 'unavailable'; reason: 'modality'; block: BlockId; message: MessageId }>

type Need = Readonly<{ modality: Modality }> | Readonly<{ fileType: string }>
export type BlockPosition = Readonly<{ message: MessageId; block: BlockId; needs: Need }>
export type NativeRequirement = Readonly<{
  modalities: readonly Modality[]
  fileTypes: readonly string[]
  blocks: readonly BlockPosition[]
}>

const WORDS: Need = { modality: 'text' }

function modalityOf(mediaType: string): Modality | null {
  const judged = judgeMediaType(mediaType)
  return 'rejected' in judged ? null : judged.ok.modality
}
function needOf(mediaType: string): Need {
  const judged = judgeMediaType(mediaType)
  if ('rejected' in judged) return { fileType: mediaType }
  const { modality } = judged.ok
  if (modality === null) return { fileType: judged.ok.mediaType }
  return { modality: modality === 'video' ? 'image' : modality }
}
function needOfBlock(block: ContentBlock): Need {
  if (block.kind === 'text' || block.kind === 'thinking') return WORDS
  return needOf('ref' in block ? block.ref.mediaType : block.mediaType)
}
function takes(capability: NativeCapability, need: Need): boolean {
  if ('fileType' in need) return capability.fileTypes?.includes(need.fileType) ?? false
  const input: readonly Modality[] = capability.input
  return input.includes(need.modality)
}

export function modalityOfBlock(block: ContentBlock): Modality | null {
  if (block.kind === 'text' || block.kind === 'thinking') return 'text'
  return modalityOf('ref' in block ? block.ref.mediaType : block.mediaType)
}

type RepresentationInput = Readonly<{
  messages: readonly Message[]
  capability: NativeCapability
  policy: RepresentationPolicyPort
  seen?: readonly MessageId[]
}>
type Candidate = Readonly<{
  option: RepresentationOption
  parts: readonly ContentBlock[]
  deferred: readonly ContentReference[]
  needs: readonly Need[]
}>

type Referring = Extract<ContentBlock, { ref: ContentReference }>
type Position = Readonly<{ message: MessageId; block: BlockId }>

const UNREADABLE: Readonly<Record<InconvertibleReason, string>> = {
  encrypted: 'This file could not be read: it is encrypted.',
  damaged: 'This file could not be read: it is damaged.',
  'no-text': 'This file has no text that could be taken out of it, as with a scan.',
}

function wordsOf({ transcript, snapshot }: Referring): string | null {
  if (transcript !== null && transcript !== '') return transcript
  if (snapshot?.outcome !== 'inconvertible' || snapshot.reason === undefined) return null
  return UNREADABLE[snapshot.reason]
}

function fallbacksOf(block: Referring) {
  const made = block.snapshot?.outcome === 'converted' ? block.snapshot : null
  return { others: made?.others ?? [], inline: wordsOf(block), kept: made?.text ?? null }
}

const REFERENCE_KIND: Partial<Record<Modality, 'image' | 'voice'>> = {
  image: 'image',
  voice: 'voice',
}
function referenceBlock(ref: ContentReference, identity: unknown): ContentBlock {
  const modality = modalityOf(ref.mediaType)
  const kind = (modality === null ? undefined : REFERENCE_KIND[modality]) ?? 'file'
  return { kind, ...blockIdentity(identity), ref, transcript: null }
}

function original(block: ContentBlock, capability: NativeCapability): Candidate | null {
  const need = needOfBlock(block)
  if (!takes(capability, need)) return null
  return {
    option: 'original',
    parts: [block],
    deferred: 'ref' in block ? [block.ref] : [],
    needs: [need],
  }
}
/** A representation kept in a content reference stands in as a reference block of its own. */
function standIn(
  option: 'derived' | 'transcript',
  ref: ContentReference | null | undefined,
  at: Position,
  capability: NativeCapability,
): Candidate | null {
  if (ref === null || ref === undefined) return null
  const need = needOf(ref.mediaType)
  if (!takes(capability, need)) return null
  const part = referenceBlock(ref, { ...at, representation: option })
  return { option, parts: [part], deferred: [ref], needs: [need] }
}
const NOUN: Readonly<Record<Referring['kind'], string>> = {
  image: 'image',
  voice: 'voice recording',
  file: 'file',
}
const nounOf = (block: Referring) =>
  block.kind === 'file' && modalityOf(block.ref.mediaType) === 'video' ? 'video' : NOUN[block.kind]
function written({ storage, key, mediaType, bytes, digest }: ContentReference): string {
  return JSON.stringify({ storage, key, mediaType, bytes, digest })
}
function referenceLine(block: Referring): ContentBlock {
  const at = { block: block.id, representation: 'reference' }
  return textBlock(`Content reference of the ${nounOf(block)} above: ${written(block.ref)}`, at)
}

type SliceNote = Readonly<{
  of: ContentReference
  modality: Modality | null
  start: number
  end: number
  at: Position
}>
const counted = (n: number, one: string, many: string) =>
  n === 0 ? null : n === 1 ? `1 ${one}` : `${String(n)} ${many}`
function noteText(first: SliceNote, run: readonly SliceNote[], seen: boolean): string {
  const frames = run.filter(each => each.modality === 'image').length
  const sounds = run.filter(each => each.modality === 'voice').length
  const what = [
    counted(frames, 'frame', 'frames'),
    sounds === 1 ? 'the sound' : counted(sounds, 'sound', 'sounds'),
    counted(run.length - frames - sounds, 'part', 'parts'),
  ]
    .filter(each => each !== null)
    .join(' and ')
  const start = Math.min(...run.map(each => each.start))
  const end = Math.max(...run.map(each => each.end))
  const span =
    start === end ? `at ${String(start)} s` : `from ${String(start)} s to ${String(end)} s`
  const source = `the ${modalityOf(first.of.mediaType) ?? 'medium'} ${written(first.of)} ${span}`
  const [was, is, it] = run.length === 1 ? ['was', 'is', 'it'] : ['were', 'are', 'they']
  if (seen)
    return `[${what} of ${source} ${was} read earlier and ${is} left out here; ${it} can be read again.]`
  const taken = [frames > 0 ? 'images' : null, sounds > 0 ? 'sound' : null].filter(Boolean)
  const kinds = taken.length === 0 ? 'this content' : taken.join(' or ')
  return `[${what} of ${source}: this model does not take ${kinds}; ${it} can be read again by a model that does.]`
}
const sameSource = (a: SliceNote, b: SliceNote) => written(a.of) === written(b.of)
function words(block: Referring, at: Position, capability: NativeCapability): Candidate | null {
  const { inline, kept } = fallbacksOf(block)
  if (inline === null) return standIn('transcript', kept, at, capability)
  if (!takes(capability, WORDS)) return null
  const part = textBlock(inline, { ...at, representation: 'transcript' })
  return { option: 'transcript', parts: [part], deferred: [], needs: [WORDS] }
}

/** The rows of the table one block can take with this model, in the order of the table. */
function candidatesOf(
  message: Message,
  block: ContentBlock,
  capability: NativeCapability,
): readonly Candidate[] {
  const first = original(block, capability)
  if (!('ref' in block)) return first === null ? [] : [first]
  const at = { message: message.id, block: block.id }
  const other = fallbacksOf(block).others.find(ref => takes(capability, needOf(ref.mediaType)))
  const rows = [first, standIn('derived', other, at, capability), words(block, at, capability)]
  return rows.filter(row => row !== null)
}

type ChosenPart = Readonly<{
  kind: 'selected'
  parts: readonly MessagePart[]
  choice: RepresentationChoice | null
  needs: readonly Need[]
  deferred: readonly ContentReference[]
  note?: SliceNote
}>
type Unavailable = Extract<RepresentationResult, { kind: 'unavailable' }>

function noted(message: Message, block: Referring, slice: SliceOrigin): ChosenPart {
  return {
    kind: 'selected',
    parts: [],
    needs: [WORDS],
    deferred: [],
    note: {
      of: slice.of,
      modality: modalityOf(block.ref.mediaType),
      start: slice.at.start,
      end: slice.at.end,
      at: { message: message.id, block: block.id },
    },
    choice: {
      message: message.id,
      block: block.id,
      choice: 'slice-note',
      source: null,
      mediaType: block.ref.mediaType,
    },
  }
}

const MEDIA_WORDS: Readonly<Partial<Record<Modality, string>>> = {
  image: 'images',
  voice: 'sound',
  video: 'images',
}
function mediaNoted(message: Message, block: Referring): ChosenPart {
  const modality = modalityOf(block.ref.mediaType)
  const takes =
    (modality === null ? undefined : MEDIA_WORDS[modality]) ?? `${block.ref.mediaType} files`
  const text = `[The ${nounOf(block)} ${written(block.ref)} that came back here is left out: this model does not take ${takes}; a model that does sees it.]`
  return {
    kind: 'selected',
    parts: [
      textBlock(text, { message: message.id, block: block.id, representation: 'media-note' }),
    ],
    needs: [WORDS],
    deferred: [],
    choice: {
      message: message.id,
      block: block.id,
      choice: 'media-note',
      source: null,
      mediaType: block.ref.mediaType,
    },
  }
}

function choosePart(
  message: Message,
  part: MessagePart,
  input: RepresentationInput,
  seen: boolean,
): ChosenPart | Unavailable {
  const parsed = judgeContentBlock(part)
  if ('rejected' in parsed)
    return { kind: 'selected', parts: [part], choice: null, needs: [], deferred: [] }
  const block = parsed.ok
  const cut = 'ref' in block && block.slice !== undefined ? { block, slice: block.slice } : null
  if (cut !== null && seen) return noted(message, cut.block, cut.slice)
  const candidates = block.visibility.toModel ? candidatesOf(message, block, input.capability) : []
  const option = input.policy.choose({ block, available: candidates.map(each => each.option) })
  const taken = candidates.find(each => each.option === option)
  if (taken === undefined && cut !== null) return noted(message, cut.block, cut.slice)
  if (taken === undefined && message.role !== 'user' && 'ref' in block)
    return mediaNoted(message, block)
  if (taken === undefined)
    return { kind: 'unavailable', reason: 'modality', message: message.id, block: block.id }
  const snapshot = 'ref' in block ? block.snapshot : undefined
  const converted = taken.option !== 'original' && snapshot !== undefined
  return {
    kind: 'selected',
    parts: 'ref' in block ? [...taken.parts, referenceLine(block)] : taken.parts,
    needs: taken.needs,
    deferred: taken.deferred,
    choice: {
      message: message.id,
      block: block.id,
      choice: taken.option,
      source: converted ? { definition: snapshot.definition, engine: snapshot.engine } : null,
      mediaType:
        'ref' in block ? block.ref.mediaType : 'mediaType' in block ? block.mediaType : null,
    },
  }
}

function requirementOf(
  needs: readonly Need[],
  policy: RepresentationPolicyPort,
): M.ModalityRequirement | null {
  const modalities = [
    ...new Set(needs.flatMap(need => ('modality' in need ? [need.modality] : []))),
  ]
  const fileTypes = [...new Set(needs.flatMap(need => ('fileType' in need ? [need.fileType] : [])))]
  if (!nonEmpty(modalities) && fileTypes.length === 0) return null
  return {
    modalities: nonEmpty(modalities) ? modalities : ['text'],
    ...(fileTypes.length === 0 ? {} : { fileTypes }),
    source: {
      owner: 'request-context-contract',
      record: 'representation',
      revision: '1',
      digest: policy.identity.digest,
    },
  }
}

type ChosenMessage = Readonly<{
  message: Message
  choices: readonly RepresentationChoice[]
  deferred: readonly ContentReference[]
  needs: readonly Need[]
}>

const chosenFor = new WeakMap<Message, Readonly<{ key: string; chosen: ChosenMessage }>>()

function chooseMessage(
  message: Message,
  input: RepresentationInput,
  key: string,
  seen: boolean,
): ChosenMessage | Unavailable {
  const kept = chosenFor.get(message)
  if (kept !== undefined && kept.key === key) return kept.chosen
  const blocks: MessagePart[] = []
  const choices: RepresentationChoice[] = []
  const deferred: ContentReference[] = []
  const needs: Need[] = []
  let run: SliceNote[] = []
  const close = () => {
    const [first] = run
    if (first !== undefined)
      blocks.push(
        textBlock(noteText(first, run, seen), { ...first.at, representation: 'slice-note' }),
      )
    run = []
  }
  for (const part of message.blocks) {
    const chosen = choosePart(message, part, input, seen)
    if (chosen.kind === 'unavailable') return chosen
    const { note } = chosen
    if (note === undefined || (run[0] !== undefined && !sameSource(run[0], note))) close()
    if (note !== undefined) run.push(note)
    blocks.push(...chosen.parts)
    deferred.push(...chosen.deferred)
    needs.push(...chosen.needs)
    if (chosen.choice !== null) choices.push(chosen.choice)
  }
  close()
  const judged = judgeModelMessage({ ...message, blocks })
  if ('failure' in judged)
    throw new Error(`Representation policy produced an invalid message: ${judged.failure.reason}`)
  const chosen = { message: judged.ok, choices, deferred, needs }
  if (isFrozenMessage(message)) chosenFor.set(message, { key, chosen })
  return chosen
}

/** Reads the messages only: the same history and the same capability choose the same (CX-48). */
export function chooseRepresentations(input: RepresentationInput): RepresentationResult {
  const key = JSON.stringify([
    input.policy.identity.digest,
    input.capability.input,
    input.capability.fileTypes,
  ])
  const choices: RepresentationChoice[] = []
  const messages: Message[] = []
  const deferred: ContentReference[] = []
  const needs: Need[] = []
  const seen = new Set(input.seen)
  for (const message of input.messages) {
    const answered = seen.has(message.id)
    const chosen = chooseMessage(message, input, answered ? `${key}|seen` : key, answered)
    if ('kind' in chosen) return chosen
    messages.push(chosen.message)
    choices.push(...chosen.choices)
    deferred.push(...chosen.deferred)
    needs.push(...chosen.needs)
  }
  return {
    kind: 'chosen',
    choices,
    messages,
    deferred,
    modality: requirementOf(needs, input.policy),
  }
}

function standsAlone(block: ContentBlock): boolean {
  if (block.kind === 'text' || block.kind === 'thinking' || !block.visibility.toModel) return false
  if (!('ref' in block)) return true
  const { others, inline, kept } = fallbacksOf(block)
  return others.length === 0 && inline === null && kept === null
}

/** What a history asks of a model natively: the blocks a person sent that have no other representation and no words; what a tool returned is noted when unread, never required. */
export function nativeRequirement(messages: readonly Message[]): NativeRequirement {
  const blocks: BlockPosition[] = []
  for (const message of messages.filter(each => each.role === 'user'))
    for (const part of message.blocks) {
      const parsed = judgeContentBlock(part)
      if ('ok' in parsed && standsAlone(parsed.ok))
        blocks.push({ message: message.id, block: parsed.ok.id, needs: needOfBlock(parsed.ok) })
    }
  const needs = blocks.map(each => each.needs)
  return {
    modalities: [...new Set(needs.flatMap(need => ('modality' in need ? [need.modality] : [])))],
    fileTypes: [...new Set(needs.flatMap(need => ('fileType' in need ? [need.fileType] : [])))],
    blocks,
  }
}

/** The blocks of a requirement a model does not take: the ones to name when it is not selectable. */
export function unmetBy(
  requirement: NativeRequirement,
  capability: NativeCapability,
): readonly BlockPosition[] {
  return requirement.blocks.filter(each => !takes(capability, each.needs))
}
