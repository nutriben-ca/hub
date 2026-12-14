// Configuración compartida de la Cuponera Nutribén
window.CUP = {
  SUPABASE_URL: 'https://lzljnszgqjxxufpkcolv.supabase.co',
  SUPABASE_KEY: 'sb_publishable_U3BePGKe_qc4uBbHuL4_OA_8jbY0iMJ',
  WHATSAPP: '50432448503',
  WHATSAPP_TXT: '+504 3244-8503',
  ERRORES: {
    CELULAR_INVALIDO: 'Revisa el número de celular (8 dígitos).',
    DEMASIADOS_INTENTOS: 'Demasiados intentos. Espera un momento y vuelve a intentarlo.',
    NOMBRE_REQUERIDO: 'Escribe tu nombre.',
    FECHA_BEBE_INVALIDA: 'Revisa la fecha de nacimiento del bebé.',
    CONSENTIMIENTO_REQUERIDO: 'Para registrarte necesitamos tu autorización de uso de datos.',
    YA_REGISTRADA: 'Este celular ya está registrado. Usa "Ya estoy registrada" para entrar.',
    DATOS_NO_COINCIDEN: 'El celular y la fecha de nacimiento no coinciden con un registro.',
    SESION_INVALIDA: 'Tu sesión venció. Vuelve a entrar.',
    CREDENCIALES_INVALIDAS: 'Código de sucursal o PIN incorrecto.',
    FACTURA_REQUERIDA: 'Escribe el número de factura.',
    CODIGO_NO_EXISTE: 'Ese código no existe. Revísalo con la clienta.',
    CUPON_CANJEADO: 'Este cupón ya fue canjeado.',
    CUPON_VENCIDO: 'Este cupón está vencido.',
    CUPON_ANULADO: 'Este cupón fue anulado.',
    CUPON_OTRO_PAIS: 'Este cupón no es válido en este país.',
    CANJE_DUPLICADO: 'Este cupón se acaba de canjear. Espera 2 minutos si es una compra distinta.',
    MEDICO_FUERA_DE_PANEL: 'Ese médico no está en tu panel.',
    TOPE_MENSUAL_VM: 'Llegaste a tu tope mensual de esta plantilla.',
    TOPE_TOTAL_ALCANZADO: 'Esta plantilla ya llegó a su tope total.',
    PLANTILLA_INACTIVA: 'Esa plantilla no está activa.',
    PLANTILLA_VENCIDA: 'Esa plantilla ya venció.',
    YA_TIENE_ESTE_CUPON: 'Esta madre ya tiene este cupón.',
    DATOS_MADRE_REQUERIDOS: 'Es una madre nueva: completa su nombre y la fecha de nacimiento del bebé.',
    CUPO_INVALIDO: 'El cupo debe ser entre 1 y 500.',
    NO_SE_PUEDE_ANULAR: 'Solo se puede anular un cupón sin canjes.',
    NO_AUTORIZADO: 'No tienes permiso para esta acción.',
    PIN_INVALIDO: 'El PIN debe tener de 4 a 8 números.',
    IDENTIDAD_REQUERIDA: 'Este cupón pide el número de identidad de la madre o tutor.',
    IDENTIDAD_INVALIDA: 'Revisa el número de identidad (13 dígitos; DUI de 9).',
    IDENTIDAD_YA_USADA: 'Esa identidad ya está ligada a otra cuenta del club. No apliques el beneficio.',
    IDENTIDAD_NO_COINCIDE: 'La identidad no coincide con la registrada para esta clienta. No apliques el beneficio.',
    SIN_CONSENTIMIENTO_CONTACTO: 'Para agendar necesitamos tu autorización para que la enfermera te contacte. Escríbenos por WhatsApp para activarla.',
    YA_TIENE_CITA: 'Ya tienes una llamada agendada. Cancélala si quieres elegir otro horario.',
    HORARIO_NO_DISPONIBLE: 'Ese horario ya no está disponible. Elige otro.',
    CITA_NO_ENCONTRADA: 'No encontramos esa cita o ya no se puede cancelar.',
    SIN_PERMISO: 'No tienes permiso para esta acción.',
    MADRE_NO_ENCONTRADA: 'No se encontró a la madre o no autorizó el contacto.',
    DATOS_INVALIDOS: 'Revisa los datos: hay un valor inválido.',
    FALTA_APROBACION: 'Para publicar un recurso debes escribir quién lo aprobó (p. ej. la Dra. Tonantzin).',
    RECURSO_NO_ENCONTRADO: 'No se encontró el recurso.',
    FOTO_TOKEN_INVALIDO: 'El permiso para subir la foto venció. Intenta canjear de nuevo.',
    FOTO_NO_SUBIDA: 'La foto no llegó a subirse. Conserva la copia física de la factura.'
  },
  MOTIVOS: { colico: 'Cólico', estrenimiento: 'Estreñimiento', lactancia: 'Lactancia', alimentacion: 'Alimentación / ablactación', sueno: 'Sueño', otro: 'Otro tema' },
  CATEGORIAS: { colico: 'Cólicos', estrenimiento: 'Estreñimiento', lactancia: 'Lactancia', alimentacion: 'Alimentación y ablactación', sueno: 'Sueño', cuidados: 'Cuidados del bebé', otro: 'Otros temas' },
  // Fecha y hora de una cita, siempre en hora de Honduras / El Salvador (UTC-6)
  fechaCita(d) {
    return d ? new Date(d).toLocaleString('es-HN', { timeZone: 'America/Tegucigalpa', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  },
  diaCita(d) { return new Date(d).toLocaleDateString('es-HN', { timeZone: 'America/Tegucigalpa', weekday: 'long', day: 'numeric', month: 'long' }); },
  horaCita(d) { return new Date(d).toLocaleTimeString('es-HN', { timeZone: 'America/Tegucigalpa', hour: '2-digit', minute: '2-digit' }); },
  claveDia(d) { return new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Tegucigalpa' }); },
  msg(e) {
    const t = (e && (e.message || e.msg || String(e))) || 'Error';
    for (const k in this.ERRORES) if (t.includes(k)) return this.ERRORES[k];
    if (/Failed to fetch|NetworkError/i.test(t)) return 'Sin conexión. Revisa tu internet.';
    return 'Ocurrió un error: ' + t;
  },
  fecha(d) {
    if (!d) return '';
    const x = new Date(String(d).length <= 10 ? d + 'T12:00:00' : d);
    return x.toLocaleDateString('es-HN', { day: '2-digit', month: 'short', year: 'numeric' });
  },
  fechaHora(d) {
    return d ? new Date(d).toLocaleString('es-HN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  },
  esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },
  ls: {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  }
};

// Botón Ver/Ocultar en campos de contraseña
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ver]'); if (!b) return;
  const i = document.getElementById(b.dataset.ver); const ver = i.type === 'password';
  i.type = ver ? 'text' : 'password'; b.textContent = ver ? 'Ocultar' : 'Ver'; b.setAttribute('aria-pressed', ver); i.focus();
});
// Tablas en celular: cada fila se vuelve una tarjeta con la etiqueta de su columna (ver estilos.css,
// table.tcards). Aquí solo se copian los títulos de columna a cada celda; el diseño lo hace el CSS.
(function () {
  const marcar = () => {
    document.querySelectorAll('table').forEach(t => {
      const filas = [...t.rows]; if (!filas.length) return;
      const cab = filas.find(r => r.cells.length && [...r.cells].every(c => c.tagName === 'TH'));
      // Tablas ficha (th + td en cada fila, p. ej. Código / PIN) se quedan como están.
      if (!cab && filas.some(r => [...r.cells].some(c => c.tagName === 'TH'))) return;
      t.classList.add('tcards');
      const tit = cab ? [...cab.cells].map(c => c.textContent.trim()) : [];
      if (cab) {
        cab.classList.add('thead');
        [...cab.cells].forEach(c => { if (c.querySelector('input')) { cab.classList.add('ctl'); c.dataset.label = 'Seleccionar todos'; } });
      }
      filas.forEach(r => {
        if (r === cab) return;
        [...r.cells].forEach((c, i) => {
          const l = c.colSpan > 1 ? '' : (tit[i] || '');
          if (l) { if (c.dataset.label !== l) c.dataset.label = l; } else if (c.dataset.label) delete c.dataset.label;
          c.classList.toggle('vacia', !c.children.length && !c.textContent.trim());
        });
      });
    });
  };
  let pend = false;
  const pedir = () => { if (pend) return; pend = true; requestAnimationFrame(() => { pend = false; marcar(); }); };
  new MutationObserver(pedir).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', pedir);
})();
