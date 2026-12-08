import { useLayoutEffect, useState, type CSSProperties } from 'react'

import {
  clampView,
  fitView,
  type Lens,
  type PaperSheet,
  type PaperView,
  type ZoomLimits,
  ZOOM_STEP,
  zoomFromCentre,
} from '../paper/geometry.ts'
import { useSizeFactor } from '../size/use-size-factor.ts'

export type Size = Readonly<{ width: number; height: number }>

const VIEW_BOX = /viewBox\s*=\s*"\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)\s*"/

export function naturalSize(svg: string): Size | null {
  const found = VIEW_BOX.exec(svg)
  if (found === null) return null
  const width = Number(found[1])
  const height = Number(found[2])
  return width > 0 && height > 0 ? { width, height } : null
}

export const ZOOM_MOST = 3
const ZOOM_LEAST = 0.1
const PAN_STEP = 8

export function diagramLimits(fit: number): ZoomLimits {
  return { min: Math.min(fit, ZOOM_LEAST), max: ZOOM_MOST, free: true }
}

export function inlineHeight(natural: Size, width: number, most: number, size: number): number {
  const scale = size > 0 ? size : 1
  const fit = Math.min(1, width / (natural.width * scale), most / (natural.height * scale))
  return natural.height * scale * (Number.isFinite(fit) && fit > 0 ? fit : 1)
}

type Room = Readonly<{ width: number; height: number; most: number }>

function roomOf(element: HTMLElement): Room {
  const most = Number.parseFloat(getComputedStyle(element).maxHeight)
  return {
    width: element.clientWidth,
    height: element.clientHeight,
    most: Number.isFinite(most) ? most : Number.POSITIVE_INFINITY,
  }
}

export function useDiagramPaper(natural: Size | null, fill: boolean) {
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [room, setRoom] = useState<Room>({ width: 0, height: 0, most: 0 })
  const [chosen, setChosen] = useState<PaperView | null>(null)
  const sizeFactor = useSizeFactor()

  useLayoutEffect(() => {
    if (box === null) return undefined
    const measure = (): void =>
      setRoom(was => {
        const now = roomOf(box)
        return was.width === now.width && was.height === now.height && was.most === now.most
          ? was
          : now
      })
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [box])

  const sheet: PaperSheet = {
    width: natural?.width ?? 1,
    height: natural?.height ?? 1,
    step: PAN_STEP,
  }
  const height =
    fill || natural === null ? undefined : inlineHeight(natural, room.width, room.most, sizeFactor)
  const lens: Lens = { width: room.width, height: height ?? room.height, sizeFactor }
  const fitted = fitView(sheet, lens, { min: 0, max: 1 })
  const limits = diagramLimits(fitted.zoom)
  const shown = clampView(chosen ?? fitted, sheet, lens, limits)
  const zoomed = (factor: number): void =>
    setChosen(zoomFromCentre(shown, factor, sheet, lens, limits))

  return {
    ref: setBox,
    boxStyle: (height === undefined || natural === null
      ? {}
      : { height, width: natural.width * (sizeFactor > 0 ? sizeFactor : 1) }) as CSSProperties,
    sheet,
    limits,
    view: shown,
    onViewChange: setChosen,
    canZoomIn: shown.zoom < limits.max,
    canZoomOut: shown.zoom > limits.min,
    zoomIn: () => zoomed(ZOOM_STEP),
    zoomOut: () => zoomed(1 / ZOOM_STEP),
    reset: () => setChosen(null),
  }
}

export type DiagramPaper = ReturnType<typeof useDiagramPaper>
