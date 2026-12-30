// 量应用自己退出要多久：只让它 quit，看主进程几时没了
export default async ctx => { const pid = ctx.main.pid; const alive = () => { try { process.kill(pid, 0); return true } catch { return false } }; const t = Date.now(); ctx.app.evaluate(({ app }) => { app.quit() }).catch(() => {}); const seen = []
  while (alive() && Date.now() - t < 40_000) await ctx.sleep(50); const gone = alive() ? 'still there' : Date.now() - t; const t2 = Date.now(); await ctx.relaunch(); return { gone, relaunch: Date.now() - t2 } }
