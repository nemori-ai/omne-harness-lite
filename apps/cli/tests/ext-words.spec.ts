import { describe, expect, it } from 'vitest'
import { outsideWords, speaksInside } from '../src/ext-words.ts'

describe('what the tools of the agents say, for a reader at the command line', () => {
  it.each([
    ['done OmneExtensionPoints show\ntool.tools   point', 'tool.tools   point'],
    ['OmneExtensionPoints tree lists every name', 'omne ext tree lists every name'],
    [
      'notes   exemplar   Notes   export, with OmneExtensions among your tools   server',
      'notes   exemplar   Notes   omne ext export plugin:<name> --dir <directory>   server',
    ],
    ['help category=skill, with OmneExtensions among your tools', 'omne ext help skill'],
    [
      'What one skill holds, with OmneExtensions among your tools: help with name publish and category skill.',
      'What one skill holds, omne ext help skill.',
    ],
    [
      'to copy into your workspace, with OmneExtensions among your tools: export with category "plugin", name "notes", dir "notes"',
      'to copy it: omne ext export plugin:notes --dir notes',
    ],
    ['the whole category: help with category skill', 'the whole category: omne ext help skill'],
    [
      'Publish one with OmneExtensions publish, then OmneExtensions show with its category and its name tells where it stands.',
      'Publish one with omne ext publish, then omne ext show <category>:<name> tells where it stands.',
    ],
    [
      'publish {id, category, name, dir?} - Publish and hold.\ncategory skill',
      'omne ext publish <category>:<name> --dir <directory> | --data <JSON|@file>\ncategory skill',
    ],
    [
      'Usage: OmneExtensions {"command": "publish", "params": {id, category, name}}\ncategory mcp: from a body.',
      'Usage: omne ext publish <category>:<name> --dir <directory> | --data <JSON|@file>\ncategory mcp: from a body.',
    ],
    [
      'Then give it its address: configure with category mcp, the name, item target and value "https://.../mcp" (http only on 127.0.0.1).',
      `Then give it its address: omne setting set mcp:<name> target --value '"https://.../mcp"' (http only on 127.0.0.1).`,
    ],
  ])('%s', (inside, outside) => {
    expect(speaksInside(inside) || inside !== outside).toBe(true)
    expect(outsideWords(inside)).toBe(outside)
    expect(speaksInside(outsideWords(inside))).toBe(false)
  })

  it('leaves words that name no tool as they are, and putting them twice changes nothing more', () => {
    const plain = 'label: nothing; this place takes text.\ntree rev 13df.3'
    expect(outsideWords(plain)).toBe(plain)
    const once = outsideWords('OmneExtensions list with available true finds one')
    expect(once).toBe('omne ext list --available finds one')
    expect(outsideWords(once)).toBe(once)
  })
})
