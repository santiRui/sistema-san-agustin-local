'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  listPorts: () => ipcRenderer.invoke('serial:listPorts'),
  openScale: (opts) => ipcRenderer.invoke('serial:openScale', opts),
  closeScale: () => ipcRenderer.invoke('serial:closeScale'),
  startPolling: (opts) => ipcRenderer.invoke('polling:start', opts),
  stopPolling: () => ipcRenderer.invoke('polling:stop'),
  supabaseTest: () => ipcRenderer.invoke('supabase:test'),
  onLog: (cb) => ipcRenderer.on('log:append', (_e, line) => cb(line)),
  onWeight: (cb) => ipcRenderer.on('scale:weight', (_e, w) => cb(w))
});
