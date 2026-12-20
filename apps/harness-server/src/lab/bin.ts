#!/usr/bin/env node
import { enableCompileCache } from '../compile-cache.ts'

enableCompileCache()
const { runLabCli } = await import('./cli.ts')
await runLabCli(process.argv.slice(2))
