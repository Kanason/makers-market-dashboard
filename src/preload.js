const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Trends data
  refreshData:      () => ipcRenderer.invoke('refresh-data'),
  onTrendsData:     (cb) => ipcRenderer.on('trends-data',    (_, d) => cb(d)),
  onTrendsLoading:  (cb) => ipcRenderer.on('trends-loading', (_, l) => cb(l)),
  onTrendsError:    (cb) => ipcRenderer.on('trends-error',   (_, e) => cb(e)),
  onTrendsStatus:   (cb) => ipcRenderer.on('trends-status',  (_, s) => cb(s)),

  // Etsy store
  etsyLogin:        () => ipcRenderer.invoke('etsy-login'),
  etsyLogout:       () => ipcRenderer.invoke('etsy-logout'),
  etsyFetchStore:   () => ipcRenderer.invoke('etsy-fetch-store'),
  etsyIsLoggedIn:   () => ipcRenderer.invoke('etsy-is-logged-in'),
  etsySaveApiKey:   (key) => ipcRenderer.invoke('etsy-save-api-key', key),
  etsyGetApiKey:    () => ipcRenderer.invoke('etsy-get-api-key'),

  // Inventory
  inventoryLoad: () => ipcRenderer.invoke('inventory-load'),
  inventorySave: (data) => ipcRenderer.invoke('inventory-save', data),
  printersPoll: (printers) => ipcRenderer.invoke('printers-poll', printers),

  // Window controls
  minimize:     () => ipcRenderer.invoke('window-minimize'),
  maximize:     () => ipcRenderer.invoke('window-maximize'),
  close:        () => ipcRenderer.invoke('window-close'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
});
