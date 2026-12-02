// Lector de inventario Nutribén en Farma Value (El Salvador), desde el portal sv.farmavalue.biz.
// Entra con FV_USUARIO / FV_PASSWORD (secretos de GitHub), abre Reportes → Inventarios,
// aplica filtros fijos (todas las sucursales, Alter Farmacia, existencia mínima 0,
// distribución todos, activos, "Sucursal como Columna") y pulsa Cargar (tabla en pantalla).
//
// DRY_RUN=1 (prueba): solo lee y guarda capturas y resumen en el log. No escribe en la base.
// DRY_RUN=0 (real): además reemplaza el inventario de cada farmacia de Farma Value en cup_inventario.
// Centro de distribución (FE00), FE99 y FE996 (Tesorería) quedan fuera.
import { chromium } from 'playwright';
import fs from 'node:fs';

const URL_PORTAL = 'https://sv.farmavalue.biz/sv/main.php';
const USUARIO = (process.env.FV_USUARIO || '').trim();
const PASSWORD = process.env.FV_PASSWORD || '';
const DRY_RUN = (process.env.DRY_RUN || '1') !== '0';
const SB_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
const SB_KEY = (process.env.SUPABASE_SERVICE_KEY || '').trim();
const CAP = 'capturas';
let corridaId = (process.env.CORRIDA_ID || '').trim();
const EXCLUIR = new Set(['FE00', 'FE99', 'FE996']);
const MIN_SUCURSALES = 37;

if (!USUARIO || !PASSWORD) throw new Error('Faltan los secretos FV_USUARIO o FV_PASSWORD');
if (!DRY_RUN && (!SB_URL || !SB_KEY)) throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_KEY para la carga real');
fs.mkdirSync(CAP, { recursive: true });

const paso = (m) => console.log(`[fv] ${m}`);
const foto = async (page, nombre) => {
  try { await page.screenshot({ path: `${CAP}/fv-${nombre}.png`, fullPage: true }); } catch (_) { /* sin foto */ }
};
const sinAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
// "FE01 - SSV (Escalon)" -> "SSV (ESCALON)"; "Farma Value SSV (Escalon)" -> "SSV (ESCALON)"
const claveSucursal = (s) => sinAcento(s.replace(/^FE\d+\s*-\s*/i, '').replace(/^FARMA VALUE\s*/i, '')).replace(/[^A-Z0-9]/g, '');

// Nombre del portal -> id en cup_productos
const PRODUCTOS = [
  [/1 hidrolizada/i, 1], [/2 hidrolizada/i, 2], [/sin lactosa/i, 5], [/arroz hidrolizado/i, 12],
  [/bajo peso/i, 11], [/comfort/i, 6], [/continuacion pro.*400/i, 9], [/continuacion pro.*800/i, 8],
  [/crecimiento/i, 10], [/natal pro.*400/i, 3], [/natal pro.*800/i, 4], [/soja/i, 7],
];
const idProducto = (nombre) => (PRODUCTOS.find(([re]) => re.test(nombre)) || [])[1];

async function sb(path, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const texto = await r.text();
  return texto ? JSON.parse(texto) : null;
}

async function corrida(patch) {
  if (DRY_RUN || !SB_URL) return;
  if (!corridaId) {
    const [row] = await sb('invsv_corridas', { method: 'POST', prefer: 'return=representation', body: { cadena: 'fv', origen: 'programada', ...patch } });
    corridaId = String(row.id);
  } else {
    await sb(`invsv_corridas?id=eq.${corridaId}`, { method: 'PATCH', body: patch });
  }
}
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(120000); // el portal a veces tarda hasta 1 min o más en responder

try {
  await corrida({ estado: 'corriendo', inicio_at: new Date().toISOString() });
  // 1) Ingreso
  paso('abriendo portal');
  // El portal responde a ratos (sobre todo a fin de mes): hasta tres intentos.
  for (let intento = 1; ; intento++) {
    try {
      await page.goto(URL_PORTAL, { waitUntil: 'commit', timeout: 150000 });
      await page.locator('input[type="password"]:visible').first().waitFor({ timeout: 150000 });
      break;
    } catch (e) {
      paso(`intento ${intento} de abrir el portal falló: ${e.message.split('\n')[0]}`);
      if (intento >= 3) throw e;
      await page.waitForTimeout(30000);
    }
  }
  await foto(page, '01-login');
  // Enviar usuario y clave: el portal a veces no responde, así que se reintenta (hasta 3 veces).
  for (let intento = 1; ; intento++) {
    try {
      const pass = page.locator('input[type="password"]:visible').first();
      await pass.waitFor({ timeout: 150000 });
      const user = page.locator('input:visible:not([type="password"]):not([type="hidden"])').first();
      await user.fill(USUARIO);
      await pass.fill(PASSWORD);
      await pass.press('Enter', { noWaitAfter: true });
      await page.getByText('Cerrar sesión').waitFor({ timeout: 150000 });
      break;
    } catch (e) {
      paso(`intento ${intento} de iniciar sesión falló: ${e.message.split('\n')[0]}`);
      if (intento >= 3) throw e;
      await page.waitForTimeout(30000);
      await page.goto(URL_PORTAL, { waitUntil: 'commit', timeout: 150000 }).catch(() => {});
    }
  }
  paso('sesión iniciada');

  // 2) Reportes → Inventarios
  await page.getByText('Inventarios', { exact: true }).click();
  await page.waitForLoadState('domcontentloaded');
  await foto(page, '02-filtros');

  // 3) Filtros fijos
  const elegirOpcion = async (opcion, nombre) => {
    const sel = page.locator('select:visible').filter({ has: page.locator(`option:text-is("${opcion}")`) }).first();
    await sel.selectOption({ label: opcion }).catch(() => paso(`aviso: no se pudo elegir "${opcion}" en ${nombre}`));
  };
  const bloque = (etiqueta) => page.locator(`text=${etiqueta}`).locator('xpath=..');
  await bloque('Sucursal(es):').getByText('Todas', { exact: true }).click().catch(() => paso('aviso: sucursales "Todas"'));
  await bloque('Producto(s):').getByText('Todos', { exact: true }).click().catch(() => paso('aviso: productos "Todos"'));
  await elegirOpcion('0 Existencia', 'existencia mínima');
  await elegirOpcion('Todos', 'distribución');
  await elegirOpcion('Activos', 'estado');
  await elegirOpcion('Sucursal como Columna', 'formato');
  // Cambiar un filtro recarga la página del portal: esperar a que termine antes de pulsar Cargar.
  await page.waitForLoadState('load', { timeout: 150000 }).catch(() => {});
  await page.waitForTimeout(3000);
  await foto(page, '03-filtros-aplicados');

  // 4) Cargar (tabla en pantalla)
  await page.locator('input[value="Cargar"]:visible, button:visible:has-text("Cargar")').first().click({ timeout: 150000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(3000);
  await foto(page, '04-resultado');

  // 5) Opciones de sucursal del portal (FE## - nombre)
  const opcionesSuc = await page.$$eval('option', (os) => os.map((o) => o.textContent.trim()).filter((t) => /^FE\d+\s*-/i.test(t)));
  const tablas = await page.$$eval('table', (ts) => ts.map((t) =>
    Array.from(t.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th,td')).map((td) => td.innerText.trim()))));
  fs.writeFileSync(`${CAP}/fv-tablas.json`, JSON.stringify(tablas, null, 2));
  fs.writeFileSync(`${CAP}/fv-resultado.html`, await page.content());

  const principal = tablas.reduce((a, b) => (b.length > a.length ? b : a), []);
  const cab = principal[0] || [];
  const iSuc = cab.findIndex((h) => /^sucursal$/i.test(h));
  const iExi = cab.findIndex((h) => /^existencia$/i.test(h));
  const iNom = cab.findIndex((h) => /^nombre$/i.test(h));
  if (iSuc < 0 || iExi < 0 || iNom < 0) throw new Error(`Encabezado inesperado: ${JSON.stringify(cab)}`);
  const filas = principal.slice(1).filter((f) => f[iSuc]);
  paso(`filas con datos: ${filas.length}; opciones de sucursal en portal: ${opcionesSuc.length}`);
  if (!filas.length) throw new Error('La tabla de Cargar llegó vacía');

  // 6) Cruce de sucursales del portal con cup_sucursales (Farma Value, El Salvador)
  const suc = DRY_RUN && !SB_URL ? [] : await sb('cup_sucursales?cadena=eq.Farma%20Value&pais=eq.El%20Salvador&select=id,codigo,nombre');
  const porClave = new Map(suc.map((s) => [claveSucursal(s.nombre), s]));
  const feAId = new Map();
  for (const op of opcionesSuc) {
    const fe = op.match(/^(FE\d+)/i)[1].toUpperCase();
    if (EXCLUIR.has(fe)) continue;
    const s = porClave.get(claveSucursal(op));
    if (s) feAId.set(fe, s);
    else paso(`sin par en la base: ${op}`);
  }
  const cruzadas = new Set([...feAId.values()].map((s) => s.id)).size;
  paso(`sucursales cruzadas: ${cruzadas} de ${suc.length} (Farma Value)`);

  // 7) Filas a cargar
  const ahora = new Date().toISOString();
  const fuente = `Farma Value · portal Inventarios · lectura ${ahora.slice(0, 10)}`;
  const cargar = new Map(); // "sucId|prodId" -> fila
  const noMapeadas = new Set();
  for (const f of filas) {
    const fe = String(f[iSuc]).toUpperCase();
    if (EXCLUIR.has(fe)) continue;
    const s = feAId.get(fe);
    const p = idProducto(f[iNom]);
    if (!s) { noMapeadas.add(fe); continue; }
    if (!p) { paso(`producto sin id: ${f[iNom]}`); continue; }
    const cant = Number(f[iExi]);
    if (!Number.isFinite(cant) || cant < 0) { paso(`existencia inválida ${fe} ${f[iNom]}: ${f[iExi]}`); continue; }
    cargar.set(`${s.id}|${p}`, { sucursal_id: s.id, producto_id: p, cantidad: cant, actualizado_at: ahora, fuente });
  }
  const tot = [...cargar.values()].reduce((n, r) => n + r.cantidad, 0);
  paso(`filas a cargar: ${cargar.size}; existencia total: ${tot}; sin mapear: ${[...noMapeadas].join(' ') || 'ninguna'}`);

  // Resumen de control: Hidrolizada 1 (id 1)
  const h1 = [...cargar.values()].filter((r) => r.producto_id === 1).reduce((n, r) => n + r.cantidad, 0);
  paso(`control Hidrolizada 1 (id 1): existencia ${h1}`);

  // 8) Salvaguardas antes de escribir
  if (cruzadas < MIN_SUCURSALES) throw new Error(`Solo cruzaron ${cruzadas} sucursales; se requieren ${MIN_SUCURSALES}. No se escribe nada.`);

  if (DRY_RUN) {
    paso('MODO PRUEBA: no se escribió nada en la base.');
  } else {
    const lote = [...cargar.values()];
    // Quitar filas viejas de estas farmacias para productos que ya no aparecen en el portal.
    const sucIds = [...new Set(lote.map((r) => r.sucursal_id))];
    const prodIds = [...new Set(lote.map((r) => r.producto_id))];
    await sb(`cup_inventario?sucursal_id=in.(${sucIds.join(',')})&producto_id=not.in.(${prodIds.join(',')})`, { method: 'DELETE', prefer: 'return=minimal' });
    await sb('cup_inventario?on_conflict=sucursal_id,producto_id', {
      method: 'POST', body: lote, prefer: 'resolution=merge-duplicates,return=minimal',
    });
    paso(`carga real: ${lote.length} filas escritas en cup_inventario`);
    await corrida({ estado: 'ok', fin_at: new Date().toISOString(), sucursales: sucIds.length });
  }
} catch (e) {
  await foto(page, 'error');
  console.error(`[fv] ERROR: ${e.message}`);
  await corrida({ estado: 'error', fin_at: new Date().toISOString(), detalle: String(e.message).slice(0, 400) }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
