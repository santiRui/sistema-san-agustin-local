const $ = (s) => document.querySelector(s);
const portsList = $('#ports');
const portsEmpty = $('#ports-empty');
const logs = $('#logs');

function appendLog(msg) {
  const ts = new Date().toLocaleTimeString();
  logs.value += `[${ts}] ${msg}\n`;
  logs.scrollTop = logs.scrollHeight;
}

// Interceptar todas las salidas de consola del renderer y errores globales
function fmt(a){
  if (a && a.stack) return a.stack;
  if (typeof a === 'object') { try { return JSON.stringify(a); } catch { return String(a); } }
  return String(a);
}
const nativeConsole = { ...console };
['log','info','warn','error'].forEach(m => {
  const original = nativeConsole[m]?.bind(console) || (()=>{});
  console[m] = (...args) => {
    try { original(...args); } catch {}
    appendLog(`[UI:${m}] ${args.map(fmt).join(' ')}`);
  };
});
window.addEventListener('error', (e) => {
  appendLog(`[UI:error] ${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`);
});
window.addEventListener('unhandledrejection', (e) => {
  const reason = e.reason && e.reason.stack ? e.reason.stack : String(e.reason);
  appendLog(`[UI:unhandledRejection] ${reason}`);
});

window.api.onLog(appendLog);
window.api.onWeight((w) => appendLog(`[LECTURA] ${w} kg`));

async function refreshPorts() {
  const ports = await window.api.listPorts();
  portsList.innerHTML = '';
  if (!ports || ports.length === 0) {
    portsEmpty.style.display = 'block';
    return;
  }
  portsEmpty.style.display = 'none';
  for (const p of ports) {
    const li = document.createElement('li');
    li.textContent = p.friendlyName || p.path;
    li.style.cursor = 'pointer';
    li.addEventListener('click', () => {
      $('#scale-port').value = p.path;
    });
    portsList.appendChild(li);
  }
}

$('#btn-refresh').addEventListener('click', refreshPorts);

$('#btn-open').addEventListener('click', async () => {
  const path = $('#scale-port').value.trim();
  const baudRate = Number($('#scale-baud').value.trim() || '9600');
  if (!path) { appendLog('[UI] Ingresa un puerto, ej: COM4'); return; }
  const res = await window.api.openScale({ path, baudRate });
  if (!res?.ok) appendLog(`[UI] Error: ${res.error}`);
});

$('#btn-close').addEventListener('click', async () => {
  const res = await window.api.closeScale();
  if (!res?.ok) appendLog(`[UI] Error: ${res.error}`);
});

$('#btn-poll-start').addEventListener('click', async () => {
  const res = await window.api.startPolling({ intervalMs: 1000 });
  if (!res?.ok) appendLog(`[UI] Error: ${res.error}`);
});

$('#btn-poll-stop').addEventListener('click', async () => {
  await window.api.stopPolling();
});

$('#btn-supabase').addEventListener('click', async () => {
  const el = $('#supabase-status');
  el.textContent = 'Probando...';
  const res = await window.api.supabaseTest();
  el.textContent = res.ok ? 'Conexión OK' : `Error: ${res.error}`;
  appendLog(`[SUPABASE] ${el.textContent}`);
});

// Inicial
appendLog('UI iniciada.');
refreshPorts();
