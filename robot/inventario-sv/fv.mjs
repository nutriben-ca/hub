// Lector de inventario Nutribén en Farma Value (El Salvador), desde el portal sv.farmavalue.biz.
// Entra con FV_USUARIO / FV_PASSWORD (secretos de GitHub), abre Reportes → Inventarios,
// aplica los filtros fijos (todas las sucursales, Alter Farmacia, existencia mínima 0,
// activos, una columna por sucursal) y pulsa "Cargar" (tabla en pantalla, sin archivos).
//
// MODO PRUEBA (por defecto, DRY_RUN=1): solo lee, guarda capturas y HTML en ./capturas y
// NO escribe en la base. Sirve para confirmar la estructura de la tabla antes de activar la carga.
import { chromium } from 'playwright';
import fs from 'node:fs';

const URL_PORTAL = 'https://sv.farmavalue.biz/sv/main.php';
const USUARIO = (process.env.FV_USUARIO || '').trim();
const PASSWORD = process.env.FV_PASSWORD || '';
const DRY_RUN = (process.env.DRY_RUN || '1') !== '0';
const CAP = 'capturas';

if (!USUARIO || !PASSWORD) throw new Error('Faltan los secretos FV_USUARIO o FV_PASSWORD');
fs.mkdirSync(CAP, { recursive: true });

const paso = (m) => console.log(`[fv] ${m}`);
const foto = async (page, nombre) => {
  try { await page.screenshot({ path: `${CAP}/fv-${nombre}.png`, fullPage: true }); } catch (_) { /* sin foto */ }
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(30000);

try {
  // 1) Ingreso
  paso('abriendo portal');
  await page.goto(URL_PORTAL, { waitUntil: 'domcontentloaded' });
  await foto(page, '01-login');
  const pass = page.locator('input[type="password"]:visible').first();
  await pass.waitFor();
  const user = page.locator('input:visible:not([type="password"]):not([type="hidden"])').first();
  await user.fill(USUARIO);
  await pass.fill(PASSWORD);
  await pass.press('Enter');
  await page.getByText('Cerrar sesión').waitFor({ timeout: 60000 });
  paso('sesión iniciada');

  // 2) Reportes → Inventarios
  await page.getByText('Inventarios', { exact: true }).click();
  await page.waitForLoadState('domcontentloaded');
  await foto(page, '02-filtros');

  // 3) Filtros fijos. Los selects se buscan por las opciones que contienen, no por la etiqueta.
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
  await foto(page, '03-filtros-aplicados');

  // 4) Cargar (tabla en pantalla)
  await page.locator('input[value="Cargar"]:visible, button:visible:has-text("Cargar")').first().click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(3000);
  await foto(page, '04-resultado');

  // 5) Guardar la tabla tal cual para revisar su estructura
  const tablas = await page.$$eval('table', (ts) => ts.map((t) =>
    Array.from(t.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th,td')).map((td) => td.innerText.trim()))));
  fs.writeFileSync(`${CAP}/fv-tablas.json`, JSON.stringify(tablas, null, 2));
  fs.writeFileSync(`${CAP}/fv-resultado.html`, await page.content());
  const filas = tablas.reduce((n, t) => n + t.length, 0);
  paso(`tablas encontradas: ${tablas.length}, filas: ${filas}`);
  // Resumen en el log (el artefacto no siempre es descargable): encabezados, muestra y conteos.
  tablas.forEach((t, i) => {
    paso(`tabla ${i}: ${t.length} filas; encabezado: ${JSON.stringify(t[0] || [])}`);
    t.slice(1, 4).forEach((f) => paso(`  muestra: ${JSON.stringify(f)}`));
  });
  const principal = tablas.reduce((a, b) => (b.length > a.length ? b : a), []);
  const idxSuc = principal[0] ? principal[0].findIndex((h) => /sucursal/i.test(h)) : -1;
  const idxExi = principal[0] ? principal[0].findIndex((h) => /existencia/i.test(h)) : -1;
  if (idxSuc >= 0) {
    const conteo = {};
    principal.slice(1).forEach((f) => { const k = f[idxSuc]; conteo[k] = (conteo[k] || 0) + 1; });
    paso(`sucursales distintas: ${Object.keys(conteo).length} -> ${Object.keys(conteo).join(' ')}`);
    const hidro = principal.slice(1).filter((f) => /hidrolizada 1/i.test(f.join(' ')));
    paso(`filas Hidrolizada 1: ${hidro.length}; existencia total: ${hidro.reduce((n, f) => n + (Number(f[idxExi]) || 0), 0)}`);
  }
  if (!filas) throw new Error('No se encontró ninguna tabla después de "Cargar"');

  if (DRY_RUN) {
    paso('MODO PRUEBA: no se escribió nada en la base. Revise capturas/fv-tablas.json');
  } else {
    // La carga a cup_inventario se activa cuando la estructura de la tabla esté confirmada.
    throw new Error('Carga a la base aún no implementada: ejecute en modo prueba');
  }
} catch (e) {
  await foto(page, 'error');
  console.error(`[fv] ERROR: ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
