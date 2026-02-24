const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path   = require('path');
const { spawn, spawnSync } = require('child_process');
const fs     = require('fs');
const etsy   = require('./etsy');

// ── Single-instance + deep-link protocol (must be before app ready) ──
if (process.defaultApp) {
  if (process.argv.length >= 2)
    app.setAsDefaultProtocolClient('starfighter', process.execPath, [path.resolve(process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient('starfighter');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); }

// ── State ─────────────────────────────────────────────────────────
let mainWindow      = null;
let pythonProcess   = null;
let lastTrendData   = null;
const FETCH_TIMEOUT = 32000; // ms — watchdog in Python fires at 28s

// ── Runner resolution ─────────────────────────────────────────────
// Packaged build: always uses bundled .exe (no Python required on user machine).
// Dev build: uses local .exe if built, otherwise falls back to system Python + .py script.
function resolveRunner(name) {
  if (app.isPackaged) {
    const exe = path.join(process.resourcesPath, 'python', name + '.exe');
    return fs.existsSync(exe) ? { exe, args: [] } : null;
  }
  // Dev — prefer pre-built exe in python/dist/, else use system Python
  const devExe = path.join(__dirname, 'python', 'dist', name + '.exe');
  if (fs.existsSync(devExe)) return { exe: devExe, args: [] };

  const script = path.join(__dirname, 'python', name + '.py');
  const python = findPython();
  if (python && fs.existsSync(script)) return { exe: python, args: [script] };
  return null;
}

function findPython() {
  const candidates = [
    'python', 'python3', 'py',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'python.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'python.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python310', 'python.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'python3.exe'),
    'C:\\Python312\\python.exe', 'C:\\Python311\\python.exe', 'C:\\Python310\\python.exe',
  ];
  for (const c of candidates) {
    try {
      const r = spawnSync(c, ['--version'], { timeout: 3000, encoding: 'utf8' });
      if (r.status === 0 && (r.stdout + r.stderr).includes('Python 3')) return c;
    } catch (_) {}
  }
  return null;
}

// ── Window ────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 640,
    title: 'Makers Market Dashboard — StarFighter Studio',
    backgroundColor: '#0a0a0f',
    frame: false,
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
    icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
    show: false,
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.webContents.once('did-finish-load', () => {
      // Show cached data immediately — app never starts blank
      mainWindow.webContents.send('trends-data', buildFallbackData(null));
      // Fetch live data silently in the background
      fetchTrendsData();
    });
  });

  // Open all target="_blank" links in the system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, navUrl) => {
    if (!navUrl.startsWith('file://')) { event.preventDefault(); shell.openExternal(navUrl); }
  });
}

// ── Trends fetcher ────────────────────────────────────────────────
function fetchTrendsData() {
  if (pythonProcess) { pythonProcess.kill(); pythonProcess = null; }

  const runner = resolveRunner('fetch_trends');
  if (!runner) {
    const msg = app.isPackaged
      ? 'Data fetcher not found. Please reinstall the app.'
      : 'Python 3 not found.\n\nInstall from python.org then run:\n  pip install pytrends';
    if (mainWindow) mainWindow.webContents.send('trends-error', msg);
    return;
  }

  if (mainWindow) mainWindow.webContents.send('trends-status', 'Fetching live data in background…');

  pythonProcess = spawn(runner.exe, runner.args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });

  let stdout = '', stderr = '', finished = false;

  const timeout = setTimeout(() => {
    if (finished) return;
    finished = true;
    if (pythonProcess) { pythonProcess.kill(); pythonProcess = null; }
    console.log('[Trends] Timed out — keeping cached data');
  }, FETCH_TIMEOUT);

  let stderrBuf = '';
  pythonProcess.stderr.on('data', d => {
    const txt = d.toString();
    stderr    += txt;
    stderrBuf += txt;
    const lines = stderrBuf.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length) {
      if (mainWindow) mainWindow.webContents.send('trends-status', lines[lines.length - 1]);
      stderrBuf = '';
    }
  });

  pythonProcess.stdout.on('data', d => { stdout += d.toString(); });

  const handleDone = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    pythonProcess = null;
    if (!mainWindow) return;

    const raw = stdout.trim();
    if (raw) {
      const s = raw.indexOf('{'), e = raw.lastIndexOf('}');
      if (s === -1 || e <= s) {
        sendFallback('Python returned unexpected output: ' + raw.substring(0, 200));
      } else {
        try {
          const data = JSON.parse(raw.slice(s, e + 1));
          lastTrendData = data;
          mainWindow.webContents.send('trends-data', data);
        } catch (err) {
          sendFallback('Could not parse trend data. Showing cached data.');
        }
      }
    } else {
      const hint = stderr.includes('pip install')          ? '\n\nRun: pip install pytrends'
                 : (stderr.includes('Rate') || stderr.includes('429')) ? '\n\nGoogle is rate-limiting — wait a few minutes.'
                 : '';
      sendFallback('No data returned.' + hint);
    }
  };

  pythonProcess.on('close', handleDone);
  pythonProcess.on('exit',  handleDone);
  pythonProcess.on('error', err => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    pythonProcess = null;
    console.error('[Trends] Process error:', err.message);
  });
}

function sendFallback(warning) {
  const data = buildFallbackData(warning);
  lastTrendData = data;
  if (mainWindow) mainWindow.webContents.send('trends-data', data);
}

// ── Fallback / cached data ────────────────────────────────────────
function buildFallbackData(warning) {
  return {
    timeSeries: [
      { date:'2025-03-02', '3d printed dragon':67, '3d printed fidget':31, '3d printed toys':27, '3d printed keychain':10, '3d printed figurine':0 },
      { date:'2025-05-11', '3d printed dragon':77, '3d printed fidget':23, '3d printed toys':22, '3d printed keychain':8,  '3d printed figurine':0 },
      { date:'2025-07-06', '3d printed dragon':35, '3d printed fidget':17, '3d printed toys':22, '3d printed keychain':8,  '3d printed figurine':0 },
      { date:'2025-09-07', '3d printed dragon':55, '3d printed fidget':35, '3d printed toys':30, '3d printed keychain':9,  '3d printed figurine':0 },
      { date:'2025-11-09', '3d printed dragon':68, '3d printed fidget':37, '3d printed toys':42, '3d printed keychain':12, '3d printed figurine':0 },
      { date:'2025-12-07', '3d printed dragon':100,'3d printed fidget':56, '3d printed toys':55, '3d printed keychain':12, '3d printed figurine':0 },
      { date:'2026-01-11', '3d printed dragon':78, '3d printed fidget':73, '3d printed toys':47, '3d printed keychain':19, '3d printed figurine':0 },
      { date:'2026-02-08', '3d printed dragon':83, '3d printed fidget':68, '3d printed toys':41, '3d printed keychain':21, '3d printed figurine':13 },
      { date:'2026-02-22', '3d printed dragon':70, '3d printed fidget':56, '3d printed toys':45, '3d printed keychain':15, '3d printed figurine':6  },
    ],
    topSearched: [
      { query:'Articulated Dragon', value:100 }, { query:'Fidget Slug',      value:72 },
      { query:'Flexi Animal',       value:58  }, { query:'Toys',             value:52 },
      { query:'Vase / Planter',     value:38  }, { query:'Phone Stand',      value:32 },
      { query:'Keychain',           value:28  }, { query:'Miniatures / DnD', value:22 },
    ],
    risingSearched: [
      { query:'3D Printed Gift Box', value:110, tier:'hot'  },
      { query:'3D Printed Heart',    value:110, tier:'hot'  },
      { query:'3D Printed Planter',  value:80,  tier:'warm' },
      { query:'3D Printed Keychain', value:65,  tier:'warm' },
      { query:'Flexi Figurine',      value:50,  tier:'cool' },
      { query:'Phone Stand / Holder',value:45,  tier:'cool' },
    ],
    fetchedAt: new Date().toLocaleString() + ' (cached)',
    source:    'fallback',
    warning:   warning || null,
  };
}

// ── IPC: Trends ───────────────────────────────────────────────────
ipcMain.handle('refresh-data', () => fetchTrendsData());

// ── IPC: Etsy ─────────────────────────────────────────────────────
ipcMain.handle('etsy-login', async () => {
  try {
    if (!etsy.getApiKey()) return { error: 'NO_API_KEY' };
    await etsy.startLogin();
    return { success: true };
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('etsy-logout',        ()       => { etsy.logout(); return { success: true }; });
ipcMain.handle('etsy-fetch-store',   async () => {
  try   { return { success: true, data: await etsy.fetchStoreData(lastTrendData) }; }
  catch (e) { return { error: e.message }; }
});
ipcMain.handle('etsy-is-logged-in',  ()       => etsy.isLoggedIn());
ipcMain.handle('etsy-get-api-key',   ()       => ({ key: etsy.getApiKey() }));
ipcMain.handle('etsy-save-api-key',  (_, key) => {
  try   { etsy.saveApiKey(key.trim()); return { success: true }; }
  catch (e) { return { error: e.message }; }
});

// ── IPC: Inventory ────────────────────────────────────────────────
const INVENTORY_FILE = path.join(app.getPath('userData'), 'inventory.json');

function loadInventory() {
  try {
    if (fs.existsSync(INVENTORY_FILE)) return JSON.parse(fs.readFileSync(INVENTORY_FILE, 'utf8'));
  } catch (_) {}
  return { items: [], printers: [] };
}
function saveInventory(data) {
  try { fs.writeFileSync(INVENTORY_FILE, JSON.stringify(data, null, 2), 'utf8'); }
  catch (e) { console.error('[Inventory] Save failed:', e.message); }
}

ipcMain.handle('inventory-load', ()        => loadInventory());
ipcMain.handle('inventory-save', (_, data) => { saveInventory(data); return { success: true }; });

// ── IPC: Printer poll ─────────────────────────────────────────────
ipcMain.handle('printers-poll', async (_, printers) => {
  return new Promise(resolve => {
    const runner = resolveRunner('poll_printers');
    if (!runner) return resolve([printers.map(p => ({ id: p.id, online: false, error: 'Poller not available' }))]);

    const proc = spawn(runner.exe, runner.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    let stdout = '', stderr = '', done = false;
    const timeout = setTimeout(() => {
      if (!done) { done = true; proc.kill(); resolve(printers.map(p => ({ id: p.id, online: false, error: 'Timed out' }))); }
    }, 15000);

    proc.stdin.write(JSON.stringify(printers));
    proc.stdin.end();
    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      try {
        const s = stdout.indexOf('['), e = stdout.lastIndexOf(']');
        if (s >= 0 && e > s) resolve(JSON.parse(stdout.slice(s, e + 1)));
        else resolve(printers.map(p => ({ id: p.id, online: false, error: 'No response' })));
      } catch (_) {
        resolve(printers.map(p => ({ id: p.id, online: false, error: 'Parse error' })));
      }
    };
    proc.on('close', finish);
    proc.on('exit',  finish);
  });
});

// ── IPC: Window controls ──────────────────────────────────────────
ipcMain.handle('window-minimize', () => mainWindow?.minimize());
ipcMain.handle('window-maximize', () => { if (mainWindow?.isMaximized()) mainWindow.unmaximize(); else mainWindow?.maximize(); });
ipcMain.handle('window-close',    () => mainWindow?.close());
ipcMain.handle('open-external',   (_, u) => shell.openExternal(u));

// ── App lifecycle ─────────────────────────────────────────────────
app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (pythonProcess) pythonProcess.kill(); app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

// Deep link — Windows/Linux: second-instance fires when app is already running
app.on('second-instance', (_event, commandLine) => {
  const deepUrl = commandLine.find(arg => arg.startsWith('starfighter://'));
  if (deepUrl) etsy.handleDeepLink(deepUrl);
  if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
});

// Deep link — macOS
app.on('open-url', (event, deepUrl) => { event.preventDefault(); etsy.handleDeepLink(deepUrl); });
