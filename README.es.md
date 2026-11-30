# Inside the Circuit

**Descubrir. Comprender. Experimentar.**

[Aplicación en línea](https://itc-nano-lab-20261121.web.app/) · [English](README.md) · [Arquitectura técnica](docs/ARCHITECTURE.md) · [Instalación](docs/INSTALLATION.md)

Desarrollado para **Google #BuildHybridAI 2026**.

Inside the Circuit transforma una placa electrónica en una experiencia de aprendizaje interactiva. Estudiantes y aficionados a la electrónica pueden identificar una placa, explorar sus componentes en 3D, comprender su funcionamiento y experimentar con circuitos electrónicos interactivos.

Combina inteligencia artificial híbrida, algoritmos visuales y geométricos propios, documentación oficial de fabricantes y libros interactivos 3D. A diferencia de un visor 3D convencional, construye una representación educativa a partir de los recursos técnicos disponibles para cada placa.

## 1. Explorar la aplicación

- **Descubrir:** tomar una fotografía, cargar una imagen o ingresar el nombre de una placa.
- **Comprender:** rotar y ampliar el modelo 3D, seleccionar componentes y consultar fichas educativas bilingües.
- **Experimentar:** acceder a la biblioteca interactiva y aprender mediante lecciones ilustradas y simulaciones de circuitos. La biblioteca también funciona independientemente del reconocimiento.

Las placas guardadas se pueden volver a abrir sin generarlas nuevamente. Las placas nuevas se procesan automáticamente cuando existen fuentes suficientes; la aplicación informa resultados incompletos o inciertos en lugar de presentarlos como verificados.

<p align="center">
  <img src="docs/readme-assets/pi5-explorer.jpg" width="46%" alt="Explorador interactivo de componentes de Raspberry Pi 5">
  <img src="docs/readme-assets/coral-explorer.jpg" width="46%" alt="Explorador interactivo de Google Coral Dev Board Micro">
</p>

*Capturas de desarrollo de los exploradores Raspberry Pi 5 y Coral.*

## 2. Arquitectura de la aplicación

```mermaid
flowchart TD
  A["Navegador web / móvil<br/>Cámara · imagen · nombre"] --> B{"Tipo de entrada"}
  B -->|Imagen| C["Enrutador de IA híbrida<br/>Firebase AI Logic + App Check"]
  C --> D["Gemini Nano<br/>Local si es compatible"]
  C --> E["Gemini Cloud<br/>Alternativa autorizada"]
  D --> F["Validar identidad de placa"]
  E --> F
  B -->|Nombre| F
  F --> G{"¿Placa guardada?"}
  G -->|Sí| K["Catálogo persistente<br/>GLB · JSON · evidencias"]
  G -->|No| H["Backend Node.js<br/>Descubrir fuentes oficiales"]
  H --> I{"¿CAD utilizable?"}
  I -->|Sí| J["Conversión CAD / ECAD<br/>Registro y enriquecimiento"]
  I -->|No| L["Imagen + documentación<br/>Gemini + geometría Python"]
  J --> M["Algoritmos propios: asociación,<br/>validación y enriquecimiento educativo"]
  L --> M
  M --> K
  K --> N["Explorador Three.js<br/>Fichas y resaltado de componentes"]
  A --> O["Biblioteca de libros 3D"]
  N -->|Libro compatible| O
```

El navegador gestiona la captura, el enrutamiento de IA y la visualización interactiva. El backend Node.js coordina el descubrimiento, los trabajos de preparación y la persistencia. Python y JavaScript realizan la conversión geométrica, rectificación de imágenes, escalado, asociación y validación. Firebase Hosting proporciona acceso HTTPS a la aplicación en Cloud Run; el almacenamiento persistente conserva registros y modelos.

### IA híbrida: prioridad local y nube cuando es necesario

Para la identificación visual, la aplicación comprueba si existe Gemini Nano multimodal compatible en el dispositivo. Si la inferencia local no está disponible o no puede completarse, utiliza Gemini Cloud como alternativa autorizada. El descubrimiento por nombre no requiere una inferencia visual inicial. Gemini también ayuda a interpretar fotografías, documentación y evidencias educativas.

Firebase AI Logic y App Check protegen la integración de IA. La validación determinista separa las propuestas del modelo de las identidades aceptadas y evidencias técnicas.

## 3. Preparación automática de placas

La aplicación descubre diseños mecánicos y eléctricos, fotografías, esquemas y hojas de datos oficiales. Selecciona una representación según las evidencias:

| Recursos disponibles | Procesamiento |
| --- | --- |
| CAD oficial | Convierte STEP a GLB, registra ECAD/MCAD, asocia componentes y enriquece materiales, contactos y serigrafía. |
| Sin CAD utilizable, con dimensiones respaldadas | Reconstruye geometría a escala y extruye volúmenes cuando existe evidencia dimensional. |
| Sin CAD utilizable ni alturas verificadas | Genera regiones texturadas y seleccionables; las alturas sin respaldo quedan explícitamente desconocidas o ilustrativas. |

Los algoritmos propios realizan asociación geométrica, transformación de coordenadas, asociación de componentes y tratamiento de incertidumbre. Si la cobertura educativa es insuficiente, el enriquecimiento adaptativo busca evidencias adicionales y genera explicaciones de componentes o familias compartidas. El resultado es un modelo educativo, no CAD apto para fabricación.

## 4. Aprendizaje interactivo

El explorador Three.js permite rotar, resaltar y seleccionar componentes sin imponer cambios de cámara. Las fichas en español e inglés relacionan los componentes físicos con sus funciones y fuentes. Los libros interactivos 3D complementan el explorador con simulaciones de circuitos. Las placas compatibles pueden abrir un libro asociado; se verificó la apertura del libro Pi publicado y el regreso al explorador.

[Explorar la biblioteca independiente](https://cafka.github.io/interactive-electronics-books/)

## 5. Resultados demostrados

| Placa | Qué demuestra |
| --- | --- |
| Raspberry Pi 5 | Modelo basado en CAD oficial, exploración de componentes y libro interactivo asociado. |
| Google Coral Dev Board Micro | Descubrimiento automático de STEP/Altium y enriquecimiento: 229 asociaciones eléctricas; los grupos educativos compartidos amplían la cobertura. |
| Arduino Nano ESP32 | STEP oficial y detalles de superficie derivados del diseño eléctrico. |
| Arduino UNO R3 | Ruta EAGLE/KiCad nativa: 18 cuerpos volumétricos, 34 regiones planas y 52 asociaciones en una prueba de desarrollo validada. |
| Pimoroni Motor 2040 | Reconstrucción sin CAD a partir de fotografías y escala documentada; una generación reciente produjo dos regiones seleccionables propuestas. |

El último [informe de validación (29–30 de noviembre)](docs/GENERIC_RECOVERY_REGRESSION_20261129.md) registra **204 pruebas JavaScript y 11 Python aprobadas**, llamadas Cloud reales, despliegue HTTPS, selección de componentes, navegación a libros y rechazo correcto de una fotografía de mesa vacía. Son resultados documentados, no pruebas ejecutadas durante esta actualización del README.

**Alcance actual:** la inferencia Cloud está verificada; la ejecución exitosa de Nano 4 y la validación de cámara en un teléfono físico siguen sin verificarse en el informe publicado. La cobertura sin CAD y las alturas físicas dependen de las evidencias. El repositorio público excluye modelos cuyos derechos de redistribución no están establecidos.

## 6. Tecnologías e instalación rápida

JavaScript (ES modules), HTML/CSS, Node.js, Python, Three.js/WebGL, Firebase AI Logic, Gemini Nano y Cloud, Firebase App Check, Firebase Hosting, Google Cloud Run, OpenCV, NumPy, Pillow, Sharp, Open CASCADE (OCCT), STEP/glTF/GLB, esbuild y Playwright.

Con Node.js 24.12+ y un navegador moderno con WebGL:

```sh
git clone https://github.com/cafka/inside-the-circuit-demo.git
cd inside-the-circuit-demo
npm ci
npm run build
npm run library:sync
npm run catalog:restore -- --bundled
npm start
```

Abrir http://127.0.0.1:4188/. La restauración incluida contiene Pi y Coral; preparar modelos nuevos requiere las herramientas Python y servicios configurados. Consultar [instalación y configuración Firebase](docs/INSTALLATION.md).

## Documentación y licencia

[Arquitectura técnica](docs/ARCHITECTURE.md) · [Última validación](docs/GENERIC_RECOVERY_REGRESSION_20261129.md) · [Informe histórico v4](docs/PUBLICATION_V4.md) · [README detallado anterior](https://github.com/cafka/inside-the-circuit-demo/blob/742c5ec73bf87ea3a3a1a0ee46a35b20b394b9c0/README.es.md)

Código del proyecto: [MIT](LICENSE). Los modelos, imágenes, bibliotecas y documentos de terceros conservan sus propias licencias. Ver [seguridad y licencias](docs/RELEASE_SECURITY_LICENSES.md).
