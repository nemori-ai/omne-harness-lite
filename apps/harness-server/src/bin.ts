#!/usr/bin/env node
import { enableCompileCache } from './compile-cache.ts'

const args = process.argv.slice(2)
if (!args.includes('--version') && !args.includes('-v')) enableCompileCache()
const { runCli } = await import('./cli.ts')
await runCli(process.argv.slice(2))
