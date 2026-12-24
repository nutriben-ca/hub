// Robot de precios al público de fórmulas infantiles en Honduras: Farmacia Simán y Farmacias del
// Ahorro, 41 productos (productos.json). Lee las fichas públicas, sin usuario ni contraseña.
//
// Kielsa NO se consulta: su web rechaza consultas automáticas (403 de Cloudflare, verificado el
// 24-dic-2026). Se agrega cuando Kielsa dé un listado o un permiso.
//
// Por ahora solo prueba: escribe salida/precios.json, no toca ninguna base.
// Si una farmacia responde 401/403/429, el robot deja de consultarla en esa corrida.
import { chromium } from 'playwright';
import fs from 'node:fs';

const INTENTOS = 3;
const ESPERA_S = Number(process.env.ESPERA_S || 20);
const FARMACIAS = ['siman', 'ahorro'];
const productos = JSON.parse(fs.readFileSync(new URL('./productos.json', import.meta.url), 'utf8'));
fs.mkdirSync('salida', { recursive: true });

// Corre dentro de la página. Solo acepta el precio del producto de la ficha, nunca el de los
// "productos relacionados".
function leer({ farmacia, sku }) {
  const num = (t) => { const v = parseFloat(String(t).replace(/,/g, '')); return v >= 50 && v < 99999 ? v : null; };
  if (farmacia === 'siman') {
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      let d; try { d = JSON.parse(s.textContent); } catch { continue; }
      if (d['@type'] !== 'Product' || !d.offers || d.sku !== sku) continue;
      const precio = num([].concat(d.offers)[0].price);
      return precio ? { precio, nombre: d.name, detalle: '' } : { precio: null, nombre: d.name, detalle: 'Publicado en L 0.00' };
    }
    return null;
  }
  const txt = document.body.innerText;
  const h1 = document.querySelector('h1')?.innerText.trim();
  const m = txt.match(/Total \+ ISV \(L\.\)\s*([0-9][0-9,]*\.\d{2})/);
  const precio = num(document.querySelector('.cantidad-2')?.textContent.trim() || '') || (m && num(m[1]));
  if (h1 && precio) return { precio, nombre: h1, detalle: '' };
  if (/no cuenta con inventario/i.test(txt)) return { precio: null, detalle: 'Sin inventario' };
  if (/no encontramos la p.gina/i.test(txt)) return { precio: null, detalle: 'La URL ya no existe' };
  return null;
}

async function consultar(context, farmacia, url) {
  if (!url) return { precio: null, detalle: 'Sin URL en productos.json' };
  const sku = url.split('/').pop();
  let ultimo = '';
  for (let i = 1; i <= INTENTOS; i++) {
    const page = await context.newPage();
    try {
      const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
      const codigo = r?.status() ?? 0;
      if ([401, 403, 429].includes(codigo)) return { precio: null, bloqueo: true, detalle: `FALLO: el sitio rechazó la consulta (HTTP ${codigo})` };
      for (let k = 0; k < ESPERA_S * 2; k++) {
        await page.waitForTimeout(500);
        const res = await page.evaluate(leer, { farmacia, sku }).catch(() => null); // null mientras redirige
        if (res) return res;
      }
      ultimo = 'la página no terminó de cargar';
    } catch (e) {
      ultimo = String(e.message).split('\n')[0].slice(0, 120);
    } finally {
      await page.close();
    }
    await new Promise((ok) => setTimeout(ok, 2000 * i));
  }
  return { precio: null, detalle: `FALLO tras ${INTENTOS} intentos: ${ultimo}` };
}

const browser = await chromium.launch();
const context = await browser.newContext({ locale: 'es-HN' });
const filas = [];
const seguidos = { siman: 0, ahorro: 0 };
for (const p of productos) {
  const fila = { num: p.num, marca: p.marca, nombre: p.nombre };
  for (const f of FARMACIAS) {
    const r = seguidos[f] >= 3 ? { precio: null, detalle: 'FALLO: omitido, la farmacia dejó de responder' } : await consultar(context, f, p[f]);
    seguidos[f] = r.bloqueo ? 3 : r.detalle.startsWith('FALLO') ? seguidos[f] + 1 : 0;
    fila[f] = r;
    console.log(`[${p.num}/${productos.length}] ${f} | ${r.precio ? 'ok' : 'N/D'} ${r.detalle}`); // repo público: sin precios en el log
  }
  filas.push(fila);
}
await browser.close();
fs.writeFileSync('salida/precios.json', JSON.stringify({ fecha: new Date().toISOString(), filas }, null, 1));

let mal = false;
for (const f of FARMACIAS) {
  const con = filas.filter((x) => x[f].precio).length;
  const fallos = filas.filter((x) => x[f].detalle.startsWith('FALLO')).length;
  console.log(`COBERTURA ${f}: ${con}/${filas.length} con precio, ${fallos} fallos de lectura`);
  if (fallos) mal = true;
}
if (mal) process.exitCode = 1; // que GitHub marque la corrida en rojo y avise
