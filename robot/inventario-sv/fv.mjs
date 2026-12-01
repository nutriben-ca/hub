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

  // 3) Filtros fijos (los campos se confirman con la primera corrida de prueba)
  // Sucursales: "Todas"; Productos: "Todos" (ambos son enlaces junto a su etiqueta)
  const bloque = (etiqueta) => page.locator(`text=${etiqueta}`).locator('xpath=..');
  await bloque('Sucursal(es):').getByText('Todas', { exact: true }).click().catch(() => paso('aviso: no se pudo pulsar "Todas" en sucursales'));
  await bloque('Producto(s):').getByText('Todos', { exact: true }).click().catch(() => paso('aviso: no se pudo pulsar "Todos" en productos'));
  await page.selectOption('select:near(:text("Mínimo de Existencia"))', { label: '0 Existencia' }).catch(() => paso('aviso: mínimo de existencia'));
  await page.selectOption('select:near(:text("Distribución de Producto"))', { label: 'Todos' }).catch(() => paso('aviso: distribución'));
  await page.selectOption('select:near(:text("Estado:"))', { label: 'Activos' }).catch(() => paso('aviso: estado'));
  await page.selectOption('select:near(:text("Formato:"))', { label: 'Una Columna por Sucursal' }).catch(() => paso('aviso: formato'));
  await foto(page, '03-filtros-aplicados');

  // 4) Cargar (tabla en pantalla)
  await page.getByRole('button', { name: 'Cargar' }).click();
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
