const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('bridge', { onAsk: f => ipcRenderer.on('ask', async (_e, id, s, a, b) => ipcRenderer.send('answer', id, await f(s, a, b))), file: n => ipcRenderer.invoke('file', n) })
