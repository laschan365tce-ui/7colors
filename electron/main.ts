import { join } from 'node:path';
import { app, BrowserWindow, shell } from 'electron';
import { startAppServer, type RunningAppServer } from '../src/server/appServer.ts';

let mainWindow: BrowserWindow | null = null;
let runningServer: RunningAppServer | null = null;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function createMainWindow(): Promise<void> {
  const staticDir = join(app.getAppPath(), 'dist');
  const dataDir = join(app.getPath('userData'), 'data');

  runningServer = await startAppServer({
    port: 0,
    host: '127.0.0.1',
    staticDir,
    dataDir,
  });

  const url = `http://127.0.0.1:${runningServer.port}`;

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: 'NIJISANJI 7 Colors Card Game',
    autoHideMenuBar: true,
    backgroundColor: '#0f172a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
      void shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
}

app.whenReady().then(() => {
  void createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (runningServer) {
    const server = runningServer;
    runningServer = null;
    void server.close();
  }
});
