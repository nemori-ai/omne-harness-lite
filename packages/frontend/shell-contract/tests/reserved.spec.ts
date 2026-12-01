import { describe, expect, it } from 'vitest'
import { apart, tooNear, type Painted } from '@omne-harness/shell-contract'

const hex = (text: string): Painted => ({
  r: Number.parseInt(text.slice(1, 3), 16),
  g: Number.parseInt(text.slice(3, 5), 16),
  b: Number.parseInt(text.slice(5, 7), 16),
})

const near = (colour: string, reserved: string): boolean =>
  tooNear(apart(hex(colour), hex(reserved)))

const AMBER = { light: '#79562a', dark: '#dfbf87' }
const RED = { light: '#963f36', dark: '#e1a094' }

describe('a colour of a look that reads as a reserved one', () => {
  it.each([
    ['deepseek-skin focus, dark', '#d8bb80', AMBER.dark],
    ['deepseek-skin focus, light', '#a8843f', AMBER.light],
    ['deepseek-skin focus of the sidebar, dark', '#e4cb96', AMBER.dark],
    ['dream-gothic-void-crusade accent, light', '#88703d', AMBER.light],
    ['dream-gothic-void-crusade accent, dark', '#c8a55a', AMBER.dark],
    ['dream-red-white accent, light', '#e25563', RED.light],
    ['dream-red-white accent, dark', '#e25563', RED.dark],
    ['the reserved colour itself', AMBER.light, AMBER.light],
  ])('%s is too near', (_, colour, reserved) => {
    expect(near(colour, reserved)).toBe(true)
  })

  it.each([
    ['the built-in accent, light, to amber', '#1b365d', AMBER.light],
    ['the built-in accent, dark, to red', '#9bb8d8', RED.dark],
    ['deepseek-skin accent, light, to amber', '#31498f', AMBER.light],
    ['deepseek-skin accent, dark, to red', '#a9bcf0', RED.dark],
    ['dream-gothic-void-crusade accent, dark, to red', '#c8a55a', RED.dark],
    ['a grey far from both', '#777777', AMBER.light],
  ])('%s is far enough', (_, colour, reserved) => {
    expect(near(colour, reserved)).toBe(false)
  })

  it('tells hue only where both colours carry colour: a grey has no hue', () => {
    expect(apart(hex('#808080'), hex(AMBER.light)).hue).toBeNull()
    expect(apart(hex('#a8843f'), hex(AMBER.light)).hue).toBeLessThan(30)
  })
})
