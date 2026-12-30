// The menu of a Mac, which always has one, and copying needs it. Without Reload and the tools for developers.

/** Undo from the menu. The page takes it as it takes the keys, or leaves it to the text that somebody is in. */
async function move(webContents, way) {
  const key = `{ key: 'z', metaKey: true, shiftKey: ${way === 'redo'}, bubbles: true, cancelable: true }`;
  const taken = await webContents.executeJavaScript(`!(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', ${key}))`);
  if (!taken) webContents[way]();
}

/** Presses a button of the page, unless something is open over it. */
const press = (webContents, id) => () => void webContents.executeJavaScript(`document.querySelector('dialog[open]') || document.getElementById('${id}').click()`);

/** @param {(step: number) => void} size makes everything in the window larger or smaller */
export const macMenu = (webContents, size) => [
  { label: 'NoaCG Creator', submenu: [
    { label: 'About NoaCG Creator', click: press(webContents, 'toabout') },
    { type: 'separator' },
    { label: 'Settings…', accelerator: 'Cmd+,', click: press(webContents, 'settings') },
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
  { label: 'View', submenu: [
    { label: 'Larger', accelerator: 'Cmd+Plus', click: () => size(1) },
    { label: 'Smaller', accelerator: 'Cmd+-', click: () => size(-1) },
    { label: 'Usual Size', accelerator: 'Cmd+0', click: () => size(0) },
  ] },
  { role: 'windowMenu' },
  { role: 'help', submenu: [['Guide', 'guide'], ['What’s New', 'whatsnew'], ['Keys', 'tokeys'], ['Report a Problem', 'toreport'], ['Privacy', 'toprivacy'], ['Licences', 'tolicences']].map(([label, id]) => ({ label, click: press(webContents, id) })) },
];
