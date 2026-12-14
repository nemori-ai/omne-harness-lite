import { describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import { toolDeclarationOf, type ToolDefinition } from '@omne-harness/tool-contract'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { filesFixture } from './fixtures/files.ts'
import { value } from './run-author.ts'

/** Measured at 27099672fe with the same sum: name, description and arguments schema text, in UTF-8 bytes. */
const FILES_AT_START = 3407
const VIDEO_AT_START = 681

function declaredBytes(definition: ToolDefinition): number {
  const declared = toolDeclarationOf(definition)
  const text = `${declared.name}${declared.description}${writeJsonText(declared.argumentsSchema)}`
  return new TextEncoder().encode(text).byteLength
}

describe('what Files costs every request once it reads videos (C4)', () => {
  it('grows by less than the declaration of Video it replaces', () => {
    const { facts } = value(createFilesAuthor(filesFixture().config))
    const files = {
      ...facts,
      ...facts.implements,
      adoption: { owner: 'test', name: 'Files', revision: '1', digest: 'sha256:files' },
      name: 'Files',
      requiredCapabilities: [],
      programmable: true,
    } as unknown as ToolDefinition
    const now = declaredBytes(files)
    console.log(
      `Files ${String(FILES_AT_START)} → ${String(now)} bytes; Video was ${String(VIDEO_AT_START)}`,
    )
    expect(now - FILES_AT_START).toBeLessThan(VIDEO_AT_START)
  })
})
