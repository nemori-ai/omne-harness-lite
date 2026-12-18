import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeJsonText } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { composeFamilies, defineFamily, RECORD_FACTS } from '@omne-harness/pi-ai-transport'
import { checkRecordFixtures, fixtureDirectory } from '@omne-harness/pi-ai-transport/testing'
import {
  OPENAI_RECORDS,
  type OpenAiRecord,
  type OpenAiResponsesRecord,
} from '@omne-harness/pi-ai-openai'
import {
  CAPTURED_DIRECTORY,
  CASES_DIRECTORY,
  FIXTURES_ROOT,
  RECORDS_DIRECTORY,
  renderedCases,
} from './support/fixture-files.ts'
import { FAMILY, LAB_FAMILY, ownerOf, recordNamed } from './support/openai.ts'
import { fixtureMedia } from './support/beeps.ts'
import { LAB_CHAT } from './support/lab.ts'

const root = fileURLToPath(FIXTURES_ROOT)
const REPOSITORY = fileURLToPath(new URL('../../../../', import.meta.url))
const SHOWN = { toHuman: true, toModel: true }
const rendered = renderedCases()

function oneRecordFamily(name: string) {
  const contributions = composeFamilies([FAMILY, LAB_FAMILY])
  const record = recordNamed(name)
  return defineFamily({
    owner: ownerOf(record),
    records: [record],
    acquire: (_record, supplier, signal) => contributions.acquire(supplier, signal),
  })
}

describe('the fixture files are the case table', () => {
  it.each(rendered.map(item => [item.directory, item] as const))('%s', (_directory, item) => {
    for (const [name, text] of Object.entries(item.files))
      expect(readFileSync(join(root, item.directory, name), 'utf8'), name).toBe(text)
  })

  it('every record has exactly one record fixture', () => {
    const records = rendered
      .filter(item => item.case.slot === 'record')
      .map(item => item.case.record)
    expect(new Set(records).size).toBe(records.length)
  })
})

describe('checkRecordFixtures', () => {
  it('the record fixtures of every record match the engine', async () => {
    const report = await checkRecordFixtures(FAMILY, join(root, RECORDS_DIRECTORY), fixtureMedia)
    expect(report.problems).toEqual([])
  })

  it.each(
    rendered.filter(item => item.case.slot === 'case').map(item => [item.case.id, item] as const),
  )('case %s matches the engine', async (_id, item) => {
    const report = await checkRecordFixtures(
      oneRecordFamily(item.case.record),
      join(root, item.root),
    )
    expect(report.problems).toEqual([])
  })

  it('no case directory is left without a case', () => {
    const ids = rendered.filter(item => item.case.slot === 'case').map(item => item.case.id)
    expect(readdirSync(join(root, CASES_DIRECTORY)).toSorted()).toEqual(ids.toSorted())
  })
})

describe('the sources of the adaptation facts', () => {
  const records: readonly OpenAiRecord[] = OPENAI_RECORDS
  const cited = records.filter((record): record is OpenAiResponsesRecord => 'engine' in record)

  it.each(cited.map(record => [record.name, record] as const))(
    '%s cites an existing file for every fact',
    (_name, record) => {
      for (const fact of RECORD_FACTS) {
        const source = record.provenance[fact]
        expect(source.measuredAt, fact).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(existsSync(join(REPOSITORY, source.evidence)), `${fact}: ${source.evidence}`).toBe(
          true,
        )
      }
    },
  )
})

function dataFrames(stream: string): readonly unknown[] {
  return stream
    .split('\n\n')
    .flatMap(event => event.split('\n'))
    .filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map(line => JSON.parse(line.slice('data: '.length)))
}

function detailsOf(frames: readonly unknown[]): readonly Readonly<Record<string, unknown>>[] {
  return frames.flatMap(frame => {
    const [choice] = Reflect.get(Object(frame), 'choices') ?? []
    const details: unknown = Reflect.get(
      Object(Reflect.get(Object(choice), 'delta')),
      'reasoning_details',
    )
    return Array.isArray(details) ? details : []
  })
}

describe('a stream captured from the real gateway on the route of the lab chat record, at medium effort', () => {
  const captured = join(root, CAPTURED_DIRECTORY)
  const record = LAB_CHAT
  const directory = join(captured, fixtureDirectory(record))
  const frames = dataFrames(readFileSync(join(directory, 'stream.sse'), 'utf8'))
  const facts: readonly TransportFact[] = JSON.parse(
    readFileSync(join(directory, 'facts.json'), 'utf8'),
  )
  const sealed = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))

  it('the request encodes to the body that was sent, and the stream decodes to facts.json', async () => {
    const report = await checkRecordFixtures(oneRecordFamily(record.name), captured)
    expect(report.problems).toEqual([])
  })

  it('the summaries become one thinking block, each piece once, and the reply text is sealed', () => {
    const summaries = detailsOf(frames).filter(item => item.type === 'reasoning.summary')
    expect(summaries.length).toBeGreaterThan(1)
    const text = summaries.map(item => item.summary).join('')
    expect(sealed.filter(block => block.kind === 'thinking')).toEqual([
      { kind: 'thinking', id: 'b0', visibility: SHOWN, text },
    ])
    expect(sealed.filter(block => block.kind === 'text')).toEqual([
      { kind: 'text', id: 'b1', visibility: SHOWN, text: '76' },
    ])
  })

  it('the one encrypted item becomes one reasoning state paired with the thinking block', () => {
    const encrypted = detailsOf(frames).filter(item => item.type === 'reasoning.encrypted')
    expect(encrypted).toHaveLength(1)
    const states = sealed.filter(block => block.kind === 'reasoning_state')
    expect(states).toHaveLength(1)
    const [state] = states
    if (state?.kind !== 'reasoning_state') throw new Error('no reasoning state')
    expect(JSON.parse(writeJsonText(state.payload))).toEqual(encrypted[0])
    expect(state.pairs).toEqual(['b0'])
  })

  it('the call ends completed with the usage of the last frame, reasoning included', () => {
    const accounts = facts.filter(fact => fact.kind === 'account')
    expect(accounts).toHaveLength(1)
    const usage = accounts[0]?.kind === 'account' ? accounts[0].value.usage : []
    expect(usage).toEqual(
      expect.arrayContaining([
        { name: 'input', state: 'unknown', unit: 'token' },
        { name: 'output', state: 'known', lexeme: '98', unit: 'token' },
        { name: 'reasoning', state: 'known', lexeme: '91', unit: 'token' },
      ]),
    )
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'stop' },
    })
  })
})
