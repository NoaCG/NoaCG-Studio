// The only bridge between the page and the program.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ask = async (channel, ...args) => {
  const { value, error } = await ipcRenderer.invoke(channel, ...args);
  if (error) throw new Error(error);
  return value;
};

contextBridge.exposeInMainWorld('creator', {
  do: (name, ...args) => ask('do', name, ...args),
  /** Files that a person dropped or pasted. The page never names a place on the disk: it has the files. */
  add: async (files) => ask('take', await Promise.all(files.map(async (file) => {
    const place = webUtils.getPathForFile(file);
    return place ? { place } : { name: file.name, bytes: await file.arrayBuffer() };
  }))),
  onView: (show) => { ipcRenderer.on('view', (_event, view) => show(view)); },
  onNews: (show) => { ipcRenderer.on('news', (_event, news) => show(news)); },
  onSpeech: (hear) => { ipcRenderer.on('speech', (_event, what) => hear(what)); },
  onSound: (play) => { ipcRenderer.on('sound', (_event, kind) => play(kind)); },
});
