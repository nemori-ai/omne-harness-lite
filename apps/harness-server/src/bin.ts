#!/usr/bin/env node
import { enableCompileCache } from './compile-cache.ts'
import { codeOf } from './running-code.ts'

const args = process.argv.slice(2)
if (!args.includes('--version') && !args.includes('-v')) enableCompileCache()
const { main } = (await import(codeOf('serve'))) as typeof import('./main.ts')
await main(args)
