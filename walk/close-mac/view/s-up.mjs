export default async ctx => { await ctx.relaunch(); await ctx.sleep(3000); return 'up' }
