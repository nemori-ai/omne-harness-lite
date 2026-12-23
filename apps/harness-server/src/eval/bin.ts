#!/usr/bin/env node
import { enableCompileCache } from '../compile-cache.ts'

enableCompileCache()
const { runEvalCli } = await import('./cli.ts')
await runEvalCli(process.argv.slice(2))
