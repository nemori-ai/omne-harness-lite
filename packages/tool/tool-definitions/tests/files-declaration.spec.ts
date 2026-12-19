import { describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import { toolDeclarationOf, type ToolDefinition } from '@omne-harness/tool-contract'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { filesFixture } from './fixtures/files.ts'
import { value } from './run-author.ts'

/** Measured at 27099672fe with the same sum: name, description and arguments schema text, in UTF-8 bytes. */
const VIDEO_AT_START = 681

function declaredBytes(definition: ToolDefinition): number {
  const declared = toolDeclarationOf(definition)
  const text = `${declared.name}${declared.description}${writeJsonText(declared.argumentsSchema)}`
  return new TextEncoder().encode(text).byteLength
}

describe('what Files costs every request once it reads videos (C4)', () => {
  it('grows by less than the declaration of Video it replaces', () => {
    const { facts } = value(createFilesAuthor(filesFixture().config))
    const impl = facts.implements
    if (impl.kind !== 'commands') throw new Error('commands')
    const infoParams = impl.commands.find(c => c.name === 'info')!.parameters
    const toDefinition = (commands: typeof impl.commands) =>
      ({
        ...facts,
        ...impl,
        commands,
        adoption: { owner: 'test', name: 'Files', revision: '1', digest: 'sha256:files' },
        name: 'Files',
        requiredCapabilities: [],
        programmable: true,
      }) as unknown as ToolDefinition
    const pathOnlyOpen = impl.commands.map(command =>
      command.name === 'open'
        ? {
            ...command,
            summary:
              'Open one static PNG, JPEG or WebP picture so the model sees it, or one MP4, MOV or WebM video so the model can read it.',
            parameters: infoParams,
          }
        : command,
    )
    const before = declaredBytes(toDefinition(pathOnlyOpen))
    const now = declaredBytes(toDefinition(impl.commands))
    expect(now - before).toBeLessThan(VIDEO_AT_START)
  })
})

describe('what the declaration says about writing a long text (C19)', () => {
  const declaration = () => {
    const { facts } = value(createFilesAuthor(filesFixture().config))
    const impl = facts.implements
    if (impl.kind !== 'commands') throw new Error('commands')
    return toolDeclarationOf({
      ...facts,
      ...impl,
      adoption: { owner: 'test', name: 'Files', revision: '1', digest: 'sha256:files' },
      name: 'Files',
      requiredCapabilities: [],
      programmable: true,
    } as unknown as ToolDefinition).description
  }
  const lineOf = (command: string) =>
    declaration()
      .split('\n')
      .find(line => line.startsWith(`${command} `)) ?? ''

  it('names append as a mode of write, and says to write a long text in parts, with no number in it', () => {
    const write = lineOf('write')
    expect(write).toContain('mode?=create|replace|append')
    expect(write).toContain(
      'Write a long text in parts: create with the first part, then append the rest.',
    )
    expect(write.replaceAll('UTF-8', '')).not.toMatch(/\d/u)
  })

  it('keeps save to create and replace', () => {
    expect(lineOf('save')).toContain('mode?=create|replace')
    expect(lineOf('save')).not.toContain('append')
  })
})
