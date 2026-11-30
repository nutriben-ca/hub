// Robot de disponibilidad Nutribén en Farmacias San Nicolás (El Salvador).
// Recorre el paso "Retiro en sala" de la web con todo el portafolio en la carretilla y
// anota, sucursal por sucursal, qué productos marca la web como no disponibles.
// Nunca pasa del aviso de disponibilidad: no elige forma de pago ni confirma compras.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'https://www.farmaciasannicolas.com';
const P_ENTREGA = '/datos-entrega-nl';
const env = (k, req = true) => {
  const v = (process.env[k] || '').trim();
  if (!v && req) throw new Error(`Falta el secreto ${k}`);
  return v;
};
const SB_URL = env('SUPABASE_URL').replace(/\/$/, '');
const SB_KEY = env('SUPABASE_SERVICE_KEY');
const FORM = {
  nombre: env('FSN_NOMBRE'), apellido: env('FSN_APELLIDO'), docTipo: env('FSN_DOC_TIPO'),
  docNum: env('FSN_DOC_NUM'), email: env('FSN_EMAIL'), tel: env('FSN_TEL'),
};
const DEP = (process.env.DEPARTAMENTO || '').trim().toUpperCase();
let corridaId = (process.env.CORRIDA_ID || '').trim();

// Nombre en la web de San Nicolás -> id en cup_productos
const PRODUCTOS = [
  [/arroz hidrolizado/i, 12], [/bajo peso/i, 11], [/confort/i, 6], [/crecimiento/i, 10],
  [/natal pro-a # ?1 .*400/i, 3], [/natal pro-a # ?1 .*800/i, 4],
  [/natal pro-a # ?2 .*400/i, 9], [/natal pro-a # ?2 .*800/i, 8],
  [/sin lactosa/i, 5], [/soja/i, 7],
];
const idDe = (nombre) => (PRODUCTOS.find(([re]) => re.test(nombre)) || [])[1];
const sinAcento = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

async function sb(path, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`Supabase ${method} ${path}: ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function corrida(patch) {
  if (!corridaId) {
    const [row] = await sb('invsv_corridas', {
      method: 'POST', prefer: 'return=representation',
      body: { cadena: 'fsn', origen: 'programada', departamento: DEP || null, ...patch },
    });
    corridaId = String(row.id);
  } else {
    await sb(`invsv_corridas?id=eq.${corridaId}`, { method: 'PATCH', body: patch });
  }
}

fs.mkdirSync('capturas', { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'es-SV', timezoneId: 'America/El_Salvador', viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
const ruta = () => { try { return new URL(page.url()); } catch { return new URL('about:blank'); } };
async function esperarRuta(pred, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (pred(ruta())) return true; await page.waitForTimeout(300); }
  return false;
}
async function diag(etiqueta) {
  const txt = await page.locator('body').innerText().catch(() => '');
  console.log(`[diag ${etiqueta}] ${page.url()} :: ${txt.replace(/\s+/g, ' ').slice(0, 400)}`);
}
const foto = (n) => page.screenshot({ path: `capturas/${n}.png` }).catch(() => {});
const items = () => page.locator('.boffice-list-item');
const volver = () => page.locator('a', { hasText: /Volver a sel/i });
const continuar = () => page.locator('a.btn, button.btn').filter({ hasText: /^\s*Continuar\s*$/ }).first();
const dialogo = () => page.locator('.rz-dialog');

async function productosEnCarretilla() {
  const t = await page.locator('main').innerText();
  return [...new Set((t.match(/Nutriben[^\n]+/g) || []).map((s) => s.trim()))];
}
async function cerrarDialogo() {
  if (await dialogo().count()) {
    await page.locator('.rz-dialog-titlebar-close').click().catch(() => {});
    await dialogo().first().waitFor({ state: 'detached', timeout: 6000 }).catch(() => {});
  }
}
async function asegurarLista() {
  if (new URL(page.url()).pathname !== P_ENTREGA) {
    await page.goBack({ waitUntil: 'commit' }).catch(() => {});
    if (!(await esperarRuta((u) => u.pathname === P_ENTREGA, 15000))) {
      await page.goto(`${BASE}${P_ENTREGA}`, { waitUntil: 'domcontentloaded' });
    }
    await page.waitForTimeout(900);
  }
  await cerrarDialogo();
  if (!(await items().count()) && !(await volver().count())) {
    await page.locator('a.delivery-option', { hasText: 'Retiro en sala' }).click();
    await page.waitForTimeout(2500);
  }
  if (!(await items().count()) && (await volver().count())) {
    await volver().first().click();
    await items().first().waitFor({ timeout: 10000 });
  }
  const mas = page.locator('a, button, span').filter({ hasText: /^\s*(expand_more\s*)?Ver más sucursales\s*$/ }).first();
  if ((await items().count()) < 20 && (await mas.count())) {
    await mas.click().catch(() => {});
    await page.waitForTimeout(2500);
  }
}

try {
  await corrida({ estado: 'corriendo', inicio_at: new Date().toISOString() });

  // 1. Portafolio Nutribén a la carretilla
  await page.goto(`${BASE}/productos/keyword/?brandName=NUTRIBEN`, { waitUntil: 'domcontentloaded' });
  await page.locator('button.atc-button').first().waitFor();
  for (let k = 0; k < 15 && (await page.locator('button.atc-button').count()); k++) {
    await page.locator('button.atc-button').first().click();
    await page.waitForTimeout(1800);
  }

  // 2. Carretilla -> comprar sin registrarse -> datos de entrega
  await page.goto(`${BASE}/carretilla`, { waitUntil: 'domcontentloaded' });
  await continuar().waitFor();
  await diag('carretilla');
  await continuar().click();
  await esperarRuta((u) => u.pathname !== '/carretilla', 20000);
  await page.waitForTimeout(3000);
  await diag('tras continuar');
  for (let k = 0; k < 3 && ruta().pathname !== P_ENTREGA; k++) {
    const invitado = page.getByText('Comprar sin registrarme', { exact: true });
    if (await invitado.count()) {
      await invitado.last().click({ timeout: 8000 }).catch((e) => console.log('clic invitado:', String(e).slice(0, 120)));
    } else if (ruta().hostname.startsWith('www.')) {
      await page.goto(`${BASE}${P_ENTREGA}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    await esperarRuta((u) => u.pathname === P_ENTREGA, 15000);
  }
  await diag('entrega');
  if (ruta().pathname !== P_ENTREGA) throw new Error('No se llegó a datos de entrega: ' + page.url().split('?')[0]);
  await page.waitForTimeout(3000);

  // 3. Retiro en sala y lista completa de sucursales
  await asegurarLista();
  await items().first().waitFor();
  let sucursales = await items().evaluateAll((els) => els.map((e) => {
    const t = e.innerText;
    const c = ((t.match(/storefront\s*([^\n]+)/) || [])[1] || '').trim();
    const i = c.lastIndexOf(',');
    return {
      nombre: (e.querySelector('.sli-title')?.innerText || '').trim().replace(/\s+/g, ' '),
      municipio: (i > -1 ? c.slice(0, i) : c).trim(),
      departamento: (i > -1 ? c.slice(i + 1) : '').trim().toUpperCase(),
      direccion: ((t.match(/location_on\s*([^\n]+)/) || [])[1] || '').trim(),
    };
  }));
  sucursales = sucursales.filter((s) => s.nombre);
  if (sucursales.length < 50) throw new Error(`Solo se listaron ${sucursales.length} sucursales`);
  const aRecorrer = DEP ? sucursales.filter((s) => sinAcento(s.departamento) === sinAcento(DEP)) : sucursales;
  if (!aRecorrer.length) throw new Error(`Ninguna sucursal en el departamento ${DEP}`);

  const enCarretilla = await productosEnCarretilla();
  const idsCarretilla = [...new Set(enCarretilla.map(idDe).filter(Boolean))];
  if (idsCarretilla.length < 6) { await foto('carretilla-incompleta'); throw new Error(`Carretilla con ${idsCarretilla.length} productos reconocidos`); }
  console.log(`Sucursales: ${aRecorrer.length} · productos: ${idsCarretilla.length}`);

  // 4. Datos de identificación (una sola vez; la web los conserva entre sucursales)
  const elegir = async (nombre) => {
    await asegurarLista();
    const it = items().filter({ has: page.locator('.sli-title', { hasText: new RegExp(`^\\s*${nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}\\s*$`) }) }).first();
    const cab = it.locator('.sli-header');
    if (!(await cab.isVisible().catch(() => false))) {
      const mas = page.locator('a, button, span').filter({ hasText: /^\s*(expand_more\s*)?Ver más sucursales\s*$/ }).first();
      for (let r = 0; r < 4 && !(await cab.isVisible().catch(() => false)) && (await mas.count()); r++) {
        await mas.click().catch(() => {}); await page.waitForTimeout(1200);
      }
    }
    if (!(await cab.isVisible().catch(() => false))) {
      const buscar = page.locator('input[placeholder*="Buscar" i], .rz-textbox[placeholder*="Buscar" i]').first();
      if (await buscar.count()) { await buscar.fill(nombre); await page.waitForTimeout(1200); }
    }
    if (!(await cab.isVisible().catch(() => false))) {
      const info = await page.evaluate(() => ({
        inputs: [...document.querySelectorAll('input')].map((i) => `${i.className}|${i.placeholder}|${i.type}|${i.offsetParent ? 'v' : 'h'}`),
        botones: [...document.querySelectorAll('a,button')].filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().slice(0, 30)).filter(Boolean).slice(-15),
        visibles: [...document.querySelectorAll('.boffice-list-item')].filter((e) => e.offsetParent).length,
      }));
      console.log('[lista]', JSON.stringify(info).slice(0, 1200));
    }
    await cab.click({ timeout: 8000 });
    await volver().first().waitFor({ timeout: 10000 });
    await continuar().waitFor({ timeout: 10000 });
  };
  await elegir(aRecorrer[0].nombre);
  const cajas = page.locator('main input.rz-textbox');
  if ((await cajas.count()) < 5) { await foto('formulario'); throw new Error('No se encontró el formulario de identificación'); }
  await cajas.nth(0).fill(FORM.nombre);
  await cajas.nth(1).fill(FORM.apellido);
  await page.locator('main .rz-dropdown').first().click();
  await page.locator('.rz-dropdown-item', { hasText: new RegExp(FORM.docTipo, 'i') }).first().click();
  await cajas.nth(2).fill(FORM.docNum);
  await cajas.nth(3).fill(FORM.email);
  await cajas.nth(4).fill(FORM.tel);
  await cajas.nth(4).press('Tab');
  await page.waitForTimeout(800);

  // 5. Recorrido
  const filas = []; const fallas = []; const ahora = () => new Date().toISOString();
  for (const [k, s] of aRecorrer.entries()) {
    try {
      await elegir(s.nombre);
      await page.waitForTimeout(300);
      await continuar().click();
      {
        const t0 = Date.now();
        while (Date.now() - t0 < 25000 && !(await dialogo().count()) && ruta().pathname === P_ENTREGA) await page.waitForTimeout(250);
        if (!(await dialogo().count()) && ruta().pathname === P_ENTREGA) throw new Error('Sin respuesta de disponibilidad');
      }
      let faltan = [];
      const aviso = page.locator('.modal-products-not-available');
      if (await aviso.count()) {
        let prev = -1;
        for (let j = 0; j < 12; j++) {
          await page.waitForTimeout(400);
          const n = await aviso.locator('.producto-item-unavailable').count();
          if (n === prev && n > 0) break;
          prev = n;
        }
        const nombres = await aviso.locator('.producto-item-unavailable').allInnerTexts();
        faltan = nombres.map((t) => idDe((t.match(/Nutriben[^\n]+/) || [''])[0])).filter(Boolean);
        if (!faltan.length) throw new Error('Aviso de disponibilidad sin productos legibles');
      } else if (await dialogo().count()) {
        throw new Error('Diálogo inesperado: ' + (await dialogo().first().innerText()).slice(0, 80));
      }
      const t = ahora();
      for (const id of idsCarretilla) filas.push({ sucursal: s.nombre, producto_id: id, disponible: !faltan.includes(id), actualizado_at: t });
      await cerrarDialogo();
    } catch (e) {
      fallas.push(`${s.nombre}: ${String(e.message || e).slice(0, 90)}`);
      if (fallas.length <= 5) { console.log(`[falla ${k}] ${s.nombre}: ${String(e.message || e).slice(0, 300)}`); await diag(`falla-${k}`).catch(() => {}); }
      if (fallas.length <= 3) await foto(`falla-${k}`);
      await cerrarDialogo().catch(() => {});
    }
    // Si la web vació la carretilla, lo leído después no es confiable: se corta aquí.
    if (k % 15 === 14 && new URL(page.url()).pathname === P_ENTREGA) {
      const n = [...new Set((await productosEnCarretilla()).map(idDe).filter(Boolean))].length;
      if (n < idsCarretilla.length) { fallas.push(`Carretilla cambió a ${n} productos tras ${k + 1} sucursales`); break; }
    }
    if (k === 4 && !filas.length) throw new Error('Las 5 primeras sucursales fallaron: ' + fallas.slice(0, 3).join(' | '));
    if (k % 10 === 9) console.log(`${k + 1}/${aRecorrer.length} · filas ${filas.length} · fallas ${fallas.length}`);
  }

  // 6. Guardar
  const leidas = new Set(filas.map((f) => f.sucursal));
  if (leidas.size < aRecorrer.length * 0.6) throw new Error(`Solo se leyeron ${leidas.size} de ${aRecorrer.length}. ${fallas.slice(0, 3).join(' | ')}`);
  await sb('invsv_fsn_sucursales?on_conflict=nombre', {
    method: 'POST', prefer: 'resolution=merge-duplicates',
    body: sucursales.map((s) => ({ ...s, actualizado_at: ahora() })),
  });
  for (let i = 0; i < filas.length; i += 500) {
    await sb('invsv_fsn_estado?on_conflict=sucursal,producto_id', {
      method: 'POST', prefer: 'resolution=merge-duplicates', body: filas.slice(i, i + 500),
    });
  }
  await corrida({ estado: 'ok', fin_at: ahora(), sucursales: leidas.size, detalle: fallas.length ? fallas.slice(0, 8).join(' | ') : null });
  console.log(`Listo: ${leidas.size} sucursales, ${filas.length} filas, ${fallas.length} fallas`);
} catch (e) {
  await foto('error');
  await diag('error').catch(() => {});
  console.error(e);
  await corrida({ estado: 'error', fin_at: new Date().toISOString(), detalle: String(e.message || e).slice(0, 400) }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
