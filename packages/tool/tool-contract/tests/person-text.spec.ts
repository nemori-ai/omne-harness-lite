import { succeed } from '@omne-harness/operation-result'
import { describe, expect, it } from 'vitest'
import {
  defaultResultPolicy,
  isPersonText,
  PERSON_TEXT_MAX_BYTES,
  personBlocks,
  renderToolResult,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'

const visibility = { toHuman: true, toModel: false }

describe('a text a result holds for a person alone', () => {
  it('is never for a model, whatever gives it', () => {
    const given = {
      id: 'omne.x',
      text: 'for the app',
      visibility: { toHuman: true, toModel: true },
    }
    const [block] = personBlocks(given)
    expect(block).toEqual({ kind: 'text', id: 'omne.x', visibility, text: 'for the app' })
    expect(isPersonText(block!)).toBe(true)
    expect(isPersonText({ ...block!, visibility: { toHuman: true, toModel: true } })).toBe(false)
    expect(isPersonText({ ...block!, visibility: { toHuman: false, toModel: false } })).toBe(false)
  })

  it('is left out when there is none, when it is no block, and when it is too large', () => {
    expect(personBlocks(undefined)).toEqual([])
    expect(personBlocks({ id: '', text: 'x' })).toEqual([])
    const around = Buffer.byteLength(JSON.stringify(personBlocks({ id: 'a', text: '' })[0]))
    const most = 'x'.repeat(PERSON_TEXT_MAX_BYTES - around)
    expect(personBlocks({ id: 'a', text: most })).toHaveLength(1)
    expect(personBlocks({ id: 'a', text: `${most}x` })).toEqual([])
  })

  it('stands after the words of a result; the result stands without it when the author gives none or breaks', () => {
    const words = {
      kind: 'text',
      id: 'logical',
      visibility: { toHuman: true, toModel: true },
      text: 'said',
    } as unknown as ToolMessageContentBlock
    const factory = {
      text: () =>
        succeed({
          content: [words],
          data: { kind: 'none' },
          original: { kind: 'none' },
          attachments: [],
        } as const),
    }
    const rendered = (forPerson?: () => { id: string; text: string } | undefined) => {
      const author = {
        kind: 'ordinary',
        renderer: { render: () => succeed('said') },
        program: { kind: 'none' },
        ...(forPerson === undefined ? {} : { forPerson }),
      }
      const given = renderToolResult('said', author as never, factory as never, defaultResultPolicy)
      return 'ok' in given ? given.ok.content : given
    }
    const beside = { id: 'omne.x', text: 'for the app' }
    expect(rendered(() => beside)).toEqual([words, ...personBlocks(beside)])
    expect(rendered(() => undefined)).toEqual([words])
    expect(rendered()).toEqual([words])
    expect(
      rendered(() => {
        throw new Error('broken')
      }),
    ).toEqual([words])
  })
})
