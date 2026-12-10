const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  load: () => ipcRenderer.invoke('data:load'),
  apply: (ops) => ipcRenderer.invoke('data:apply', ops),
  replaceAll: (all) => ipcRenderer.invoke('data:replace', all),
  saveFile: (defaultName, text) => ipcRenderer.invoke('file:save', { defaultName, text }),
  savePdf: (defaultName) => ipcRenderer.invoke('file:savePdf', defaultName),
  previewPdf: () => ipcRenderer.invoke('file:previewPdf'),
  openFile: (extensions) => ipcRenderer.invoke('file:open', { extensions }),
  downloadSheet: (url) => ipcRenderer.invoke('sheet:download', url),
  openDataFolder: () => ipcRenderer.invoke('data:folder'),
  openLink: (url) => ipcRenderer.invoke('link:open', url),
  chooseBackupFolder: () => ipcRenderer.invoke('backup:chooseFolder'),
  backupStatus: (folder) => ipcRenderer.invoke('backup:status', folder),
  writeBackup: (folder, text) => ipcRenderer.invoke('backup:write', folder, text),
  openBackupFolder: (folder) => ipcRenderer.invoke('backup:openFolder', folder),
  appVersion: () => ipcRenderer.invoke('app:version'),
  isDev: () => ipcRenderer.invoke('app:isDev'),
  lock: {
    status: () => ipcRenderer.invoke('lock:status'),
    unlock: (password) => ipcRenderer.invoke('lock:unlock', password),
    lock: () => ipcRenderer.invoke('lock:lock'),
    enable: (password) => ipcRenderer.invoke('lock:enable', password),
    change: (oldPassword, newPassword) => ipcRenderer.invoke('lock:change', oldPassword, newPassword),
    disable: (password) => ipcRenderer.invoke('lock:disable', password),
    openBackup: (text, password) => ipcRenderer.invoke('lock:openBackup', text, password),
  },
  updates: {
    state: () => ipcRenderer.invoke('update:state'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    onState: (cb) => {
      const fn = (_e, s) => cb(s);
      ipcRenderer.on('update:state', fn);
      return () => ipcRenderer.removeListener('update:state', fn);
    },
  },
  telemetry: {
    consent: () => ipcRenderer.invoke('telemetry:consent'),
    setConsent: (value) => ipcRenderer.invoke('telemetry:setConsent', value),
    track: (key) => ipcRenderer.send('telemetry:track', key),
    pending: () => ipcRenderer.invoke('telemetry:pending'),
  },
  report: {
    diagnostics: () => ipcRenderer.invoke('report:diagnostics'),
    names: (terms) => ipcRenderer.send('report:names', terms),
    lastCrash: () => ipcRenderer.invoke('report:lastCrash'),
    screenshot: () => ipcRenderer.invoke('report:screenshot'),
    send: (report) => ipcRenderer.invoke('report:send', report),
  },
});
