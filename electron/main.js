const { app, BrowserWindow, globalShortcut, shell, session, Tray, Menu, nativeImage } = require('electron');
const path = require('path');

let mainWindow = null;
let tray = null;
let isQuitting = false;

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'icons', 'icon.ico');

  mainWindow = new BrowserWindow({
    width: 820,
    height: 760,
    minWidth: 380,
    minHeight: 500,
    backgroundColor: '#0e1116',
    title: 'لَقْطَة',
    icon: iconPath,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.webContents.executeJavaScript(
      "document.getElementById('captureInput')?.focus();"
    ).catch(() => {});
  });

  // Open external links in default system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // Keep running in tray when closed (for instant global shortcut)
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  createTray(iconPath);
}

function createTray(iconPath) {
  if (tray) return;
  try {
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon.isEmpty() ? path.join(__dirname, '..', 'icons', 'icon-192.png') : icon);
    tray.setToolTip('لَقْطَة — Ctrl+Shift+Space للإضافة السريعة');
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'فتح لَقْطَة',
        click: () => showAndFocus()
      },
      { type: 'separator' },
      {
        label: 'خروج',
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ]);
    tray.setContextMenu(contextMenu);
    tray.on('click', () => showAndFocus());
  } catch {
    // Tray optional if icon fails
  }
}

function showAndFocus() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.executeJavaScript(
    "document.getElementById('captureInput')?.focus();"
  ).catch(() => {});
}

// Single instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showAndFocus());

  app.whenReady().then(() => {
    // Allow microphone & notifications for local app
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      if (permission === 'media' || permission === 'notifications') {
        callback(true);
      } else {
        callback(false);
      }
    });

    createWindow();

    // Global shortcut to capture from anywhere on Windows
    globalShortcut.register('CommandOrControl+Shift+Space', () => {
      if (mainWindow && mainWindow.isVisible() && mainWindow.isFocused()) {
        mainWindow.hide();
      } else {
        showAndFocus();
      }
    });
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    }
  });
}
