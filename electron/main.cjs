const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const { openDatabase } = require('./db.cjs');
const { createServices } = require('./services.cjs');

let win;
let store;
let api;
let sessionUser = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1280,
    minHeight: 800,
    backgroundColor: '#f5f7fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (!app.isPackaged) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist-renderer', 'index.html'));
  }
}

function safe(handler) {
  return async (_event, payload) => {
    try {
      return await handler(payload);
    } catch (error) {
      return { ok: false, message: error.message || 'Operation failed.' };
    }
  };
}

app.whenReady().then(async () => {
  store = await openDatabase(app);
  api = createServices(store);
  createWindow();

  ipcMain.handle('auth:login', async (_event, payload) => {
    const result = api.login(payload.username, payload.password);
    if (result.ok) sessionUser = result.user;
    return result;
  });
  ipcMain.handle('app:getSession', async () => sessionUser);
  ipcMain.handle('app:logout', async () => { sessionUser = null; return { ok: true }; });
  ipcMain.handle('lookups:list', async () => api.listLookups());
  ipcMain.handle('dashboard:get', async () => api.dashboard());
  ipcMain.handle('inventory:categorySave', safe((payload) => ({ ok: true, id: api.upsertCategory(payload, sessionUser) })));
  ipcMain.handle('inventory:gaugeSave', safe((payload) => ({ ok: true, id: api.upsertGauge(payload, sessionUser) })));
  ipcMain.handle('inventory:productSave', safe((payload) => ({ ok: true, id: api.upsertProduct(payload, sessionUser) })));
  ipcMain.handle('sales:customerSave', safe((payload) => ({ ok: true, id: api.upsertCustomer(payload, sessionUser) })));
  ipcMain.handle('purchases:supplierSave', safe((payload) => ({ ok: true, id: api.upsertSupplier(payload, sessionUser) })));
  ipcMain.handle('purchases:save', safe((payload) => ({ ok: true, ...api.savePurchase(payload, sessionUser) })));
  ipcMain.handle('sales:save', safe((payload) => ({ ok: true, ...api.saveSale(payload, sessionUser) })));
  ipcMain.handle('payments:customerSave', safe((payload) => ({ ok: true, ...api.saveCustomerPayment(payload, sessionUser) })));
  ipcMain.handle('payments:supplierSave', safe((payload) => ({ ok: true, ...api.saveSupplierPayment(payload, sessionUser) })));
  ipcMain.handle('inventory:adjustSave', safe((payload) => ({ ok: true, ...api.saveStockAdjustment(payload, sessionUser) })));
  ipcMain.handle('reports:get', async (_e, payload) => api.reports(payload || {}));
  ipcMain.handle('ledger:customer', async (_e, customerId) => api.customerLedger(customerId));
  ipcMain.handle('ledger:supplier', async (_e, supplierId) => api.supplierLedger(supplierId));
  ipcMain.handle('backup:create', safe(() => api.backupDatabase()));
  ipcMain.handle('backup:restore', safe((filePath) => api.restoreDatabase(filePath)));
  ipcMain.handle('dialog:openBackup', async () => {
    const res = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'SQLite Backup', extensions: ['bak', 'sqlite3', 'db'] }] });
    return res.canceled ? null : res.filePaths[0];
  });

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
