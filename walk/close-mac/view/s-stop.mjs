import { busy } from './lib22.mjs'
export default async ctx => { const { page, press, expect } = ctx; const t = Date.now(); if (await busy(page).count()) await press(busy(page)); await expect(busy(page)).toHaveCount(0, { timeout: 60_000 }); await ctx.shot('stopped'); return Date.now() - t }
