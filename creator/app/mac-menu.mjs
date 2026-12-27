// The menu of a Mac, which always has one, and copying needs it. Without Reload and the tools for developers.

/** Undo from the menu. The page takes it as it takes the keys, or leaves it to the text that somebody is in. */
async function move(webContents, way) {
  const key = `{ key: 'z', metaKey: true, shiftKey: ${way === 'redo'}, bubbles: true, cancelable: true }`;
  const taken = await webContents.executeJavaScript(`!(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', ${key}))`);
  if (!taken) webContents[way]();
}

export const macMenu = (webContents) => [
  { label: 'NoaCG Creator', submenu: [
    { role: 'about' },
    { type: 'separator' },
    { label: 'Settings…', accelerator: 'Cmd+,', click: () => void webContents.executeJavaScript("document.querySelector('dialog[open]') || document.getElementById('settings').click()") },
    { type: 'separator' },
    ...['hide', 'hideOthers', 'unhide'].map((role) => ({ role })),
    { type: 'separator' },
    { role: 'quit' },
  ] },
  { label: 'Edit', submenu: [
    { label: 'Undo', accelerator: 'Cmd+Z', click: () => void move(webContents, 'undo') },
    { label: 'Redo', accelerator: 'Shift+Cmd+Z', click: () => void move(webContents, 'redo') },
    { type: 'separator' },
    ...['cut', 'copy', 'paste', 'selectAll'].map((role) => ({ role })),
  ] },
  { role: 'windowMenu' },
];
