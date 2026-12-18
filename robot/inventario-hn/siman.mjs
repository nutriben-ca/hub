// Robot de inventario Nutribén en Farmacia Simán (Honduras), desde el API público
// webmail.farmaciasiman.com (sin login — a diferencia de Kielsa/Ahorro, Simán no tiene portal de
// proveedores). Llama una vez por SKU (catálogo de 12 productos), agrupa por ciudad/sucursal y
// carga cup_inventario (misma tabla y convención de `fuente` que ahorro.mjs/kielsa.mjs).
//
// IMPORTANTE: escrito a partir del API documentado en el proyecto "Farmacia Siman Inventarios"
// (no de una corrida real contra el API desde este robot) y de los 12 códigos 1801-XXXX leídos el
// 18-dic-2026 en la tienda pública (farmaciasiman.com/buscar?q=nutriben). La primera corrida debe
// ser con DRY_RUN=1 y revisar capturas/filas-siman.json antes de poner DRY_RUN=0.
//
// Gotcha documentado: el API omite en silencio las sucursales en 0 — una ciudad/sucursal que no
// aparece en la respuesta de un SKU significa existencia 0 ahí, no un error. Por eso este robot no
// se limita a cargar lo que devuelve el API: parte de TODAS las sucursales SMN### ya dadas de alta
// en cup_sucursales y les pone 0 salvo que el API reporte stock, para que una sucursal que se queda
// sin producto deje de aparecer con el número viejo.
import fs from 'node:fs';
import { Agent } from 'undici';

const BASE = 'https://webmail.farmaciasiman.com/Farmacia-Ecommerce-General-Api';
// El servidor (IIS viejo, por el nombre del API) rechaza el handshake TLS por defecto de Node
// (ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE en la primera corrida de prueba, 18-dic-2026). Se fuerza
// TLS 1.2 explícito, que es lo que suelen requerir estos servidores.
const TLS_AGENT = new Agent({ connect: { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' } });
const env = (k, req = true) => {
  const v = (process.env[k] || '').trim();
  if (!v && req) throw new Error(`Falta el secreto ${k}`);
  return v;
};
const DRY_RUN = (process.env.DRY_RUN || '1') !== '0';
const SB_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const SB_OK = !!(SB_URL && SB_KEY);
if (!DRY_RUN && !SB_OK) throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_KEY para la carga real');
let corridaId = (process.env.CORRIDA_ID || '').trim();
const CAP = 'capturas';
fs.mkdirSync(CAP, { recursive: true });

// 1801-XXXX (tienda pública) -> id en cup_productos. 1801-0002 (Confort 400G) se excluye: el
// catálogo de la cuponera solo tiene Confort 800G (misma decisión ya tomada con Kielsa).
const PRODUCTOS = [
  ['1801-0009', 1], ['1801-0013', 2], ['1801-0004', 3], ['1801-0005', 4], ['1801-0010', 5],
  ['1801-0003', 6], ['1801-0001', 7], ['1801-0007', 8], ['1801-0006', 9], ['1801-0008', 10],
  ['1801-0012', 11], ['1801-0014', 12],
];

const sinAcento = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const paso = (m) => console.log(`[siman] ${m}`);

async function sb(path, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`Supabase ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function corrida(patch) {
  if (!SB_OK) return;
  try {
    if (!corridaId) {
      const [row] = await sb('cup_corridas', { method: 'POST', prefer: 'return=representation', body: { cadena: 'siman', origen: DRY_RUN ? 'manual prueba' : 'programada', ...patch } });
      corridaId = String(row.id);
    } else {
      await sb(`cup_corridas?id=eq.${corridaId}`, { method: 'PATCH', body: patch });
    }
  } catch (e) { console.error('[siman] no se pudo actualizar cup_corridas:', e.message); }
}

async function leerSku(productoId) {
  const url = `${BASE}//api/Productos/inventario/agrupado-por-ciudad?productoId=${productoId}&ciudadId=001&sucursalId=5`;
  let r;
  try {
    r = await fetch(url, { headers: { Accept: 'application/json' }, dispatcher: TLS_AGENT });
  } catch (e) {
    throw new Error(`API Simán ${productoId}: fetch falló (${e.cause?.code || e.cause?.message || e.message}) contra ${BASE}`);
  }
  if (!r.ok) throw new Error(`API Simán ${productoId}: HTTP ${r.status} — ${(await r.text()).slice(0, 300)}`);
  const data = await r.json();
  const filas = [];
  for (const ciudad of data.inventariosPorCiudad || []) {
    for (const suc of ciudad.inventarios || []) {
      filas.push({ nombre: suc.nombrePublico, cantidad: Number(suc.invActual) || 0 });
    }
  }
  return filas;
}

async function main() {
  await corrida({ estado: 'corriendo', inicio_at: new Date().toISOString() });

  // Todas las sucursales Simán ya dadas de alta en la cuponera (SMN###), para poder poner 0 donde
  // el API no reporta nada (ver gotcha arriba).
  const sucs = SB_OK ? await sb('cup_sucursales?select=id,codigo,nombre&codigo=like.SMN*&limit=2000') : [];
  const porNombre = new Map(sucs.map((s) => [sinAcento(s.nombre), s]));
  paso(`${sucs.length} sucursales SMN### ya dadas de alta en cup_sucursales`);

  // acumulador: sucursal_id -> { producto_id -> cantidad }, arranca en 0 para cada sucursal/producto
  const cantidades = new Map(); // key `${sucursal_id}:${producto_id}` -> cantidad
  for (const s of sucs) for (const [, pid] of PRODUCTOS) cantidades.set(`${s.id}:${pid}`, 0);

  const sinCruce = new Set();
  let totalFilasApi = 0;
  const dump = {};
  for (const [productoId, pid] of PRODUCTOS) {
    paso(`leyendo ${productoId} (producto_id ${pid})`);
    const filas = await leerSku(productoId);
    totalFilasApi += filas.length;
    dump[productoId] = filas;
    for (const f of filas) {
      const suc = porNombre.get(sinAcento(f.nombre));
      if (!suc) { sinCruce.add(f.nombre); continue; }
      cantidades.set(`${suc.id}:${pid}`, f.cantidad);
    }
  }
  fs.writeFileSync(`${CAP}/filas-siman.json`, JSON.stringify(dump, null, 2));
  paso(`${totalFilasApi} filas leídas del API en total (solo sucursales con stock > 0, por el gotcha de arriba)`);
  paso(`nombres del API SIN sucursal en la cuponera (${sinCruce.size}): ${[...sinCruce].join(' | ') || 'ninguno'}`);

  const lote = [...cantidades.entries()].map(([k, cantidad]) => {
    const [sucursal_id, producto_id] = k.split(':').map(Number);
    return { sucursal_id, producto_id, cantidad, fuente: `Simán web · robot · lectura ${new Date().toISOString().slice(0, 10)}`, actualizado_at: new Date().toISOString() };
  });
  paso(`filas a cargar (incluye ceros explícitos): ${lote.length}; unidades: ${lote.reduce((a, r) => a + r.cantidad, 0)}`);

  if (DRY_RUN) { paso('DRY_RUN=1: no se escribió nada en cup_inventario'); await corrida({ estado: 'ok', fin_at: new Date().toISOString(), filas: lote.length, detalle: `dry-run: ${sinCruce.size} sin cruce` }); return; }

  if (sucs.length < 50) throw new Error(`Solo hay ${sucs.length} sucursales SMN### en cup_sucursales. No se escribe nada.`);
  for (let i = 0; i < lote.length; i += 500) {
    await sb('cup_inventario?on_conflict=sucursal_id,producto_id', { method: 'POST', body: lote.slice(i, i + 500), prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  paso('carga a cup_inventario completa');
  await corrida({ estado: 'ok', fin_at: new Date().toISOString(), filas: lote.length, detalle: `${sinCruce.size} sin cruce` });
}

main().catch(async (e) => {
  console.error('[siman] ERROR:', e.message);
  await corrida({ estado: 'error', fin_at: new Date().toISOString(), detalle: e.message });
  process.exit(1);
});
