import { readOffice, written, type Reading, type ReadLimits } from '@omne-harness/office-files'

export const LIMITS: ReadLimits = {
  entries: 1000,
  expandedBytes: 64 * 1024 * 1024,
  saidCharacters: 1_000_000,
}

export function read(bytes: Uint8Array): Reading {
  const reading = readOffice(bytes, LIMITS)
  if (typeof reading === 'string') throw new Error(reading)
  return reading
}

export const said = (bytes: Uint8Array): readonly string[] =>
  read(bytes).sections.flatMap(({ lines }) => lines.map(line => written(line).replace('\t', ' | ')))
