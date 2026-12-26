#!/usr/bin/env node
import { enableCompileCache } from '../compile-cache.ts'
import { codeOf } from '../running-code.ts'

enableCompileCache()
const { runEvalCli } = (await import(codeOf('eval'))) as typeof import('./cli.ts')
await runEvalCli(process.argv.slice(2))
