import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { SerialPort } from 'serialport';
// Parser de líneas manual (quitamos ReadlineParser para tener control total)
import { createClient } from '@supabase/supabase-js';

// Cargar variables de entorno
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;
let scalePort = null;
let scaleParser = null; // ya no se usará, se mantiene por compatibilidad mínima
let scaleRawAccum = '';
let supabase = null;
let pollingInterval = null;
let logBuffer = [];
const DEBUG_SERIAL = false; // poner en true si quieres ver RAW/LINE en el log
// Control de estabilidad de peso
let candidateWeight = null;      // último peso leído
let lastChangeTs = 0;            // timestamp de última variación
let stableTimer = null;          // temporizador para declarar estable
let lastPublishedWeight = null;  // último peso publicado/guardado
const STABLE_DELAY_MS = 2000;    // 2s de estabilidad
const EPSILON = 0.001;           // tolerancia de comparación
let lastLoggedParsed = null;     // último valor mostrado en [BALANZA:PARSED]

function log(line) {
  if (mainWindow) {
    // Si hay buffer, vaciar primero
    if (logBuffer.length) {
      for (const l of logBuffer) mainWindow.webContents.send('log:append', l);
      logBuffer = [];
    }
    mainWindow.webContents.send('log:append', line);
  } else {
    logBuffer.push(line);
  }
}

function almostEqual(a, b) {
  return Math.abs(a - b) < EPSILON;
}

async function handleIncomingWeight(w) {
  const now = Date.now();
  if (candidateWeight === null || !almostEqual(w, candidateWeight)) {
    // Cambió el peso: reiniciar estabilidad
    log(`[BALANZA] Cambio de peso detectado: ${candidateWeight ?? 'N/A'} -> ${w}`);
    candidateWeight = w;
    lastChangeTs = now;
    if (stableTimer) { clearTimeout(stableTimer); stableTimer = null; }
    stableTimer = setTimeout(async () => {
      // Estable por 2s
      const stable = candidateWeight;
      log(`[BALANZA] Peso estable (${STABLE_DELAY_MS}ms): ${stable}`);
      // Evitar duplicados y no guardar 0.000
      if ((lastPublishedWeight === null || !almostEqual(stable, lastPublishedWeight)) && !almostEqual(stable, 0)) {
        lastPublishedWeight = stable;
        // Notificar a la UI
        try { mainWindow?.webContents.send('scale:weight', stable); } catch {}
        // Guardar en Supabase
        const ok = await insertReading(stable);
        if (ok) log(`[SUPABASE] Lectura estable enviada OK (peso=${stable})`);
      } else {
        if (almostEqual(stable, 0)) log('[BALANZA] Peso 0.000 ignorado (no se guarda)');
        else log('[BALANZA] Peso estable repetido, no se duplica');
      }
    }, STABLE_DELAY_MS);
  } else {
    // Peso igual al candidato: dejamos correr el temporizador hasta los 2s
  }
}

// Interceptar todas las salidas del proceso principal y errores globales
function formatArgs(args) {
  return args
    .map(a => {
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === 'object') {
        try { return JSON.stringify(a); } catch { return String(a); }
      }
      return String(a);
    })
    .join(' ');
}

const nativeConsole = { ...console };
['log', 'info', 'warn', 'error'].forEach((m) => {
  console[m] = (...args) => {
    try { nativeConsole[m](...args); } catch {}
    try { log(`[MAIN:${m}] ${formatArgs(args)}`); } catch {}
  };
});

process.on('uncaughtException', (err) => {
  log(`[MAIN:uncaughtException] ${err?.stack || err?.message || String(err)}`);
});
process.on('unhandledRejection', (reason) => {
  const msg = reason && reason.stack ? reason.stack : String(reason);
  log(`[MAIN:unhandledRejection] ${msg}`);
});

function createSupabase() {
  const SUPABASE_URL = process.env.SUPABASE_URL || '';
  const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
  } else {
    supabase = null;
  }
}

async function insertReading(peso) {
  try {
    if (!supabase) createSupabase();
    if (!supabase) throw new Error('Credenciales de Supabase no configuradas');
    const fecha = new Date().toISOString();
    const { error } = await supabase.from('lecturas_balanza').insert([
      { fecha_lectura: fecha, peso }
    ]);
    if (error) throw error;
    log(`[SUPABASE] Lectura insertada: ${peso}`);
    return true;
  } catch (err) {
    log(`[SUPABASE] Error al insertar: ${err.message}`);
    return false;
  }
}

function parseWeight(line) {
  // Protocolo ECO2 (observado): STX (0x02) + valor con 3 decimales + CR
  // Documentación aportada: "2 , XX.XXX , CR"; en práctica hemos visto "\u0002 0.000\r"
  const s = String(line).replace(/[\x00-\x1F\x7F]/g, '').trim(); // quitar controles
  // Intentar patrón explícito: '2 , XX.XXX ,'
  let m = s.match(/^\s*2\s*,\s*([+-]?\d{1,3}(?:[\.,]\d{3}))\s*,?\s*$/);
  if (!m) {
    // Fallback: tomar el último número con exactamente 3 decimales, con o sin espacios previos
    const all = [...s.matchAll(/[+-]?\d+(?:[\.,]\d{3})/g)];
    if (all.length === 0) return null;
    m = [null, all[all.length - 1][0]];
  }
  const raw = m[1].replace(',', '.');
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    },
    title: 'Sistema Local'
  });

  await mainWindow.loadFile(path.join(__dirname, 'index.html'));
  // Volcar cualquier log que haya quedado en buffer tras la carga
  if (logBuffer.length) {
    for (const l of logBuffer) mainWindow.webContents.send('log:append', l);
    logBuffer = [];
  }
  log('UI cargada.');
}

app.whenReady().then(() => {
  createSupabase();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// IPC
ipcMain.handle('serial:listPorts', async () => {
  try {
    const ports = await SerialPort.list();
    return ports.map(p => ({ path: p.path, friendlyName: `${p.friendlyName || p.manufacturer || ''} (${p.path}) ${p.vendorId ? '' : ''}`.trim() }));
  } catch (err) {
    log(`[SERIAL] Error listando puertos: ${err.message}`);
    return [];
  }
});

ipcMain.handle('serial:openScale', async (_evt, { path: portPath, baudRate = 9600 }) => {
  try {
    if (scalePort && scalePort.isOpen) {
      log('[BALANZA] Ya estaba abierta. Cerrando antigua...');
      await new Promise(res => scalePort.close(() => res()));
    }

    log(`[BALANZA] Abriendo puerto ${portPath} (baud=${baudRate})...`);
    scalePort = new SerialPort({ path: portPath, baudRate: Number(baudRate), autoOpen: true });
    scaleRawAccum = '';

    scalePort.on('open', () => log(`[BALANZA] Puerto abierto (${portPath}) con baud=${baudRate}`));
    scalePort.on('close', () => log('[BALANZA] Puerto cerrado'));
    scalePort.on('error', (e) => log(`[BALANZA] Error: ${e.message}`));

    // Log de bytes crudos y parser manual de líneas (\r y/o \n)
    scalePort.on('data', async (buf) => {
      try {
        const hex = Buffer.from(buf).toString('hex');
        const ascii = Buffer.from(buf).toString('latin1');
        if (DEBUG_SERIAL) log(`[BALANZA:RAW] bytes=${buf.length} hex=${hex} ascii=${JSON.stringify(ascii)}`);

        scaleRawAccum += ascii;
        // La balanza envía sólo CR (\r) sin LF: dividir por CR o LF
        const parts = scaleRawAccum.split(/[\r\n]+/);
        scaleRawAccum = parts.pop() ?? '';
        for (const line of parts) {
          // eliminar caracteres de control (STX/ETX, NUL, etc.) antes de trim
          const clean = line.replace(/[\x00-\x1F\x7F]/g, '').trim();
          if (!clean) continue;
          if (DEBUG_SERIAL) log(`[BALANZA:LINE] ${clean}`);
          const w = parseWeight(clean);
          if (w !== null) {
            if (!almostEqual(w, 0) && (lastLoggedParsed === null || !almostEqual(w, lastLoggedParsed))) {
              log(`[BALANZA:PARSED] peso=${w}`);
              lastLoggedParsed = w;
            }
            await handleIncomingWeight(w);
          } else {
            log(`[BALANZA] No se pudo parsear peso de: ${clean}`);
          }
        }
      } catch (err) {
        log(`[BALANZA] Error procesando datos: ${err.message}`);
      }
    });

    return { ok: true };
  } catch (err) {
    log(`[BALANZA] Error al abrir: ${err.message}`);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('serial:closeScale', async () => {
  try {
    if (scalePort && scalePort.isOpen) {
      await new Promise(res => scalePort.close(() => res()));
      log('[BALANZA] Cerrada');
    } else {
      log('[BALANZA] No estaba abierta');
    }
    return { ok: true };
  } catch (err) {
    log(`[BALANZA] Error al cerrar: ${err.message}`);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('supabase:test', async () => {
  try {
    createSupabase();
    if (!supabase) throw new Error('Faltan variables SUPABASE_URL/SUPABASE_ANON_KEY');
    const { error } = await supabase.from('lecturas_balanza').select('*').limit(1);
    if (error) throw error;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('polling:start', async (_evt, { intervalMs = 1000 } = {}) => {
  try {
    if (pollingInterval) clearInterval(pollingInterval);
    // En algunas balanzas escribir un comando puede pedir peso estable; dejamos placeholder
    pollingInterval = setInterval(() => {
      if (scalePort && scalePort.isOpen) {
        try { scalePort.write('\r'); } catch {}
      }
    }, intervalMs);
    log('[BALANZA] Polling iniciado');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('polling:stop', async () => {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
    log('[BALANZA] Polling detenido');
  }
  return { ok: true };
});
