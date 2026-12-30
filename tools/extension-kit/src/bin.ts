#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { runKit } from './main.ts'
import type { Snapshot } from './snapshot.ts'

// Whoever reads the first lines only closes the pipe: that is no failure of what was asked.
process.stdout.on('error', () => undefined)
const snapshot = JSON.parse(
  readFileSync(new URL('./snapshot.json', import.meta.url), 'utf8'),
) as Snapshot
const { code, out = '', err = '' } = await runKit(snapshot, process.argv.slice(2))
process.stdout.write(out)
process.stderr.write(err)
process.exitCode = code
