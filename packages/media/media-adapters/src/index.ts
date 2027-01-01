import type { Custody, Preprocess, Representations } from '@omne-harness/media-contract'
import type { IntakeProcessor, IntakeVerdict } from '@omne-harness/session-contract'
import { written } from './written.ts'

export {
  createDeliveredSource,
  DELIVERED_MENTION_SOURCE,
  type DeliveredFile,
  type DeliveredPorts,
} from './delivered-source.ts'
export { createModelMediaSource } from './model-source.ts'
export { createLoopMedia, type LoopMediaReads } from './loop-media.ts'
export { createToolMediaStore } from './tool-store.ts'
export { createVideoReader } from './video-reader.ts'
export {
  createResultRepresentations,
  type ResultRepresentationReads,
} from './result-representations.ts'
export { createSoundExtractor, type ExtractedSound } from './sound-extractor.ts'
export { createModelProductStore } from './model-store.ts'
export {
  CONVERTER_CATEGORY,
  converterBodyContract,
  converterCategoryDisplay,
  parseConverterBody,
  type ConverterBody,
  type ConverterBodyRejection,
} from './converter-category.ts'
export {
  createConverterDefinitions,
  type ConverterChoices,
  type ConverterLayers,
} from './converter-definitions.ts'
export {
  CONVERTER_CHOICES_ITEM,
  converterChoicesIn,
  converterSettings,
} from './converter-setting.ts'

export const REFERENCES_PROCESSOR = 'media.references'

type Screening<P> = Parameters<IntakeProcessor<P>['run']>[0]
type Block = Screening<unknown>['effective']['blocks'][number]

type IntakeMedia = Readonly<{
  custody: Pick<Custody, 'hold'>
  representations: Pick<Representations, 'read'>
}>
type Verdict = IntakeVerdict
const NO_MEDIUM = 'the content reference names no medium of this tenant that is ready'

/** A medium goes into an input only once its preprocessing has ended: done, or nothing to do. */
function unready(state: Preprocess, block: Block['id']): Verdict | null {
  if (state.kind === 'not-started' || state.kind === 'running')
    return {
      kind: 'block',
      block,
      reason: 'the medium is not ready: its preprocessing has not ended',
    }
  if (state.kind === 'failed')
    return { kind: 'block', block, reason: `preparing the medium failed: ${state.reason}` }
  return null
}

/** Whether what a source brings goes in as it is: held, with what was made of it so far, and nobody waits for its preprocessing. */
export type ComesUnprepared = (source: string) => boolean

/** Holds every medium an input refers to before it is written; gives its facts (ME-4) and snapshot (I-5). */
export function createReferencesProcessor<P>(
  media: () => IntakeMedia | undefined,
  comesUnprepared: ComesUnprepared = () => false,
): IntakeProcessor<P> {
  type Referring = Extract<Block, { ref: unknown }>
  type Taken = Readonly<{ block: Block }> | Readonly<{ verdict: IntakeVerdict }>
  const stop = (verdict: IntakeVerdict): Taken => ({ verdict })

  /** One block that refers to a medium: what goes into the input in its place, or why the input does not go. */
  async function referred(
    block: Referring,
    { request, access, source }: Screening<P>,
  ): Promise<Taken> {
    const face = media()
    if (face === undefined)
      return stop({ kind: 'unavailable', diagnostic: 'the custody of media is not there' })
    const { tenant } = access
    const read = await face.representations.read({ tenant, ref: block.ref })
    if ('failure' in read) return stop({ kind: 'block', block: block.id, reason: NO_MEDIUM })
    const refused = comesUnprepared(source) ? null : unready(read.ok, block.id)
    if (refused !== null) return stop(refused)
    const holder = {
      owner: REFERENCES_PROCESSOR,
      work: access.session,
      position: request.input,
      purpose: 'input',
    }
    const held = await face.custody.hold({ tenant, ref: block.ref, holder })
    if ('failure' in held)
      return stop(
        held.failure.kind === 'invalid-reference'
          ? { kind: 'block', block: block.id, reason: NO_MEDIUM }
          : { kind: 'unavailable', diagnostic: `the hold answered ${held.failure.kind}` },
      )
    const done = read.ok.kind === 'done' ? written(read.ok.representation) : {}
    const { slice: _claimed, ...sent } = block as Referring & { slice?: unknown }
    return { block: { ...sent, facts: held.ok.facts, ...done } as Block }
  }

  async function run(screening: Screening<P>): Promise<IntakeVerdict> {
    const { effective } = screening
    const blocks: Block[] = []
    for (const block of effective.blocks) {
      const taken: Taken = 'ref' in block ? await referred(block, screening) : { block }
      if ('verdict' in taken) return taken.verdict
      blocks.push(taken.block)
    }
    if (!blocks.some(block => 'ref' in block)) return { kind: 'pass' }
    // The same blocks in the same order, each of its own kind: still a message of its role.
    return { kind: 'pass', effective: { ...effective, blocks } as unknown as typeof effective }
  }
  return { name: REFERENCES_PROCESSOR, run }
}
