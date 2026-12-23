// The only bridge between the page and the program.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('creator', {
  do: async (name, ...args) => {
    const { value, error } = await ipcRenderer.invoke('do', name, ...args);
    if (error) throw new Error(error);
    return value;
  },
  onView: (show) => { ipcRenderer.on('view', (_event, view) => show(view)); },
});
