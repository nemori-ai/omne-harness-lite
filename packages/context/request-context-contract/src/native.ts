import type { ContentBlock } from '@omne-harness/content-block'
import { judgeMediaType, type Modality } from '@omne-harness/modality'

/** What a block asks of a model to be taken as it is: a modality, or a file type the model lists. */
export type Need = Readonly<{ modality: Modality }> | Readonly<{ fileType: string }>

/** The modalities a model takes and the file types it lists, as far as taking a block as it is goes. */
export type TakenAsItIs = Readonly<{ input: readonly Modality[]; fileTypes?: readonly string[] }>

export const WORDS: Need = { modality: 'text' }

export function needOf(mediaType: string): Need {
  const judged = judgeMediaType(mediaType)
  if ('rejected' in judged) return { fileType: mediaType }
  const { modality } = judged.ok
  if (modality === null) return { fileType: judged.ok.mediaType }
  return { modality: modality === 'video' ? 'image' : modality }
}

export function needOfBlock(block: ContentBlock): Need {
  if (block.kind === 'text' || block.kind === 'thinking') return WORDS
  return needOf('ref' in block ? block.ref.mediaType : block.mediaType)
}

export function takes(capability: TakenAsItIs, need: Need): boolean {
  if ('fileType' in need) return capability.fileTypes?.includes(need.fileType) ?? false
  return capability.input.includes(need.modality)
}

/** Whether a model takes a block as it is; a video is taken as its frames. */
export const takesNatively = (capability: TakenAsItIs, block: ContentBlock): boolean =>
  takes(capability, needOfBlock(block))
