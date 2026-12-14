// Robot de inventario Nutribén en Farmacias Kielsa (Honduras), desde proveedoreshn.kielsa.com:8055.
// Entra con KIELSA_USUARIO / KIELSA_PASSWORD (secretos de GitHub), abre el "Reporte de Saldos
// Detallado" (SaldosDetallados.aspx, visor SSRS clásico) con Laboratorio=NUTRIBEN, Zona=todas e
// Item=todos, lo exporta a CSV y carga el resultado en cup_inventario vía cup_cargar_inventario
// (el mismo RPC que usa la carga manual de CSV en la consola).
//
// IMPORTANTE: escrito a partir de capturas de pantalla (incluye un grabado del flujo real hasta
// "View Report" y la exportación a CSV), no de una corrida automatizada contra el portal. El visor
// es un ReportViewer de SSRS con ids de control largos y variables entre instalaciones, así que los
// selectores aquí usan texto visible (Laboratorio/Zona/Item/View Report), no ids — más robusto pero
// sin garantía total. La primera corrida debe ser con DRY_RUN=1 y revisar las capturas.
//
// DRY_RUN=1 (por defecto): entra, genera el reporte, guarda capturas y el CSV exportado. No escribe nada.
// DRY_RUN=0: además llama cup_cargar_inventario con las filas leídas del CSV.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'https://proveedoreshn.kielsa.com:8055';
const env = (k, req = true) => {
  const v = (process.env[k] || '').trim();
  if (!v && req) throw new Error(`Falta el secreto ${k}`);
  return v;
};
const USUARIO = env('KIELSA_USUARIO');
const PASSWORD = env('KIELSA_PASSWORD');
const DRY_RUN = (process.env.DRY_RUN || '1') !== '0';
const SB_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const SB_OK = !!(SB_URL && SB_KEY);
if (!DRY_RUN && !SB_OK) throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_KEY para la carga real');
let corridaId = (process.env.CORRIDA_ID || '').trim();
const CAP = 'capturas';
fs.mkdirSync(CAP, { recursive: true });

// "K011 KIELSA COMAYAGUA METROPLAZA" -> "K011". Vistos también 99 (TGU Cerro Grande) y 992-997
// (visita médica, gastos regionales, tesorería, proyectos especiales) que no son punto de venta.
// K590 y K591 son las farmacias de Oncológicos (TGU y SPS): no son punto de canje, se excluyen.
const EXCLUIR = new Set(['K099', 'K992', 'K993', 'K994', 'K995', 'K997', 'K590', 'K591']);

// Descripción del portal -> id en cup_productos. Kielsa nombra "Pro-Ox" donde Farma Value/catálogo
// interno dicen "Pro-Alfa" — por eso el regex de continuación/natal acepta ambas variantes.
const PRODUCTOS = [
  [/arroz hidrolizado/i, 12], [/hidrolizada\D*1/i, 1], [/hidrolizada\D*2/i, 2], [/sin lactosa/i, 5],
  [/bajo peso/i, 11],
  // Confort 400 y Confort 800 son productos distintos; el catálogo de la cuponera solo tiene el 800.
  // Crecimiento 900 no existe (código viejo del portal, marcado con "#"); solo vale el 800.
  [/confort.*800/i, 6], [/crecimiento.*800/i, 10],
  [/continuacion.*pro.?(alfa|ox).*400/i, 9], [/continuacion.*pro.?(alfa|ox).*800/i, 8],
  [/natal.*pro.?(alfa|ox).*400/i, 3], [/natal.*pro.?(alfa|ox).*800/i, 4], [/so[jy]a/i, 7],
];
const idProducto = (nombre) => (PRODUCTOS.find(([re]) => re.test(nombre)) || [])[1];

const paso = (m) => console.log(`[kielsa] ${m}`);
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
      const [row] = await sb('cup_corridas', { method: 'POST', prefer: 'return=representation', body: { cadena: 'kielsa', origen: DRY_RUN ? 'manual prueba' : 'programada', ...patch } });
      corridaId = String(row.id);
    } else {
      await sb(`cup_corridas?id=eq.${corridaId}`, { method: 'PATCH', body: patch });
    }
  } catch (e) { console.error('[kielsa] no se pudo actualizar cup_corridas:', e.message); }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'es-HN', timezoneId: 'America/Tegucigalpa', viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
const page = await ctx.newPage();
page.setDefaultTimeout(25000);
const foto = (n) => page.screenshot({ path: `${CAP}/kielsa-${n}.png`, fullPage: true }).catch(() => {});

try {
  await corrida({ estado: 'corriendo', inicio_at: new Date().toISOString() });
  paso('login');
  await page.goto(`${BASE}/Login.aspx`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(800);
  // No confiamos en el texto "Usuario"/"Clave" (en la primera corrida real no se encontró en
  // ningún frame — puede ser una imagen, un atributo, o estar fuera del árbol de texto accesible).
  // En vez de eso: buscamos el primer input[type=password] visible en la página o en cualquiera
  // de sus frames, y usamos el input visible inmediatamente anterior en el DOM como el de usuario.
  // Esto es robusto a cómo esté rotulado el campo, mientras el formulario sea un login clásico
  // usuario+clave (confirmado en la captura).
  let loginFrame = null;
  let pass = null;
  for (const f of [page.mainFrame(), ...page.frames()]) {
    const cand = f.locator('input[type="password"]:visible').first();
    if (await cand.count().catch(() => 0)) { loginFrame = f; pass = cand; break; }
  }
  if (!loginFrame) throw new Error('No encontré ningún input de contraseña en Login.aspx (ni en frames)');
  const user = loginFrame.locator('xpath=(//input[@type="password"])[1]/preceding::input[not(@type="hidden")][1]').first();
  if (!(await user.count().catch(() => 0))) throw new Error('Encontré el campo de clave pero no el de usuario en Login.aspx');
  await user.fill(USUARIO);
  await pass.fill(PASSWORD);
  await loginFrame.getByRole('button', { name: /OK|Ingresar|Entrar/i }).first().click().catch(() =>
    loginFrame.locator('input[type="submit"], input[type="button"], button').first().click());
  await page.waitForLoadState('domcontentloaded');
  await foto('01-tras-login');
  if (/Login\.aspx/i.test(page.url())) throw new Error('No se pudo iniciar sesión (sigue en Login.aspx) — revisar usuario/clave');

  paso('abriendo Reporte de Saldos Detallado');
  await page.goto(`${BASE}/SaldosDetallados.aspx`, { waitUntil: 'domcontentloaded' });
  // Panel "Habilitar Reporte" colapsado al entrar.
  const habilitar = page.getByText('Habilitar Reporte', { exact: false }).first();
  if (await habilitar.count()) await habilitar.click().catch(() => {});
  await page.waitForTimeout(1000);
  await foto('02-filtros');

  // Laboratorio: <select> simple, ya trae NUTRIBEN.
  const selLab = page.locator('select').first();
  await selLab.selectOption({ label: 'NUTRIBEN' }).catch(() => {});

  // Zona e Item: parámetros multivalor de ReportViewer 2010. Cada uno es una caja de texto
  // (title "Zona place holder" / "Item place holder") seguida de un botón (title "Select a value")
  // que abre una lista de checkboxes. La corrida real del 10-dic mostró que quedaban vacíos, así
  // que aquí se marcan de forma explícita y se verifica que la caja ya no esté vacía.
  // Zona: igual que en el video de Fernando, todas menos CENTRO DISTRIBUCIÓN. Item: todos.
  const esperarVisor = async () => {
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForFunction(() => { const rv = window.$find && window.$find('ReportViewer1'); return !rv || !rv.get_isLoading(); }, null, { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(800);
  };
  // Estructura real (leída del HTML del portal el 10-dic): <span>Zona</span> ... <input type=text
  // id=..._txtValue> <input type=image id=..._ddDropDownButton>, y la lista vive en el div
  // id=..._divDropDown (mismo prefijo) con <input type=checkbox><label>.
  for (const etiqueta of ['Zona', 'Item']) {
    const boton = page.locator(`xpath=//span[normalize-space()="${etiqueta}"]/following::input[@type="image"][1]`);
    const idBoton = await boton.getAttribute('id');
    const prefijo = idBoton.replace(/_ddDropDownButton$/, '');
    const caja = page.locator(`[id="${prefijo}_txtValue"]`);
    await boton.click();
    await page.waitForTimeout(700);
    const marcados = await page.evaluate(({ etq, pre }) => {
      const cajas = [...document.querySelectorAll(`[id="${pre}_divDropDown"] input[type="checkbox"]`)];
      const texto = (c) => ((c.labels && c.labels[0] && c.labels[0].innerText) || '').trim();
      const out = [];
      for (const c of cajas) {
        const t = texto(c);
        const quiero = etq === 'Item' ? /select all/i.test(t) : !/select all/i.test(t) && !/distribuc/i.test(t);
        if (quiero && !c.checked) c.click();
        if (quiero) out.push(t);
      }
      return { vistos: cajas.map(texto), marcados: out };
    }, { etq: etiqueta, pre: prefijo });
    paso(`${etiqueta}: opciones vistas = ${marcados.vistos.length}; marcadas = ${marcados.marcados.slice(0, 6).join(' / ')}`);
    if (!marcados.marcados.length) throw new Error(`No pude marcar ninguna opción en el filtro ${etiqueta}`);
    await boton.click().catch(() => {}); // cierra la lista
    await esperarVisor();
    const valor = await caja.inputValue().catch(() => '');
    paso(`${etiqueta} quedó en: ${valor.slice(0, 80) || '(vacío)'}`);
    if (!valor.trim()) throw new Error(`El filtro ${etiqueta} quedó vacío después de marcarlo`);
  }
  await foto('03-filtros-todo');

  await page.getByRole('button', { name: /View Report/i }).click();
  // El visor es ReportViewer 2010 (v10, ver ScriptResource "Version=10.0.30319.1"). Las tablas del
  // marco del visor (spinner, layout) existen desde antes de que el reporte cargue, así que contar
  // <table> no sirve. Usamos la API cliente oficial del control: $find('ReportViewer1') expone
  // get_isLoading() y exportReport(formato). Esperamos a que termine de cargar Y a que aparezca la
  // cabecera "Existencia" del reporte.
  paso('esperando que el reporte termine de cargar');
  await page.waitForFunction(() => {
    const rv = window.$find && window.$find('ReportViewer1');
    return !!rv && !rv.get_isLoading() && /Existencia/i.test(document.body.innerText || '');
  }, null, { timeout: 180000, polling: 2000 });
  await page.waitForTimeout(1500);
  await foto('04-reporte');

  paso('exportando a CSV');
  let download;
  try {
    [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120000 }),
      page.evaluate(() => window.$find('ReportViewer1').exportReport('CSV')),
    ]);
  } catch (e) {
    // Plan B: el menú de exportar de la barra (ícono de disco -> "CSV (delimitado por comas)").
    paso(`exportReport('CSV') no funcionó (${e.message.split('\n')[0]}); intento por el menú`);
    await page.locator('[title*="xport" i]:visible').first().click();
    [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120000 }),
      page.getByText(/CSV/i).filter({ visible: true }).first().click(),
    ]);
  }
  const csvPath = `${CAP}/kielsa-reporte.csv`;
  await download.saveAs(csvPath);

  const csv = fs.readFileSync(csvPath, 'utf8').replace(/^﻿/, '');
  const lineas = csv.split(/\r?\n/).filter((l) => l.trim());
  const sep = (lineas[0].match(/;/g) || []).length > (lineas[0].match(/,/g) || []).length ? ';' : ',';
  const partir = (l) => { const o = []; let c = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o.map((x) => x.trim()); };
  const cab = partir(lineas[0]).map((x) => x.toLowerCase());
  // El CSV de SSRS usa los nombres internos de los campos (suc_nombre, articulo_nombre,
  // axb_existencia1), no los títulos visibles (Sucursal, Descripción, Existencia). Aceptamos ambos.
  const col = (...res) => cab.findIndex((h) => res.some((re) => re.test(h)));
  const iSuc = col(/^suc/, /sucursal/), iDesc = col(/articulo_nombre/, /descripci[oó]n/), iExist = col(/existencia/);
  paso(`CSV: ${lineas.length - 1} líneas; cabecera = ${cab.join(' | ')}`);
  paso(`CSV muestra: ${lineas.slice(1, 4).join('  ||  ').slice(0, 400)}`);
  if (iSuc < 0 || iDesc < 0 || iExist < 0) throw new Error(`No reconozco las columnas del CSV exportado: ${cab.join(' | ')}`);

  const out = [];
  for (const l of lineas.slice(1)) {
    const c = partir(l);
    const suc = (c[iSuc] || '').match(/^(K\d+)/i)?.[1]?.toUpperCase();
    if (!suc || EXCLUIR.has(suc)) continue;
    const nombre = c[iDesc] || '';
    const pid = idProducto(nombre);
    // Existencia viene con 3 decimales ("5,000" o "5.000" = 5 unidades). El último separador es
    // el decimal; cualquier otro separador anterior es de miles.
    const crudo = (c[iExist] || '').replace(/[^\d.,-]/g, '');
    const ult = Math.max(crudo.lastIndexOf(','), crudo.lastIndexOf('.'));
    const cant = Number(ult < 0 ? crudo : crudo.slice(0, ult).replace(/[.,]/g, '') + '.' + crudo.slice(ult + 1));
    if (!pid || isNaN(cant)) continue;
    // Varias presentaciones del portal caen en un mismo producto del catálogo (p. ej. Confort
    // 400 y 800, Crecimiento 800 y 900). cup_cargar_inventario sobrescribe por (sucursal, producto),
    // así que hay que sumarlas aquí o la última fila pisaría a la anterior.
    // La identidad de la sucursal es el texto completo ("K309 KIELSA ..."), no solo el código: el
    // portal trae dos sucursales distintas con el código K309.
    const sucTxt = (c[iSuc] || '').split(/\s+/).filter(Boolean).join(' ');
    const previa = out.find((f) => f.sucursal === sucTxt && f.producto_id === pid);
    if (previa) previa.cantidad += Math.max(0, Math.floor(cant));
    else out.push({ codigo: suc, sucursal: sucTxt, producto_id: pid, cantidad: Math.max(0, Math.floor(cant)), nombre }); // el portal a veces trae existencias negativas
  }
  paso(`${out.length} filas con producto y sucursal reconocidos (de ${lineas.length - 1} leídas del CSV)`);
  {
    // Resumen en el log para validar la corrida sin descargar artefactos.
    const porProd = {}; for (const f of out) porProd[f.nombre] = (porProd[f.nombre] || 0) + f.cantidad;
    paso(`sucursales distintas: ${new Set(out.map((f) => f.sucursal)).size}; unidades totales: ${out.reduce((a, f) => a + f.cantidad, 0)}`);
    for (const [n, u] of Object.entries(porProd)) paso(`  ${n} -> id ${idProducto(n)}: ${u} unidades`);
    const noRec = new Set(); for (const l of lineas.slice(1)) { const c = partir(l); if (!idProducto(c[iDesc] || '')) noRec.add(c[iDesc]); }
    const sucs = [...new Set(out.map((f) => f.sucursal))].sort();
    for (let i = 0; i < sucs.length; i += 8) paso(`SUC ${sucs.slice(i, i + 8).join(' ; ')}`);
    paso(`productos NO reconocidos: ${[...noRec].join(' / ') || 'ninguno'}`);
  }
  fs.writeFileSync(`${CAP}/kielsa-filas.json`, JSON.stringify(out, null, 2));

  if (out.length < 50) throw new Error(`Muy pocas filas reconocidas (${out.length}) — revisar selectores/capturas antes de confiar en esta corrida`);

  // Equivalencia de sucursales: el portal usa K###, la cuponera usa K### solo en algunas y KS###
  // (identificadas por nombre) en el resto. Se cruza primero por código y luego por nombre normalizado.
  let cargadas = 0, rechazadas = 0, lote = [];
  if (SB_OK) {
    const norm = (t) => (t || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^K\d+\s+/, '').replace(/[^A-Z0-9 ]/g, ' ').replace(/\bKIELSA\b/g, '').split(/\s+/).filter(Boolean).join(' ');
    const sucs = await sb('cup_sucursales?select=id,codigo,nombre,nombre_sp&cadena=eq.Farmacias%20Kielsa&limit=2000');
    const porCodigo = new Map(sucs.map((x) => [x.codigo.toUpperCase(), x]));
    const idsPorNombre = new Map();
    for (const x of sucs) for (const n of new Set([norm(x.nombre), norm(x.nombre_sp)])) {
      if (!n) continue;
      if (!idsPorNombre.has(n)) idsPorNombre.set(n, []);
      idsPorNombre.get(n).push(x.id);
    }
    // Paso 1: coincidencia exacta de código Y nombre. Esas sucursales de la cuponera quedan
    // reservadas, para que otra sucursal del portal con el mismo nombre no se las lleve
    // (K116 y K148 se llaman igual en el portal y son dos tiendas distintas).
    const reservado = new Map();
    for (const f of out) {
      const fila = porCodigo.get(f.codigo);
      if (fila && [norm(fila.nombre), norm(fila.nombre_sp)].includes(norm(f.sucursal))) reservado.set(f.sucursal, fila.id);
    }
    const tomados = new Set(reservado.values());
    const porNombreDePortal = new Set(out.map((f) => norm(f.sucursal)));
    // Paso 2: por nombre, prefiriendo una sucursal no reservada. Paso 3: solo por código, si el
    // nombre no cruza con nada (así las dos K309 del portal no se mezclan).
    const resolver = (f) => {
      if (reservado.has(f.sucursal)) return reservado.get(f.sucursal);
      const cands = idsPorNombre.get(norm(f.sucursal)) || [];
      if (cands.length) return cands.find((id) => !tomados.has(id)) || cands[0];
      // El portal repite códigos entre tiendas distintas (K062, K092, K149, K257, K309), así que
      // el código solo sirve si esa sucursal de la cuponera no la reclamó ya otra por nombre.
      const fila = porCodigo.get(f.codigo);
      return fila && !tomados.has(fila.id) && !porNombreDePortal.has(norm(fila.nombre_sp || fila.nombre)) ? fila.id : undefined;
    };
    const sinCruce = new Set(); const usadas = new Map(); const acum = new Map();
    const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Tegucigalpa' });
    for (const f of out) {
      const id = resolver(f);
      if (!id) { sinCruce.add(f.sucursal); continue; }
      if (!usadas.has(id)) usadas.set(id, new Set());
      usadas.get(id).add(f.sucursal);
      // Dos sucursales del portal pueden caer en la misma de la cuponera (K116 y K148, ambas
      // "Juticalpa Los Poetas"): se suman, porque la carga no admite dos filas con la misma llave.
      const k = id + '|' + f.producto_id;
      if (acum.has(k)) acum.get(k).cantidad += f.cantidad;
      else acum.set(k, { sucursal_id: id, producto_id: f.producto_id, cantidad: f.cantidad, fuente: `Portal Kielsa · robot · lectura ${hoy}`, actualizado_at: new Date().toISOString() });
    }
    lote = [...acum.values()];
    const dobles = [...usadas.values()].filter((x) => x.size > 1).map((x) => [...x].join(' + '));
    paso(`sucursales del portal que comparten una misma sucursal de la cuponera (se suman): ${dobles.join(' ; ') || 'ninguna'}`);
    rechazadas = sinCruce.size;
    paso(`sucursales cruzadas con la cuponera: ${usadas.size} de ${new Set(out.map((f) => f.sucursal)).size} del portal; filas a cargar: ${lote.length}; unidades: ${lote.reduce((a, r) => a + r.cantidad, 0)}`);
    paso(`sucursales del portal SIN equivalente en la cuponera (${sinCruce.size}): ${[...sinCruce].join(' ; ')}`);
    paso(`sucursales Kielsa de la cuponera que NO vinieron en el portal: ${sucs.filter((x) => !usadas.has(x.id)).map((x) => x.codigo + ' ' + x.nombre).join(' ; ') || 'ninguna'}`);
    if (usadas.size < 200) throw new Error(`Solo cruzaron ${usadas.size} sucursales con la cuponera; se esperan más de 200. No se escribe nada.`);
  }
  if (DRY_RUN) {
    paso('DRY_RUN=1: no se escribió nada en Supabase.');
  } else {
    // Escritura directa con la llave de servicio (igual que el robot de Farma Value): el RPC
    // cup_cargar_inventario exige un usuario con rol de gerente y rechazaría al robot.
    for (let i = 0; i < lote.length; i += 500) {
      await sb('cup_inventario?on_conflict=sucursal_id,producto_id', { method: 'POST', body: lote.slice(i, i + 500), prefer: 'resolution=merge-duplicates,return=minimal' });
    }
    cargadas = lote.length;
    paso(`carga real: ${cargadas} filas escritas en cup_inventario`);
  }

  await corrida({ estado: 'ok', fin_at: new Date().toISOString(), filas: cargadas, detalle: DRY_RUN ? `prueba · ${out.length} filas leídas` : `${cargadas} filas cargadas, ${rechazadas} sin sucursal equivalente` });
  paso('listo');
} catch (e) {
  console.error('[kielsa] ERROR:', e.message);
  await corrida({ estado: 'error', fin_at: new Date().toISOString(), detalle: e.message.slice(0, 500) });
  await foto('99-error');
  // Diagnóstico directo en el log de la corrida (los artefactos no siempre son accesibles):
  try {
    console.error('[kielsa] diag url:', page.url());
    console.error('[kielsa] diag title:', await page.title().catch(() => '?'));
    const frames = [page.mainFrame(), ...page.frames()];
    console.error('[kielsa] diag frames:', frames.map((f) => f.url() || '(sin url)').join(' | '));
    for (const [i, f] of frames.entries()) {
      const nTablas = await f.locator('table').count().catch(() => -1);
      console.error(`[kielsa] diag frame#${i} tablas=${nTablas}`);
    }
    const rvEstado = await page.evaluate(() => {
      const rv = window.$find && window.$find('ReportViewer1');
      if (!rv) return 'sin ReportViewer1';
      let carga = '?'; try { carga = rv.get_isLoading(); } catch {}
      return `ReportViewer1 isLoading=${carga}`;
    }).catch((e) => 'error: ' + e.message);
    console.error('[kielsa] diag visor:', rvEstado);
    console.error('[kielsa] diag filtros html:', await page.evaluate(() => { const e = document.querySelector('[title="Zona place holder"]'); const t = e && e.closest('table') && (e.closest('table').parentElement.closest('table') || e.closest('table')); return t ? t.outerHTML.replace(/\s+/g, ' ').slice(0, 5000) : 'sin filtros'; }).catch((x) => 'error: ' + x.message));
    console.error('[kielsa] diag titles:', (await page.$$eval('[title]', (els) => els.map((e) => e.getAttribute('title')).filter(Boolean)).catch(() => [])).slice(0, 40).join(' | '));
    const texto = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ')).catch(() => '');
    console.error('[kielsa] diag texto visible (primeros 2000 car.):', texto.slice(0, 2000));
  } catch {}
  process.exitCode = 1;
} finally {
  await browser.close();
}
