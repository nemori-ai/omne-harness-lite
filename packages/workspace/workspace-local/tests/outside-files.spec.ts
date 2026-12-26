import { describe, expect, it } from 'vitest'
import { evaluateSettings } from '@omne-harness/settings'
import {
  outsideFilesIn,
  workspaceOutsideFilesItems,
  workspaceOutsideFilesSettings,
} from '../src/index.ts'

describe('the setting for files outside the workspace', () => {
  it('declares one item with three values, none by default, of the placement and identity kind', () => {
    expect(workspaceOutsideFilesSettings).toMatchObject({
      providerId: 'workspace',
      definitionId: 'outside-files',
      version: '1',
    })
    const [item, ...rest] = workspaceOutsideFilesSettings.items
    expect(rest).toEqual([])
    expect(item).toMatchObject({
      id: workspaceOutsideFilesItems.access,
      category: 'placement-identity',
      valueSchema: { type: 'string', enum: ['none', 'read', 'read-write'] },
      default: { kind: 'value', value: 'none' },
      merge: 'override',
      sensitivity: 'ordinary',
      presentation: { adoption: 'next-read' },
    })
    expect(item?.presentation.enumLabels?.map(label => label.value)).toEqual([
      'none',
      'read',
      'read-write',
    ])
    expect(
      evaluateSettings({ definition: workspaceOutsideFilesSettings, sources: [] }),
    ).toMatchObject({ kind: 'complete' })
  })

  it('does not claim to isolate or guarantee anything in what a person reads', () => {
    const words = JSON.stringify(workspaceOutsideFilesSettings)
    for (const claim of ['隔离', '保证', 'isolat', 'guarantee']) expect(words).not.toContain(claim)
  })

  it('is the value a tenant set, the default when none is set, and nothing when that is no value of it', () => {
    const { access } = workspaceOutsideFilesItems
    for (const value of ['none', 'read', 'read-write'] as const)
      expect(outsideFilesIn({ [access]: value })).toBe(value)
    expect(outsideFilesIn({})).toBe('none')
    expect(outsideFilesIn({ [access]: 'all' })).toBeNull()
  })
})
