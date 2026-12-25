import { exportToSvg } from '@excalidraw/excalidraw'
window.draw = async (text) => { const d = JSON.parse(text); const svg = await exportToSvg({ elements: d.elements, appState: { ...d.appState, exportBackground: true }, files: d.files ?? {}, skipInliningFonts: true }); document.body.append(svg); return svg.outerHTML.length }
