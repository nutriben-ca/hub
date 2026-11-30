# Robot de inventario El Salvador (San Nicolás)

Recorre el paso "Retiro en sala" de farmaciasannicolas.com con el portafolio Nutribén en la
carretilla y guarda, por sucursal, qué productos marca la web como disponibles. No pasa del
aviso de disponibilidad: no elige forma de pago ni confirma compras.

- Corre a diario (5:40 a. m. de El Salvador) y a pedido desde `hub/inventario-sv/`
  (función `invsv-corrida` de Supabase, con freno de 30 minutos).
- Guarda en `invsv_fsn_sucursales`, `invsv_fsn_estado` e `invsv_corridas`.
- La página lee todo con la función pública `invsv_publico()`, que también entrega Farma Value
  desde `cup_inventario` en niveles (hay / últimas unidades / sin producto), sin unidades exactas.

## Secretos del repositorio (Settings → Secrets and variables → Actions)

`INVSV_SUPABASE_URL`, `INVSV_SUPABASE_SERVICE_KEY`, `FSN_NOMBRE`, `FSN_APELLIDO`,
`FSN_DOC_TIPO`, `FSN_DOC_NUM`, `FSN_EMAIL`, `FSN_TEL`.

## Secreto de la función de Supabase

`INVSV_GH_TOKEN`: token de GitHub con permiso "Actions: Read and write" solo sobre este repositorio.

Si una corrida falla, el paso "capturas" del workflow guarda pantallas del punto de falla.
