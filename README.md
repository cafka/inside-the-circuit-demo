# Inside the Circuit

**Discover. Understand. Experiment.**

[Live application](https://itc-nano-lab-20261121.web.app/) · [Español](README.es.md) · [Technical architecture](docs/ARCHITECTURE.md) · [Installation](docs/INSTALLATION.md)

Built for **Google #BuildHybridAI 2026**.

Inside the Circuit turns an electronic circuit board into an interactive learning experience. Students and electronics enthusiasts can identify a board, explore its components in 3D, understand what they do, and experiment with interactive electronic circuits.

It combines hybrid AI, custom visual and geometric algorithms, official manufacturer documentation and interactive 3D books. Unlike a conventional 3D viewer, it builds an educational representation from the technical resources available for each board.

## 1. Explore the application

- **Discover:** take a photo, upload an image or enter a board's name.
- **Understand:** rotate and zoom the 3D model, select components and read bilingual educational cards.
- **Experiment:** open the interactive library and learn through illustrated lessons and circuit simulations. The library can also be used independently of board recognition.

Saved boards can be reopened without generating them again. New boards are processed automatically when sufficient sources are available; the application reports incomplete or uncertain results rather than treating them as verified.

<p align="center">
  <img src="docs/readme-assets/pi5-explorer.jpg" width="46%" alt="Raspberry Pi 5 interactive component explorer">
  <img src="docs/readme-assets/coral-explorer.jpg" width="46%" alt="Google Coral Dev Board Micro interactive explorer">
</p>

*Development screenshots of the Raspberry Pi 5 and Coral explorers.*

## 2. System architecture

```mermaid
flowchart TD
  A["Web / mobile browser<br/>Camera · upload · board name"] --> B{"Input type"}
  B -->|Image| C["Hybrid AI router<br/>Firebase AI Logic + App Check"]
  C --> D["Gemini Nano<br/>On device if supported"]
  C --> E["Gemini Cloud<br/>Authorized fallback"]
  D --> F["Validate board identity"]
  E --> F
  B -->|Name| F
  F --> G{"Saved board?"}
  G -->|Yes| K["Persistent catalog<br/>GLB · JSON · evidence"]
  G -->|No| H["Node.js backend<br/>Discover official resources"]
  H --> I{"Usable CAD?"}
  I -->|Yes| J["CAD / ECAD conversion<br/>Registration and enrichment"]
  I -->|No| L["Image + documentation<br/>Gemini + Python geometry"]
  J --> M["Custom matching, validation<br/>and educational enrichment"]
  L --> M
  M --> K
  K --> N["Three.js interactive explorer<br/>Component cards and highlights"]
  A --> O["Interactive 3D book library"]
  N -->|Compatible book| O
```

The browser handles capture, AI routing and interactive rendering. The Node.js backend coordinates discovery, preparation jobs and catalog persistence. Python and JavaScript perform geometry conversion, image rectification, scaling, matching and validation. Firebase Hosting provides HTTPS access to the Cloud Run application; persistent storage retains catalog records and model assets.

### Hybrid AI: local first, cloud when needed

For visual identification, the application checks whether compatible on-device multimodal Gemini Nano is available. If local inference is unavailable or cannot complete, authorized Gemini Cloud inference is the fallback. Name-based discovery does not require initial visual inference. Gemini also helps interpret photographs, documentation and educational evidence.

Firebase AI Logic and App Check protect the AI integration. Deterministic validation separates model proposals from accepted identities and technical evidence.

## 3. Automatic board preparation

The application discovers official mechanical designs, electrical designs, photographs, schematics and datasheets. It chooses a representation according to the evidence:

| Available resources | Processing route |
| --- | --- |
| Official CAD | Convert STEP to GLB, register ECAD/MCAD, associate components and enrich materials, pads and silkscreen. |
| No usable CAD, supported dimensions | Reconstruct scaled geometry and extrude volumes where dimensional evidence permits. |
| No usable CAD or verified heights | Generate textured, selectable regions; keep unsupported heights explicitly unknown or illustrative. |

Custom algorithms handle geometric matching, coordinate transforms, component association and uncertainty. When educational coverage is insufficient, adaptive enrichment seeks additional evidence and generates component or shared component-family explanations. The output is an educational model, not manufacturing-ready CAD.

## 4. Interactive learning

The Three.js explorer supports rotation, highlighting and selection without forcing a camera change. English/Spanish cards connect physical components to their functions and sources. Interactive 3D books complement the explorer with simulations of electronic circuits. Compatible boards can open an associated book; the published Pi book flow and return navigation have been verified.

[Explore the independent book library](https://cafka.github.io/interactive-electronics-books/)

## 5. Demonstrated results

| Board | What it demonstrates |
| --- | --- |
| Raspberry Pi 5 | Official CAD-based model, component exploration and associated interactive book. |
| Google Coral Dev Board Micro | Automatic STEP/Altium discovery and enrichment: 229 electrical bindings; shared educational groups extend card coverage. |
| Arduino Nano ESP32 | Official STEP and electrical-design-derived surface detail. |
| Arduino UNO R3 | Native EAGLE/KiCad route: 18 volumetric bodies, 34 flat regions and 52 bindings in a validated development run. |
| Pimoroni Motor 2040 | No-CAD reconstruction from photographs and documented scale; a recent fresh run produced two proposed selectable regions. |

The latest [validation report (29–30 November)](docs/GENERIC_RECOVERY_REGRESSION_20261129.md) records **204 JavaScript and 11 Python tests passing**, real Cloud requests, an HTTPS deployment, component selection, book navigation and correct rejection of an empty-table photo. These are documented results, not tests performed by this README update.

**Current boundaries:** Cloud inference is verified; successful Nano 4 execution and physical-phone camera validation remain unverified in the published report. No-CAD coverage and physical component heights remain evidence-dependent. The public repository excludes model assets whose redistribution rights have not been established.

## 6. Technology stack and quick start

JavaScript (ES modules), HTML/CSS, Node.js, Python, Three.js/WebGL, Firebase AI Logic, Gemini Nano and Cloud, Firebase App Check, Firebase Hosting, Google Cloud Run, OpenCV, NumPy, Pillow, Sharp, Open CASCADE (OCCT), STEP/glTF/GLB, esbuild and Playwright.

With Node.js 24.12+ and a modern WebGL browser:

```sh
git clone https://github.com/cafka/inside-the-circuit-demo.git
cd inside-the-circuit-demo
npm ci
npm run build
npm run library:sync
npm run catalog:restore -- --bundled
npm start
```

Open http://127.0.0.1:4188/. The bundled restore includes Pi and Coral; new model preparation requires the Python toolchain and configured services. See [installation and Firebase setup](docs/INSTALLATION.md).

## Documentation and license

[Technical architecture](docs/ARCHITECTURE.md) · [Latest validation](docs/GENERIC_RECOVERY_REGRESSION_20261129.md) · [Historical v4 report](docs/PUBLICATION_V4.md) · [Previous detailed README](https://github.com/cafka/inside-the-circuit-demo/blob/742c5ec73bf87ea3a3a1a0ee46a35b20b394b9c0/README.md)

Project code: [MIT](LICENSE). Third-party models, images, libraries and documents retain their own licenses. See [release security and licenses](docs/RELEASE_SECURITY_LICENSES.md).
