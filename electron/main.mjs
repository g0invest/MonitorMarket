// MonitorMarket como aplicación de escritorio: un solo ejecutable, sin navegador aparte.
// · El servidor corre DENTRO de este proceso (no queda nada en segundo plano): al cerrar la última ventana la app
//   termina por completo, servidor y conexiones incluidos.
// · Una sola instancia: si ya está abierta, doble clic al ejecutable solo trae la ventana al frente.
// · Puerto libre automático (si el preferido está ocupado por otro programa, usa otro).
// · Datos junto al ejecutable (carpeta "MonitorMarket-datos"); se pueden mover con la variable CHARTLAB_DATA.
// · Claves de exchange cifradas con el sistema (DPAPI de Windows) mediante safeStorage.
import { app, BrowserWindow, shell, safeStorage, Menu, dialog, nativeTheme, session } from 'electron';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const PREFERRED = Number(PKG.cmPort) || 7420;

// Edición para compartir (portátil): perfil del navegador (almacenamiento local, caché, llave de cifrado) dentro de su
// propia carpeta de datos → nada en %APPDATA% y nada compartido con otra copia ni con la edición personal.
if (app.isPackaged && !PKG.cmAttach) {
  try { app.setPath('userData', path.join(dataDir(), 'perfil')); } catch {}
}
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

app.setAppUserModelId(PKG.cmAppId || 'com.g0invest.monitormarket');
nativeTheme.themeSource = 'dark';
Menu.setApplicationMenu(null);

// Datos: junto al .exe portátil (o al ejecutable), salvo que se indique otra carpeta
function dataDir() {
  // la edición para compartir ignora variables de entorno: solo usa su carpeta junto al .exe (nunca la de otra edición)
  if (process.env.CHARTLAB_DATA && (!app.isPackaged || PKG.cmAttach)) return path.resolve(process.env.CHARTLAB_DATA);
  if (!app.isPackaged) return path.join(ROOT, 'data');
  const base = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe'));
  const dir = path.join(base, 'MonitorMarket-datos');
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); return dir; }
  catch { return path.join(app.getPath('userData'), 'datos'); } // carpeta de solo lectura (p. ej. dentro de Program Files)
}

function freePort(start) {
  const tryPort = (p) => new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(null));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(p)));
  });
  return (async () => { for (let p = start; p < start + 40; p++) if (await tryPort(p)) return p; return 0; })();
}

async function isOurs(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/exchanges`, { signal: AbortSignal.timeout(1500) });
    return r.ok && Array.isArray((await r.json()).available);
  } catch { return false; }
}

let win = null;
let srv = null;
const sameOrigin = (url, base) => { try { return new URL(url).origin === new URL(base).origin; } catch { return false; } };

function createWindow(url) {
  const w = new BrowserWindow({
    width: 1440, height: 880, minWidth: 640, minHeight: 480, show: false, backgroundColor: '#000000', title: 'MonitorMarket',
    icon: path.join(ROOT, 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, webSecurity: true, devTools: !app.isPackaged },
  });
  w.once('ready-to-show', () => { w.maximize(); w.show(); });
  // enlaces externos (X, licencias, webs de APIs) en el navegador del sistema; ventanas propias ("abrir en ventana nueva") dentro de la app
  w.webContents.setWindowOpenHandler(({ url: u }) => {
    if (sameOrigin(u, url)) return { action: 'allow', overrideBrowserWindowOptions: { backgroundColor: '#000000', autoHideMenuBar: true, icon: path.join(ROOT, 'build', 'icon.png') } };
    if (/^https:\/\//i.test(u)) shell.openExternal(u); // solo enlaces cifrados al navegador del sistema
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, u) => { if (!sameOrigin(u, url)) { e.preventDefault(); if (/^https:\/\//i.test(u)) shell.openExternal(u); } });
  // F11 pantalla completa · Ctrl+R recargar · F12 herramientas (solo en desarrollo)
  w.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { w.setFullScreen(!w.isFullScreen()); e.preventDefault(); }
    else if ((input.control && input.key.toLowerCase() === 'r') || input.key === 'F5') { w.webContents.reload(); e.preventDefault(); }
    else if (input.key === 'F12' && !app.isPackaged) w.webContents.toggleDevTools();
  });
  w.loadURL(url);
  return w;
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(async () => {
  // permisos del navegador: solo notificaciones (alertas) y copiar al portapapeles; nada de cámara, micrófono, ubicación…
  const OK_PERM = new Set(['notifications', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(OK_PERM.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => OK_PERM.has(perm));
  try {
    // edición personal: si su servidor de siempre ya está encendido, la ventana se conecta a él (no se duplica nada)
    if (PKG.cmAttach && await isOurs(PREFERRED)) {
      win = createWindow(`http://127.0.0.1:${PREFERRED}/`);
      win.on('closed', () => { win = null; });
      return;
    }
    process.env.CHARTLAB_DATA = dataDir();
    process.env.PORT = String(await freePort(PREFERRED));
    if (safeStorage.isEncryptionAvailable()) {
      globalThis.__cmSealer = {
        seal: (buf) => safeStorage.encryptString(buf.toString('base64')),
        open: (buf) => Buffer.from(safeStorage.decryptString(buf), 'base64'),
      };
    }
    srv = await import(pathToFileURL(path.join(ROOT, 'server', 'index.js')).href);
    const port = await srv.ready;
    win = createWindow(`http://127.0.0.1:${port}/`);
    win.on('closed', () => { win = null; });
    // prueba automática: abre, espera y cierra la ventana como lo haría el usuario
    if (process.env.CM_SELFTEST) win.webContents.once('did-finish-load', () => setTimeout(() => win?.close(), Number(process.env.CM_SELFTEST) || 8000));
  } catch (e) {
    dialog.showErrorBox('MonitorMarket', `No se pudo iniciar / Could not start:\n\n${e?.stack || e}`);
    app.exit(1);
  }
});

// Cerrar = salir del todo (también en macOS): nada queda escuchando ni consultando en segundo plano
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  try { srv?.shutdown?.(); } catch {}
  // los temporizadores del servidor (consultas de precio, agenda…) no deben retrasar la salida
  setTimeout(() => process.exit(0), 300).unref?.();
});
