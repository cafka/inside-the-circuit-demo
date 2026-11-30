# Inside the Circuit — Technical architecture

[README](../README.md) · [Español](../README.es.md) · [Live application](https://itc-nano-lab-20261121.web.app/)

Architecture summary for the public release, based on code export `ac0dcc32a9b36ab2a0f241983245f35af51aa22e` and the [29–30 November validation report](GENERIC_RECOVERY_REGRESSION_20261129.md). This describes the deployed design and its documented verification; it does not claim fresh testing.

## 1. Deployment and responsibility boundaries

```mermaid
flowchart TB
  subgraph Client["Web / mobile browser"]
    UI["HTML / CSS / JavaScript<br/>Capture · catalog · navigation"]
    AI["Firebase AI Logic<br/>Hybrid inference router"]
    Viewer["Three.js / WebGL<br/>Explorer · educational cards"]
    Books["Independent book engine<br/>Pinned library"]
    UI --> AI
    UI --> Viewer
    UI --> Books
    Viewer -->|Compatible board| Books
  end
  Nano["Compatible Gemini Nano<br/>On-device"]
  Gemini["Gemini Cloud<br/>Authorized requests"]
  AI -->|Local when available| Nano
  AI -->|App Check + consent| Gemini
  subgraph Cloud["Google Cloud"]
    Hosting["Firebase Hosting<br/>HTTPS"]
    Backend["Cloud Run · Node.js<br/>HTTP API and job orchestration"]
    Geo["Python / JS processing<br/>CAD · ECAD · images · validation"]
    Store["Persistent catalog storage<br/>GLB · JSON · evidence"]
    Hosting --> Backend
    Backend --> Geo
    Backend <--> Store
  end
  UI <--> Hosting
  Backend <-. "Evidence work via browser" .-> AI
  Backend --> Sources["Official manufacturer resources"]
  Geo --> Store
  Store -. "Model / cards via API" .-> Viewer
```

The report documents Firebase Hosting, an existing Cloud Run service and a persistent bucket; the server coordinates processing, while AI Logic inference is routed in the browser. Local inference occurs on a compatible client, not on the Cloud Run service. Protected requests require App Check. Administrative sign-in and authorized controls were verified; missing App Check was rejected.

## 2. Identification and catalog lifecycle

- **Photo/camera:** preserve capture evidence; inspect on-device image capability; prefer configured, compatible Nano. With authorization, Cloud is the fallback if local processing is unavailable or fails. Validate structured scene/identity observations. An empty scene, unknown homemade board or unresolved identity must not silently become a known commercial model.
- **Name:** normalize and resolve a product identity from the catalog and official sources. An initial visual inference is unnecessary.
- **Catalog:** reuse a compatible saved board where appropriate; prepare new or explicitly regenerated boards through the same processing pipeline. Jobs record progress, cancellation, checkpoints and source provenance. Persisted work allows recovery without indiscriminately repeating inference.
- **Photo localization:** original imagery and board references are separate inputs to visual localization and verification. The historical localization pipeline has fixture restrictions; do not equate design-to-design registration with independent photo accuracy.

## 3. Model preparation and educational enrichment

```mermaid
flowchart TD
  A["Identity + source discovery"] --> B{"Usable design geometry?"}
  B -->|Mechanical CAD| C["OCCT: STEP tessellation to GLB"]
  B -->|Electrical design| D["ECAD readers: Altium, EAGLE / KiCad"]
  B -->|No usable CAD| E["Official photos + technical documents"]
  C --> F["ECAD / MCAD registration and matching"]
  D --> F
  E --> G["Gemini observations + validation"]
  G --> H["Rectification, scale, masks, triangulation"]
  H --> I{"Supported component height?"}
  I -->|Yes| J["Evidence-backed volume / envelope"]
  I -->|No| K["Selectable surface / illustrative relief"]
  F --> L["Materials, pads, silkscreen, associations"]
  J --> M["Educational enrichment"]
  K --> M
  L --> M
  M --> N["Bilingual cards + source references"]
  N --> O["Catalog: model, evidence, uncertainty"]
```

**CAD and ECAD.** Source discovery follows documented publisher relationships, variant/revision constraints and linked technical resources. STEP tessellation uses OCCT; ECAD readers extract bodies, layers, dimensions and placement. Rigid registration and matching test position, size, board side, uniqueness and competing candidates. Electrical-design-only inputs can produce a mixture of supported bodies and flat regions. The 29 November Coral trial recorded 333 meshes and 229 electrical bindings; the UNO R3 EAGLE/KiCad trial recorded 52 bindings. These numbers are not physical measurement accuracy.

**No CAD.** Multimodal proposals supply candidate regions and descriptions. Deterministic geometry uses OpenCV, NumPy and Pillow for perspective correction, scale, meshes and textures. Volumes require supported dimensions; unknown height is not a physical measurement. The recent Motor trial produced two proposed regions, with no independently verified electrical identities or documented component volumes; reverse alignment was not accepted.

**Educational enrichment.** The system preserves source URLs, hashes, proposed identities and uncertainty. Adaptive enrichment improves sparse educational coverage using evidence and component-family explanations. Shared lessons do not imply unique verified electrical identities. Models, associations and cards can become available progressively. The viewer uses Three.js raycasting, highlights and nearby selection alternatives without automatically moving the camera.

## 4. Implementation map

| Responsibility | Implementation |
| --- | --- |
| Browser UI | `experiments/board-library/app.mjs`, HTML and CSS |
| Hybrid photo routing | `experiments/board-library/photo-onboarding.mjs`, `photo-hybrid.mjs`, `src/identity/` |
| Source discovery | `experiments/board-library/discovery.mjs`, `onboard-name.mjs` |
| CAD/ECAD registration | Board-library `ecad-geometry.py`, `register-ecad.py`, `physical-binding.mjs`, `prepare-board-surfaces.py`; [ECAD integration](ECAD_READERS_INTEGRATION.md) |
| Photo reconstruction | Board-library `reconstruct-photo.mjs`, `reconstruction-gemini.mjs`, `generate-photo-model.py` |
| Job coordination and evidence | Board-library `server.mjs`, `evidence-queue.mjs`, `inference-cache.mjs`, `educational-evidence-adapter.mjs` |
| Catalog and persistence | Board-library `catalog.mjs`, `catalog-persistence.mjs` |
| 3D library | Independent [interactive-electronics-books](https://github.com/cafka/interactive-electronics-books) project; [integration details](LIBRARY_INTEGRATION.md) |

The frontend uses esbuild, Three.js 0.187.0 and Firebase SDK 13.4.0. The backend uses Node.js ≥24.12; local model preparation requires the Python packages in `requirements-release.txt`. See [installation](INSTALLATION.md) for the exact setup. No credentials are required to inspect the source or restore bundled models.

## 5. Verification and current boundaries

The [latest regression report](GENERIC_RECOVERY_REGRESSION_20261129.md) documents 204/204 JavaScript and 11/11 Python tests passing, new browser-driven preparation runs, preserved saved assets, and successful authenticated public deployment checks. The public export passed 26 selected regression cases. A public-origin empty-table photo was rejected without a false model; the saved Pi model, card and associated book flow worked. These results do not establish universal recognition, calibrated component accuracy or a successful Nano 4 run. The report does not verify a physical phone's camera, and reconstruction coverage/geometry depend on available evidence.

The current deployment supersedes the temporary Cloud Shell preview described in the historical [v4 report](PUBLICATION_V4.md). Local restoration of non-bundled assets still has the documented hash/rights constraints; do not bypass them. The independent book publication retains its own compatibility and licensing rules.

## 6. Further evidence

- [Latest generic recovery and regression report](GENERIC_RECOVERY_REGRESSION_20261129.md)
- [ECAD readers and integration](ECAD_READERS_INTEGRATION.md)
- [Runtime and authentication repairs](ECAD_RUNTIME_AUTH_REPAIR.md)
- [Historical architecture, including original diagrams and measurements](https://github.com/cafka/inside-the-circuit-demo/blob/742c5ec73bf87ea3a3a1a0ee46a35b20b394b9c0/docs/ARCHITECTURE.md)
- [Previous detailed README and Coral enrichment table](https://github.com/cafka/inside-the-circuit-demo/blob/742c5ec73bf87ea3a3a1a0ee46a35b20b394b9c0/README.md)
- [Release licensing and security](RELEASE_SECURITY_LICENSES.md)
