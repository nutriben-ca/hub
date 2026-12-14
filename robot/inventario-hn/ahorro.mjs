// Robot de inventario Nutribén en Farmacias del Ahorro (Honduras), desde reportes.fahorro.biz/hn.
// Entra con AHORRO_USUARIO / AHORRO_PASSWORD (secretos de GitHub), pide el reporte "Inventario"
// con Laboratorio = Leches Nutriben, Mínimo de existencia 0, Estado Activos, formato largo
// (una fila por sucursal y producto) y lo carga en cup_inventario vía el RPC cup_cargar_inventario
// (el mismo que usa la carga manual de CSV en la consola).
//
// IMPORTANTE: escrito a partir de capturas de pantalla, no de una corrida real contra el portal.
// La primera corrida debe ser con DRY_RUN=1 y revisar las capturas antes de programarlo.
//
// DRY_RUN=1 (por defecto): entra, arma el reporte, guarda capturas y un resumen en el log. No escribe nada.
// DRY_RUN=0: además llama cup_cargar_inventario con las filas leídas.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'https://reportes.fahorro.biz/hn';
const env = (k, req = true) => {
  const v = (process.env[k] || '').trim();
  if (!v && req) throw new Error(`Falta el secreto ${k}`);
  return v;
};
const USUARIO = env('AHORRO_USUARIO');
const PASSWORD = env('AHORRO_PASSWORD');
const DRY_RUN = (process.env.DRY_RUN || '1') !== '0';
const SB_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const SB_OK = !!(SB_URL && SB_KEY);
if (!DRY_RUN && !SB_OK) throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_KEY para la carga real');
let corridaId = (process.env.CORRIDA_ID || '').trim();
const CAP = 'capturas';
fs.mkdirSync(CAP, { recursive: true });

// Sucursales que no son punto de venta real (centro de distribución, visita médica, gastos,
// tesorería, proyectos especiales) — vistas en el selector del portal el 10-dic-2026. Revisar
// si aparecen más códigos así al correr en real.
const EXCLUIR = new Set(['FA00', 'FA992', 'FA993', 'FA994', 'FA995', 'FA997']);

// Nombre del portal -> id en cup_productos (mismo catálogo que usa el robot de Farma Value)
const PRODUCTOS = [
  [/arroz hidrolizado/i, 12], [/hidrolizada\D*1/i, 1], [/hidrolizada\D*2/i, 2], [/1 hidrolizada/i, 1], [/2 hidrolizada/i, 2], [/sin lactosa/i, 5],
  [/bajo peso/i, 11], [/confort.*800/i, 6], [/continuacion.*pro.*400/i, 9], [/continuacion.*pro.*800/i, 8],
  [/crecimiento/i, 10], [/natal.*pro.*400/i, 3], [/natal.*pro.*800/i, 4], [/soja/i, 7],
];
const idProducto = (nombre) => (PRODUCTOS.find(([re]) => re.test(nombre)) || [])[1];

const paso = (m) => console.log(`[ahorro] ${m}`);
async function sb(path, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function corrida(patch) {
  if (!SB_OK) return;
  try {
    if (!corridaId) {
      const [row] = await sb('cup_corridas', { method: 'POST', prefer: 'return=representation', body: { cadena: 'ahorro', origen: DRY_RUN ? 'manual prueba' : 'programada', ...patch } });
      corridaId = String(row.id);
    } else {
      await sb(`cup_corridas?id=eq.${corridaId}`, { method: 'PATCH', body: patch });
    }
  } catch (e) { console.error('[ahorro] no se pudo actualizar cup_corridas:', e.message); }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'es-HN', timezoneId: 'America/Tegucigalpa', viewport: { width: 1400, height: 1000 } });
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
const foto = (n) => page.screenshot({ path: `${CAP}/ahorro-${n}.png`, fullPage: true }).catch(() => {});

try {
  await corrida({ estado: 'corriendo', inicio_at: new Date().toISOString() });
  paso('login');
  await page.goto(`${BASE}/index.php`, { waitUntil: 'domcontentloaded' });
  // Campos vistos: ícono de usuario + input, ícono de candado + input, botón "Ingresar".
  const campos = page.locator('input[type="text"], input:not([type])');
  await campos.first().fill(USUARIO);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: /Ingresar/i }).click();
  await page.waitForLoadState('domcontentloaded');
  await foto('01-tras-login');
  if (/index\.php/i.test(page.url())) throw new Error('No se pudo iniciar sesión (sigue en index.php) — revisar usuario/clave o captcha');

  paso('pidiendo reporte de inventario (Leches Nutriben, todas las sucursales, formato largo)');
  // URL de reporte vista el 10-dic-2026 tras elegir Laboratorio=Leches Nutriben, Mínimo existencia=0,
  // Distribución=Todos, Estado=Activos, formato "Una Columna por Sucursal": como en esta cuenta el
  // único laboratorio visible es Leches Nutriben, labTodos=1 ya filtra solo a Nutribén.
  await page.goto(`${BASE}/main.php?minExist=0&bodega=-1&opc=1&outputFmt=2&labTodos=1&prdTodos=1&g=1&f=reportes&r=61&sucTodos=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('table', { timeout: 20000 });
  await foto('02-reporte');

  const filas = await page.$$eval('table tr', (trs) => trs.map((tr) =>
    [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())
  ).filter((c) => c.length >= 5));
  paso(`${filas.length} filas leídas de la tabla`);

  // Columnas vistas: Codigo | Nombre | Codigo de Barra | Sucursal | Existencia | Precio | Impuesto | PrecioMaximo
  const out = [];
  for (const c of filas) {
    const [, nombre, , sucursal, existencia] = c;
    if (!sucursal || !/^FA\d+$/i.test(sucursal) || EXCLUIR.has(sucursal.toUpperCase())) continue;
    const pid = idProducto(nombre || '');
    const cant = Number((existencia || '').replace(/[^\d.-]/g, ''));
    if (!pid || isNaN(cant)) continue;
    out.push({ codigo: sucursal.toUpperCase(), producto_id: pid, cantidad: Math.max(0, Math.floor(cant)), nombre });
  }
  paso(`${out.length} filas con producto y sucursal reconocidos (de ${filas.length} leídas)`);
  fs.writeFileSync(`${CAP}/ahorro-filas.json`, JSON.stringify(out, null, 2));

  if (out.length < 50) throw new Error(`Muy pocas filas reconocidas (${out.length}) — revisar selectores/capturas antes de confiar en esta corrida`);

  let cargadas = 0, rechazadas = 0, lote = [];
  if (SB_OK) {
    const sucs = await sb('cup_sucursales?select=id,codigo&codigo=like.FA*&limit=2000');
    const porCodigo = new Map(sucs.map((x) => [x.codigo.toUpperCase(), x.id]));
    const sinCruce = new Set(); const usadas = new Set(); const acum = new Map();
    const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Tegucigalpa' });
    for (const f of out) {
      // El portal a veces escribe FA1 y la cuponera FA01: se prueba también con dos dígitos.
      const id = porCodigo.get(f.codigo) || porCodigo.get(f.codigo.replace(/^FA(\d)$/, 'FA0$1'));
      if (!id) { sinCruce.add(f.codigo); continue; }
      usadas.add(id);
      const k = id + '|' + f.producto_id;
      if (acum.has(k)) acum.get(k).cantidad += f.cantidad;
      else acum.set(k, { sucursal_id: id, producto_id: f.producto_id, cantidad: f.cantidad, fuente: `Portal Ahorro · robot · lectura ${hoy}`, actualizado_at: new Date().toISOString() });
    }
    lote = [...acum.values()];
    rechazadas = sinCruce.size;
    paso(`sucursales cruzadas con la cuponera: ${usadas.size}; filas a cargar: ${lote.length}; unidades: ${lote.reduce((a, r) => a + r.cantidad, 0)}`);
    paso(`códigos del portal SIN sucursal en la cuponera (${sinCruce.size}): ${[...sinCruce].join(' ') || 'ninguno'}`);
    const porProd = {}; for (const r of lote) porProd[r.producto_id] = (porProd[r.producto_id] || 0) + r.cantidad;
    paso(`unidades por producto (id): ${Object.entries(porProd).map(([k, v]) => k + '=' + v).join('  ')}`);
    const noRec = new Set(filas.map((f) => f[1]).filter((n) => n && !idProducto(n)));
    paso(`productos NO reconocidos: ${[...noRec].join(' / ') || 'ninguno'}`);
    if (usadas.size < 50) throw new Error(`Solo cruzaron ${usadas.size} sucursales con la cuponera. No se escribe nada.`);
  }
  if (DRY_RUN) {
    paso('DRY_RUN=1: no se escribió nada en Supabase.');
  } else {
    for (let i = 0; i < lote.length; i += 500) {
      await sb('cup_inventario?on_conflict=sucursal_id,producto_id', { method: 'POST', body: lote.slice(i, i + 500), prefer: 'resolution=merge-duplicates,return=minimal' });
    }
    cargadas = lote.length;
    paso(`carga real: ${cargadas} filas escritas en cup_inventario`);
  }

  await corrida({ estado: 'ok', fin_at: new Date().toISOString(), filas: cargadas, detalle: DRY_RUN ? `dry run · ${out.length} filas leídas` : `${cargadas} cargadas, ${rechazadas} rechazadas` });
  paso('listo');
} catch (e) {
  console.error('[ahorro] ERROR:', e.message);
  await corrida({ estado: 'error', fin_at: new Date().toISOString(), detalle: e.message.slice(0, 500) });
  await foto('99-error');
  process.exitCode = 1;
} finally {
  await browser.close();
}
