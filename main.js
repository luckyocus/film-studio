"use strict";

const path = require("node:path");
const { app, BrowserWindow, dialog, Menu } = require("electron");

function createWindow() {
  const window = new BrowserWindow({
    icon: path.join(__dirname, "assets", "icon.png"),
    width: 1280,
    height: 800,
    backgroundColor: "#121212",
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  window.webContents.on("will-frame-navigate", event => event.preventDefault());
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.once("ready-to-show", () => window.show());
  window.loadFile(path.join(__dirname, "index.html")).catch(error => {
    if (window.isDestroyed()) return;
    dialog.showErrorBox("Film Studio could not open", error.message);
    window.close();
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
