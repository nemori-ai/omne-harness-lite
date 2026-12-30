export default async ctx => { ctx.state.title = '给 src/coupon.ts 开头加一行注释'; const t = await ctx.page.locator('.omne-session-item').allInnerTexts(); return t }
