# Revisión local ECAD: Firebase, acceso administrativo y consentimiento

Rama: `integration/ecad-readers-3d`. Código ejecutado y comprobado en navegador: `af3da9134c2c161799836e0395bc7343b530da1b`. Fecha UTC: 29/11/2026. URL de revisión: http://localhost:4189/.

## Causas comprobadas

1. La instancia aislada se había iniciado directamente con `server.mjs`, sin `ITC_RUNTIME_CONFIG`. El valor por defecto vacío no contenía Firebase ni reCAPTCHA. El diagnóstico anterior informaba `requireAppCheck: false`; al pulsar acceso administrativo se reprodujo `admin_not_configured`, antes de abrir Google.
2. La configuración vigente del despliegue estable sí contenía Firebase, App Check y Cloud. Se recuperó para el proceso local en un archivo ignorado por Git. No se cambiaron modelos, cuotas ni parámetros de inferencia.
3. El backend local tampoco tenía instalada su dependencia Firebase Admin del lockfile existente ni credenciales ADC. Se instaló esa dependencia en su directorio previsto. La revisión local reutiliza de forma explícita la sesión de gcloud del operador, con el proyecto de cuota configurado; no genera claves ni modifica IAM. La cuenta de servicio de producción sigue utilizando ADC.
4. `localhost` no estaba en las listas de Firebase Authentication y reCAPTCHA Enterprise. Con autorización expresa de la usuaria se añadió únicamente ese dominio, conservando todos los anteriores y sin habilitar todos los dominios. No se crearon recursos.
5. El HTML no marcaba Cloud y JavaScript asignaba `checked=false` al inicializar/invalidate y al cargar una fotografía. La acción de autenticación del diálogo tampoco mostraba allí el progreso ni el error del panel administrativo.

## Cambios focalizados

| Archivo | Corrección |
|---|---|
| `scripts/start-configured-review.mjs` | Inicia el servidor existente en el mismo proceso; exige runtime privado, catálogo aislado y administradores configurados; activa verificación local obligatoria de App Check. Falla explícitamente si faltan requisitos. |
| `experiments/board-library/local-operator-credential.mjs` | Opt-in `ITC_LOCAL_GCLOUD_AUTH=1` para usar la sesión existente de gcloud en desarrollo. Se prohíbe en Cloud Run. Tokens solo en memoria; producción conserva ADC. |
| `experiments/board-library/local-app-check.mjs`, `server.mjs` | Verifican realmente los tokens de App Check y la aplicación esperada en POST locales. No basta con declarar `requireAppCheck` en el cliente. |
| `experiments/board-library/admin-auth.mjs` | Mantiene token Firebase revocable, proveedor Google, correo verificado y allowlist. Añade diagnóstico sanitizado de errores de verificación y la credencial local optativa. |
| `experiments/board-library/app.mjs`, `index.html` | Cloud marcado inicialmente si existe configuración válida. Respeta desmarcarlo al cargar otra foto durante esta página. Cada operación vuelve a tener consentimiento sin decidir hasta pulsar Iniciar; no ejecuta inferencia por cargar la imagen. Diagnóstico de presencia de configuración sin publicar sus valores. |
| `experiments/board-library/diagnostics-entry.mjs`, `locales/messages.json` | Progreso, autorización o error de acceso visibles dentro del propio diálogo; botón deshabilitado mientras se autentica. Recomendación y envío de fotografía a Google explicados en ES/EN. |

La autenticación del navegador conserva su aplicación Firebase administrativa independiente. Las inferencias conservan su sesión compartida Firebase/App Check. No se cambiaron algoritmos, lectores ECAD, materiales, geometrías, fichas, biblioteca, persistencia ni límites de consumo.

## Comprobaciones reales

Se utilizó la app local en el navegador de escritorio integrado de Codex. No se simuló una sesión ni se insertaron tokens de administrador en la página.

| Comprobación | Resultado observado |
|---|---|
| Runtime recibido | Firebase y App Check configurados; `cloudEnabled: true`, `requireAppCheck: true`. |
| App Check real | `token_exchange_completed` a las 03:57:58 UTC, sin ejecutar Gemini. |
| Acceder con Google | `google_sign_in_completed` y `administrator_authorization_completed`, `canDelete: true`. POST `/api/admin/session`: HTTP 200. No se eliminó ningún modelo. |
| Descargar diagnóstico ZIP | Pulsado desde el diálogo autenticado: POST `/api/diagnostics/export`, HTTP 200. Archivo descargado de 7.334 bytes, 8 miembros, CRC íntegro. Incluye eventos del navegador, servidor y resumen de la operación; no se inició un job de incorporación. |
| Cloud por defecto | Primera foto cargada: checkbox visible, habilitado y marcado, con texto de divulgación en inglés. |
| Decisión de desmarcar | Desmarcado, regreso al inicio, cambio a español y carga del mismo archivo: checkbox desmarcado. Se pudo volver a marcar sin iniciar reconocimiento. |
| Inferencias | Contador real del navegador: Cloud 0, local 0, total 0. Ningún botón de inicio de reconocimiento pulsado. |
| Preservación | Comparación SHA-256: 57/57 archivos del catálogo original y 11/11 archivos del modelo/texturas/registro Nano de revisión sin cambios. |
| Procesos | Se reemplazó el único servidor de revisión; se conservó el proxy TLS ya existente. No se inició un segundo servidor ni se tocó la demo estable. |

Compilación `npm run build`, sintaxis de módulos modificados y `git diff --check` completadas. No se ejecutaron baterías de pruebas, incorporaciones ni inferencias.

Evidencia sanitizada: [runtime-auth.json](evidence/ecad-readers-integration/runtime-auth.json). El ZIP completo permanece local; no se publica la configuración privada, el correo del administrador, tokens, fotografías ni archivos del fabricante.

## Inicio reproducible

Con las dependencias ya declaradas instaladas (`npm ci` y `npm --prefix deployment/verification ci --omit=dev`), compilar con `npm run build`. Configurar en el entorno del proceso, sin guardarlo en Git:

```text
PORT=4189
ITC_RUNTIME_CONFIG=/ruta/privada/runtime-vigente.json
ITC_BOARD_STORE=/ruta/catalogo-aislado-existente
ITC_CATALOG_ADMIN_EMAILS=<cuenta ya autorizada>
ITC_LOCAL_GCLOUD_AUTH=1
ITC_BUILD_SHA=<commit compilado>
```

Ejecutar `node scripts/start-configured-review.mjs` con la sesión existente de gcloud del operador. No ejecutar simultáneamente otro servidor sobre el mismo puerto. El lanzador deriva el proyecto y App ID del runtime, exige App Check y se niega a usar el bucket o catálogo semilla compartidos. En esta entrega quedó abierto el proceso configurado y el navegador autenticado; recargar la página exige nuevamente acceso administrativo porque su persistencia existente es en memoria.

## Límites y prueba pendiente

- La identificación completa por fotografía y la disponibilidad/inferencia de Nano quedan para la usuaria. Restaurar la configuración no demuestra el resultado de una inferencia.
- La autorización añadida es **solo para `localhost`**. La URL LAN con dirección IP no queda autorizada por ese cambio; no se afirma que autenticación/App Check funcionen desde un teléfono por esa dirección.
- La revisión requiere la computadora encendida y la sesión gcloud del operador vigente. No es un despliegue público nuevo ni un cambio de infraestructura.
- Los límites vigentes se conservaron: 60 llamadas Cloud por sesión y 40 por incorporación. No se consumió ninguna en estas comprobaciones.
- `main`, el despliegue estable y el proyecto de Kiro permanecen intactos. El siguiente ensayo de reconocimiento debe usar esta instancia aislada y solicitarse expresamente; esta comprobación solo valida configuración, acceso, descarga y controles.
