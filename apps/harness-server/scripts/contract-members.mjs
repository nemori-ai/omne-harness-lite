import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const repo = path => fileURLToPath(new URL(`../../../${path}`, import.meta.url))
const LINES = 'docs/engineering/delivery-lines.json'
const LIST = fileURLToPath(new URL('../src/contract-members.json', import.meta.url))

/** The package names of every contract member the delivery lines list, sorted and without repeats. */
export function deriveContractMembers() {
  const { lines } = JSON.parse(readFileSync(repo(LINES), 'utf8'))
  const paths = new Set(lines.flatMap(line => line.contracts ?? []))
  const names = [...paths].map(
    path => JSON.parse(readFileSync(repo(`${path}/package.json`), 'utf8')).name,
  )
  return [...new Set(names)].sort()
}

const text = names => `${JSON.stringify(names, null, 2)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2]
  const derived = text(deriveContractMembers())
  if (command === 'write') {
    writeFileSync(LIST, derived)
  } else if (command === 'check') {
    if (readFileSync(LIST, 'utf8') !== derived) {
      process.stderr.write(
        `contract-members: src/contract-members.json differs from ${LINES}; run \`node scripts/contract-members.mjs write\`\n`,
      )
      process.exit(1)
    }
  } else {
    process.stderr.write('usage: contract-members.mjs check | write\n')
    process.exit(2)
  }
}
