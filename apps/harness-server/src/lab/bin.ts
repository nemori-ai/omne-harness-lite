#!/usr/bin/env node
import { enableCompileCache } from '../compile-cache.ts'
import { codeOf } from '../running-code.ts'

enableCompileCache()
const { runLabCli } = (await import(codeOf('lab'))) as typeof import('./cli.ts')
await runLabCli(process.argv.slice(2))
