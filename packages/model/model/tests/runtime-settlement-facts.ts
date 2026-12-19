import { writeJsonText } from '@omne-harness/json-text'
import { growingContentOf, type ResultPart } from '@omne-harness/model-contract'
import type { TransportFact } from '@omne-harness/model-contract/provider'

export function resultFacts(parts: readonly ResultPart[]): TransportFact[] {
  return parts.flatMap((part, position): TransportFact[] => {
    const index = String(position)
    if (part.kind === 'partial')
      return [
        { kind: 'block-open', index, mode: 'replace', ...growingContentOf(part) },
        { kind: 'block-replace', index, value: part.value },
        ...part.trims.map(trim => ({ kind: 'trim' as const, index, ...trim })),
      ]
    const block = part.block
    if (block.kind === 'image' || block.kind === 'file')
      return [{ kind: 'block-seal', index, block }]
    return [
      {
        kind: 'block-open',
        index,
        mode: 'replace',
        ...(block.kind === 'tool_call'
          ? { content: 'tool-arguments', tool: block.name }
          : {
              content:
                block.kind === 'text' ? 'text' : block.kind === 'thinking' ? 'thinking' : 'voice',
            }),
      },
      {
        kind: 'block-replace',
        index,
        value:
          block.kind === 'tool_call'
            ? writeJsonText(block.arguments)
            : 'text' in block
              ? block.text
              : 'inline' in block
                ? block.inline
                : '',
      },
      ...part.trims.map(trim => ({ kind: 'trim' as const, index, ...trim })),
      { kind: 'block-seal', index, block },
    ]
  })
}
