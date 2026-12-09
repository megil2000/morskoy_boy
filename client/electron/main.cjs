const { app, BrowserWindow } = require('electron')
const path = require('node:path')

function openWindow() {
  const window = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 380,
    minHeight: 560,
    backgroundColor: '#f4f6fb',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.loadFile(path.join(__dirname, '../dist/index.html'))
}

app.whenReady().then(() => {
  openWindow()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) openWindow()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
