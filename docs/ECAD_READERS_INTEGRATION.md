# Integración de lectores ECAD y ensamblaje 3D

Rama de revisión: `integration/ecad-readers-3d`. Base privada conservada: `cd3f0f06e61a653aa6cc45b40577d694e4f38887`. La rama pública contiene el código distribuible y estas métricas, sin el historial privado ni los archivos de diseño usados como entradas. No se modifica `main` ni el despliegue estable.

## Qué quedó conectado

- `inspect-technical.py` reconoce también cabeceras RS-274X y Excellon. `technical-model.mjs` invoca los lectores sobre los recursos ya descargados y sus miembros de archivos comprimidos. Mantiene la prioridad GLB → STEP → otros formatos técnicos; no sustituye una conversión nativa más completa por un lector parcial.
- `ecad-readers/` reutiliza los lectores entregados. `provenance.json` identifica el código original mediante hashes. `common.py` normaliza a mm, contornos, caras, posiciones y geometría gráfica; no contiene perfiles ni coordenadas de placas de prueba.
- `ecad-reader-pipeline.mjs` conserva entradas, geometría, SVG y PNG mediante un recibo con hashes de fuentes y versión del lector. Alcance: artefactos técnicos de la misma operación. No reutiliza identidad, consentimiento ni inferencias de otra incorporación. Las texturas nuevas tienen hasta 2048 píxeles por lado; las superficies del visor conservan la resolución del renderizador existente.
- `enrichment.mjs`, `ecad-geometry.py`, `prepare-board-surfaces.py` y `ecad-surface-artwork.py` añaden cobre de ambas caras al registro CAD existente. Se mantienen sus controles, máscaras de perforaciones, contactos y serigrafía. El cobre se dibuja debajo de la tinta y los contactos, no como miles de sólidos.
- `extract-pcb-presentation.py` admite recortes y ranuras lineales documentados. `assemble-ecad.py` utiliza el compositor entregado y el registro existente; reemplaza solo el sustrato. No reposiciona ni reconstruye componentes.
- `build-ecad-base.py` ofrece un sustrato parcial cuando falla el exportador nativo **y el espesor está documentado**. No inventa volúmenes de componentes. La ruta nativa conserva la búsqueda existente de modelos asociados al ECAD.
- `server.mjs` sirve las dos texturas nuevas con verificación de hash. Cámara, arquitectura híbrida, selección, fichas y biblioteca conservan su código funcional.

## Una ronda técnica consolidada

Se reutilizaron los archivos ya descargados. No se repitieron los 99 Gerber ni los 11 diseños KiCad históricos. Una entrada por formato, el ensamblaje combinado y el enriquecimiento real de la aplicación forman la ronda. Los tiempos son de esta computadora, no de Cloud Run ni de un teléfono.

| Entrada | Datos recuperados | Lector | Lector + PNG/recibo |
|---|---|---:|---:|
| EAGLE XML | 53 entradas de componentes, 319 pads, 2.290 segmentos | 0,217 s | 16,242 s |
| KiCad | 58 posiciones, 846 primitivas gráficas, espesor nativo 1,6 mm | 0,372 s | 4,149 s |
| Gerber/Excellon | 18.302 primitivas; tras corrección: 95 taladros y 4 ranuras | 1,243 s inicial; 0,941 s corrección | 11,407 s inicial |
| Altium | 70 componentes, 305 pads, 2.313 pistas y 150 arcos | 0,955 s | 4,476 s |

Defecto focal observado: el metadato `FileFunction` de Excellon se confundía con Gerber. Se corrigió la prioridad de la cabecera `M48` y se repitió solamente esa lectura. Se conserva el resultado inicial y la corrección en [results.json](evidence/ecad-readers-integration/results.json). Los contadores describen registros del diseño, no detecciones fotográficas ni un recuento de piezas inspeccionadas visualmente.

### Ensamblaje combinado Nano ESP32

- **183 instancias de malla de componentes preservadas**. Buffers, accesores, materiales y transformaciones originales comprobados por el compositor. Ningún componente movido o escalado.
- Registro: **26 correspondencias de ajuste + 26 reservadas**; error máximo reservado **0,000124 mm**. Cobertura en los dos ejes: 60,1 % y 65,7 %. Son comprobaciones CAD–ECAD; no miden precisión de reconocimiento de una fotografía.
- Espesor 1,6060 mm obtenido del CAD registrado. Sustrato con 70 perforaciones y 34 terminales documentados. No se usó el perfil histórico con designadores de headers.
- Ensamblaje: **10,815 s**. Enriquecimiento mediante `enrichCAD`: **24,267 s**, 6 capas (dos de tinta, dos de contactos y dos de cobre), 52 vínculos a nodos existentes y 50 fichas producidas por las reglas documentales bilingües existentes; 2 referencias quedan pendientes. No se incorporaron nuevas identidades mediante Gemini.
- SHA del CAD original conservado: `a84a5e573e0668d5cdfd9d0617ea395486b6d407f046ca32a7a9853a8080ffb9`. El GLB combinado se guarda localmente con SHA `6b514525fe59e78836a00c11b4978b97cc8e86685cb20163d12c2e34645d737a`.
- El contrato de preservación existente pasó: no ocultar el CAD hasta cargar el suplemento, respetar revisión de materiales, rechazar hash/objetivo incompatibles. No se ejecutó una batería funcional del navegador.

## Límites explícitos

- **EAGLE:** diámetros automáticos sujetos a reglas de diseño y rellenos sin resolver se registran como pendientes; no se inventan anillos ni pours.
- **KiCad entregado:** subconjunto de contornos/gráficos y posiciones; no incorpora todos los pads, textos y detalles de footprints. Se conserva el normalizador/exportador nativo existente para esos datos. No se ensayó otra instalación de KiCad en esta ronda.
- **Gerber:** exige roles X2 inequívocos y un perfil cerrado; RS-274X/macros limitados. Operaciones no soportadas se reportan. Excellon: coordenadas absolutas decimales, unidades mm/pulgadas, taladros y ranuras lineales. No aporta por sí mismo identidad de componentes ni espesor.
- **Altium:** faltan rellenos, vías, ranuras, pad stacks completos y algunas aperturas de máscara. Los contornos curvos incompatibles con el constructor se rechazan. Las fuentes tipográficas originales se conservan cuando el lector existente las recupera; las sustituciones quedan declaradas.
- El fallback de sustrato no equivale a un ensamblaje completo. Sin espesor documentado o registro independiente suficiente, no se fabrica geometría ni se aplica una textura al CAD arbitrariamente.
- La paleta turquesa del compositor es ilustrativa cuando no hay evidencia de color. El enriquecimiento conserva el color CAD disponible; no determina composición química. No se retocaron materiales ni se hicieron iteraciones estéticas.
- No se ejecutó el alta completa por nombre/foto, ni Gemini, ni pruebas físicas en móvil. No se afirma que las 50 fichas hayan sido seleccionadas o revisadas individualmente en el visor. La validación visual de legibilidad, caras y selección queda a cargo de la usuaria.

## Reproducir y abrir la revisión

Las entradas privadas no se incluyen. `ecad-integration-check.mjs` recibe un JSON local con `output`, `cases: [{source, format}]` y `assembly: {model, sourceURL}`. Formatos del ensayo: `eagle_xml`, `kicad_pcb`, `gerber_excellon`, `altium_pcbdoc`. El campo `source` de Gerber señala el perfil; las capas y taladros deben estar a su lado. Python y dependencias CAD son las ya declaradas en `requirements-release.txt`.

```sh
npm ci
npm run build
node experiments/board-library/ecad-integration-check.mjs /ruta/privada/inputs.json
node scripts/prepare-ecad-review.mjs /ruta/resultados /ruta/record-fuente.json /ruta/catalogo-revision
# ITC_BOARD_STORE=/ruta/catalogo-revision PORT=4189
node experiments/board-library/server.mjs
```

El empaquetador lee del registro fuente únicamente identidad y procedencia; usa las asociaciones recién calculadas, no la tabla histórica. Se niega a sobrescribir una revisión existente. La aplicación de revisión local se abre en `http://localhost:4189/`; en el catálogo, elegir Nano ESP32 de esta instancia aislada. No confundirla con el catálogo guardado habitual.

Para revisión desde la misma red local se incluye `scripts/serve-lan-review.mjs`: proxy HTTPS con certificado local y host exacto. El certificado y su clave permanecen fuera de Git. El teléfono debe aceptar/confiar en ese certificado; la computadora y ambos procesos deben seguir encendidos. Esto no constituye un despliegue público permanente. Las rutas de inferencia mantienen sus requisitos originales de configuración, consentimiento y App Check.

## Publicación y derechos

Se publica el código autorizado, hashes, métricas y recetas. No se publica ningún ZIP, STEP, GLB ni fotografía entregados. El archivo eléctrico Nano contiene licencia de hardware CC BY-SA 4.0; el ZIP STEP no declara una licencia que autorice su redistribución. No se transfiere automáticamente una licencia de un recurso al otro. Los recursos originales se conservan localmente.

La rama pública sincroniza las dependencias de ejecución necesarias de la versión consolidada para que estos lectores puedan importarse; no incorpora su historial privado. Los commits y la URL local activa se informan al entregar. Los resultados detallados están en `docs/evidence/ecad-readers-integration/`.
