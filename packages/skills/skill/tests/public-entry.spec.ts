import { expect, it } from 'vitest'
import * as skill from '@omne-harness/skill'

it('exports the two factories, the ordering of documents and the resident segment on the root entry', () => {
  expect(Object.keys(skill).sort()).toStrictEqual([
    'BROUGHT_TOLD',
    'broughtSkillsTold',
    'createSkillAccess',
    'createSkillCatalog',
    'drawSkillPortrait',
    'isSourcedSkillName',
    'listSourcedSkills',
    'mergeSearched',
    'orderDocuments',
    'residentSkillLine',
    'residentSkillsText',
    'skillPortrait',
    'sourceOfSkill',
  ])
})
