# Robots de inventario Honduras (Ahorro / Kielsa) — cuponera

Alimentan `cup_inventario` (misma tabla que usa la pestaña "Inventario y desabasto" de la
cuponera) con el inventario de Nutribén en Farmacias del Ahorro y en Kielsa, en vez de depender
de una carga manual de CSV. Usan el mismo RPC que la carga manual (`cup_cargar_inventario`), así
que una corrida de robot y una carga manual son indistinguibles para la consola salvo por la
`fuente` ("Robot Ahorro" / "Robot Kielsa").

**Escritos a partir de capturas de pantalla del 10-dic-2026, no de una corrida real contra los
portales.** Antes de programarlos, correr cada uno manualmente con `DRY_RUN=1` (workflow_dispatch)
y revisar el artefacto `capturas` del run: si `ahorro-filas.json` / `kielsa-filas.json` traen pocas
filas o las capturas muestran algo distinto a lo esperado (login fallido, selector que no encontró
nada), hay que ajustar el script antes de poner `DRY_RUN=0`.

## Qué hace cada uno

- **ahorro.mjs**: entra a `reportes.fahorro.biz/hn`, pide el reporte de Inventario filtrado a
  Leches Nutriben (todas las sucursales activas, existencia mínima 0) y lee la tabla que carga en
  pantalla (columnas Codigo / Nombre / Codigo de Barra / Sucursal / Existencia / Precio / Impuesto
  / PrecioMaximo). Excluye el centro de distribución (FA00) y las sucursales administrativas
  (FA99, FA992-997).
- **kielsa.mjs**: entra a `proveedoreshn.kielsa.com:8055` (visor SSRS "Reporte de Saldos
  Detallado"), filtra Laboratorio=NUTRIBEN con Zona e Item en "Select All", exporta el reporte a
  CSV y lo parsea (columnas Zona / Sucursal / Laboratorio / Codigo / Descripción / Existencia).
  El visor SSRS tiene ids de control largos y variables entre instalaciones; el script ubica los
  controles por el texto visible (Laboratorio/Zona/Item/View Report/exportar), no por id, pero eso
  es justamente lo que una corrida real con capturas tiene que confirmar.

Ambos reconocen el producto por nombre con el mismo catálogo que usa el robot de Farma Value
(`cup_productos`); Kielsa nombra "Pro-Ox" donde el catálogo interno dice "Pro-Alfa", así que su
regex acepta ambas formas.

## Secretos del repositorio (Settings → Secrets and variables → Actions)

`AHORRO_USUARIO`, `AHORRO_PASSWORD`, `KIELSA_USUARIO`, `KIELSA_PASSWORD`, más los ya existentes
`INVSV_SUPABASE_URL` / `INVSV_SUPABASE_SERVICE_KEY` (se reutilizan — mismo proyecto Supabase que
`cup_inventario`).

## Botón "Actualizar ahora" en la consola

La pestaña "Inventario y desabasto" de la cuponera (solo admins) tiene un botón que pide una
corrida a demanda de los dos robots, con freno de 1 hora entre actualizaciones (y bloqueo de 40
min mientras una corrida está en curso). Funciona igual que el botón de "Dónde hay Nutribén":

- Tabla `cup_corridas` (misma base que `cup_inventario`): una fila por corrida, con `cadena`
  (`ahorro`/`kielsa`), `estado` (`pendiente`/`corriendo`/`ok`/`error`), tiempos y `detalle`.
  Lectura permitida a `authenticated` vía `cup_es_equipo()` (mismo esquema que `cup_inventario`).
- Función Edge `cup-corrida` (Supabase, proyecto `lzljnszgqjxxufpkcolv`): valida el freno, inserta
  una fila `pendiente` por cadena y dispara `inventario-hn-ahorro.yml` / `inventario-hn-kielsa.yml`
  vía la API de GitHub (reutiliza el secreto `INVSV_GH_TOKEN` que ya existe para `inventario-sv`).
  Pasa `corrida_id` a cada workflow para que el robot reporte su propio avance.
- `ahorro.mjs` y `kielsa.mjs` actualizan su fila en `cup_corridas` al empezar, al terminar bien
  (con cuántas filas cargó) y si fallan (con el mensaje de error) — así el botón sabe cuándo
  volver a habilitarse y qué mostrar.

**Modo de escritura del botón**: mientras no se valide lo de arriba (DRY_RUN manual + sucursales
dadas de alta), `cup-corrida` dispara los workflows en modo prueba (no escribe inventario) —
controlado por el secreto de función `CUP_INV_DRY_RUN` (ausente = `"1"`, modo prueba). Para pasar
a real, cambiar ese secreto a `"0"` en el proyecto Supabase (no hace falta volver a desplegar la
función ni tocar los workflows).

## Pendiente de confirmar con Fernando antes de ir a producción

- Que las sucursales de Ahorro (`FA00`…) y de Kielsa (`K0xx`…) ya existan en `cup_sucursales` con
  esos códigos — si no, `cup_cargar_inventario` las va a rechazar y hay que darlas de alta primero.
- Si hay más sucursales "no reales" (administrativas) que las vistas en las capturas del 10-dic.
- Cuándo cambiar `CUP_INV_DRY_RUN` a `"0"` (y el `default` de `dry_run` de ambos workflows) para
  dejar de estar en modo prueba, tanto para el cron diario como para el botón del hub.
