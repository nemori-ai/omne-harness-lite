import { beginStartBeat } from './start-beat.ts'

export async function main(args: readonly string[]): Promise<void> {
  beginStartBeat(args)
  const { runCli } = await import('./cli.ts')
  await runCli(args)
}
