export default async ctx => { await ctx.shot('p-now'); return (await ctx.page.evaluate(() => document.querySelector('.omne-session-main')?.innerText)).slice(-1600) }
