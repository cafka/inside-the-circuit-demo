# Generic recovery and regression validation — 29 November 2026

Branch: `integration/functional-delivery-consolidation`. Baseline: `ca208ce`.
Runtime validated: `b80e9c5`; packaging repair: `2efec3c`. All runs below were new operations in isolated disk catalogues, initiated through the browser. Existing user models were not used as generated results.

## Reproduced defects and repairs

| Evidence before repair | Minimal general repair | Commit |
| --- | --- | --- |
| Official documentation led through an introductory page, an external document and a repository; discovery stopped before establishing publisher provenance. Coral job `6d10c38f` produced no model. | Restore document navigation; distinguish navigation from identity proof; retain observed HTTP/HTML/literal JavaScript redirects without executing remote code; inspect linked PDF documents; verify reciprocal publisher relationships. Strict incompatible variant/revision rejection remains. | `5b3ab07` |
| Variant suffixes in CamelCase filenames escaped word-boundary checks. | Recognize filename word boundaries, without product-specific names. | `ebcc1c5` |
| Vector PDF table extraction corrupted decimal dimensions although the original cell text was correct. | Read original cell text inside the vector table's bounds. Preserve provenance and dimensional acceptance rules. | `5b3ab07` |
| Unknown homemade board correctly had no commercial identity, but a descriptive family caused contract rejection. | Permit an evidenced descriptive family while manufacturer, model, revision and catalogue identity remain unknown. | `2264c5e` |
| Storefront heading was “Search”; product title appended a descriptive subtitle. Actual Motor job `a54d07c2` blocked. | Use actual headings/structured product metadata only with matching current product URL and identity. Do not silently discard revision/variant suffixes. | `665222f` |
| Nested gallery images and a dimensional drawing were lost; job `1fca9b40` failed for missing scale. | Extract anchor and image evidence separately, preserve document order and dimensional illustration links. | `0a79da5`, `b80e9c5` |
| Job `57d826b7` used a dimensional drawing as its photographic texture and proposed no components. | Preserve source captions and mark technical illustrations ineligible as photographic texture references. Keep them for dimensional evidence; constrain the response schema accordingly. | `c264474` |
| Photo retry control was covered by the preparation banner; inference progress lacked terminal events. | Remove obsolete bottom offset; pair actual stage start/end events and labels; preserve cancellation and same-job continuity. Correct misleading generic ECAD warning. | `a492966` |
| Deployment archive omitted nested ECAD/physical-recovery modules and the CAD installer. Reproduced by inspecting the generated archive. | Include existing nested runtime modules and installation script. Four required paths were verified after packaging. | `2efec3c` |

Historical comparison included `12fd745`. No new board/domain/coordinate exceptions were added. The existing CAD, ECAD, dimensional registry, header interpretation, collision checks and photo registration remain in use. No geometric threshold was relaxed to raise counts.

## Real browser runs

| Input / route | Final observation | Time | New Cloud calls |
| --- | --- | ---: | ---: |
| Coral Dev Board Micro, name → official STEP + Altium | Automatic model opening; 333 mesh nodes, 229 electrical bindings, 222 cards in 9 educational groups. Most additional cards are shared passive-component lessons, **not 222 independently identified unique parts**. Flash selection and its bilingual card worked. | 196.73 s; model available at 187.9 s | 1 |
| Arduino UNO R3, name → native EAGLE → KiCad | Automatic model opening; 18 original volumetric bodies + 34 flat regions, 52 bindings, 31 cards. Menu selection and bilingual educational content worked. | 788.27 s; model available at 333.15 s | 39 |
| Motor 2040, name → official photographs/documented outline scale | Final job `4fb5e83e` uses the 1024 px front photograph; 2 selectable proposed regions, **0 independently verified electrical identities and 0 documented component volumes**. Menu RP2040 and direct USB-C selection opened their respective cards. | 45.44 s; model available at 44.86 s | 2 |
| Empty table photo | `not_detected`; no component boxes or model opened; retry available. | 4.19 s | 1 |
| Unknown homemade stripboard photo after repair | Unknown model, descriptive family retained; no manufacturer invented, no similar catalogue model opened. | 2.77 s | 1 |

The Motor result is a limited educational reconstruction, not a recovery of the historical curated model's coverage. In the final run, Gemini proposed a reverse photograph and 180° rotation, but independent hole registration measured 1.905 mm against the unchanged 1.5 mm limit. The back remains pending; no unsupported texture was applied. Improving coverage/alignment is still required. Earlier unsuccessful attempts and their results remain preserved in the isolated stores.

Arduino physical recovery added **zero** further bodies: the name-only run had no independently registered component-side photo (`no_validated_photo_for_component_side`). The four-entry external dimensional registry was loaded; the seven historical laboratory bodies are not claimed as newly recovered. The model's 1.6 mm importer thickness is nominal, not an independent measurement. This limitation was not bypassed.

Coral's STEP hash: `0e13437ab0fd3c8d32667c3e9e04d0bf80d3f27a95418148402a198373e05e33`; Altium: `2ec40f4dbd620fb18596ec61fe515523c6fa3b05217e2bcb8912f0d3b9ccfd1b`. Arduino EAGLE: `599de43d9f8a0e1474564f75c732b474fee696529cf7f0cb38ab2511b51261f3`.

## Checks and evidence

- Initial suites: 143/161 Node cases passed, focused baseline 24/29, Python 8/9. Several failures were outdated expectations for already approved contracts; those were corrected explicitly, not counted as new application defects. New focused negative/positive cases reproduced the document/identity/source issues before their repair.
- Final full suites: **204/204 JavaScript and 11/11 Python passed**; build completed. Synthetic cases include a different asymmetric board and rotation, body/installed-height/gap distinctions, regular through-hole connector geometry, duplicate sources, incompatible products/revisions, terminal states, cancellation and late replies.
- Actual browser cancellation: Coral job `7c6ec5c1` cancelled after about 77 s, preserved partial data and did not auto-open or resume. Navigation to/from Library during later processing retained the same job; model opened early while educational processing continued.
- Administrator sign-in was completed by the account holder. The application and backend confirmed authorization. The actual authenticated download produced a **718,232-byte ZIP with 93 entries**, with no ZIP integrity error. No session was simulated or security control bypassed.
- Real protected browser requests succeeded with App Check required. English/Spanish cards and menus, selection, rotation, Library return and photo retry were exercised. A 390 × 844 emulated viewport was inspected; no physical phone or camera test is claimed. No independently verified Nano 4 execution occurred.
- Existing saved catalogue: the original 3,144 manifest entries retained size and modification time. The initial Windows traversal did not enumerate every long path; this is **not** a complete content-hash audit of all files. Additional long-path enumeration and the isolated server configuration are recorded locally. No user model was regenerated, replaced or deleted.
- Automated logs, full source replies, failed attempts and local screenshots remain in the local validation evidence/conversation. Exported metrics contain no credentials, private photos or machine paths: [metrics](evidence/generic-recovery-20261129.json).

## Consumption and remaining boundaries

Across the isolated validation jobs and three local photo calls: **53 Cloud generation calls**. The post-deployment negative photo check added one: **54 total**, zero local generation calls. Stage times and token totals are in the metrics JSON. The existing configuration requested `gemini-3.5-flash-lite`, with `gemini-3.1-pro-preview` fallback; the provider did not report `modelVersion`. These are observed runtime routes, not a claim of hackathon model eligibility or Nano 4 compatibility. No model/quota configuration was changed.

The SDK supplied no monetary price, so costs remain **unavailable**, not zero; settled Google billing was not independently reconciled. No VM or new infrastructure was created. Existing session/workflow limits remained 60/40. The 39-call Arduino run included responses that failed semantic association checks even though the SDK requests completed; completed calls do not imply verified identities.

No new unseen commercial product was added after these bounded tests. Synthetic generality checks do not prove recognition on another physical board. Existing assets were preserved; newly generated assets with unresolved redistribution rights are excluded from public publication.

## Publication and final checks

- Served source: `219f4df2e87f4de99b872cd2c8b93f83ab286af0`. Public code export: `ac0dcc32a9b36ab2a0f241983245f35af51aa22e`, pushed and verified on the existing public branch and public `main`. Private `main` was not modified. The public export compiles and its 26 selected regression cases passed. No private Git history, new catalogue asset, credentials or original photographs were exported.
- Existing Cloud Run service `itc-application`, revision `itc-application-00016-ld4`, serving 100% of traffic. CPU 1 and memory 4 GiB unchanged; bucket, runtime configuration, IAM, quotas and Firebase Hosting rewrite preserved.
- Incremental Cloud Build `58d42caf-47e8-4037-8c60-48dfc3181be6`: **SUCCESS**, digest `sha256:fb55f49eabdbf13d132eb734d1e5e7efc94fa843d66cf7d0f195759fcf8d7cd6`. An earlier queued build was cancelled before execution to correct the Dockerfile path in the upload; it did not deploy.
- [HTTPS application](https://itc-nano-lab-20261121.web.app/) and anonymous public source returned HTTP 200. The downloaded public `app.js` exactly matches the validated compilation, SHA256 `1895b722b4934363367022ffc75173e7ed2c80ebbd2916103170956f55781f2d`.
- Actual public-origin browser check: saved Pi model loaded; USB 3.0 card and outline displayed; associated book opened at its closed cover; returning retained the card. This checks preservation, **not new recognition of 16 components**.
- Actual public-origin empty-table photo: `not_detected`, 4.28 s total, 2.329 s inference, 1 Cloud call, 1,440 tokens, no false component/model. `/api/photo/save` returned 200. A separate POST without App Check returned **401 `app_check_required`**. App Check was not disabled. Photo operation: `f536e4d1-5966-430a-86f6-9fe71ea53f3f`.
- Public browser reports image modality unavailable locally and Nano generation unverified; Cloud configuration is present. Administrative authentication is verified locally, including the ZIP download. The separate public-origin Google sign-in also completed: the application displayed the authorized account and enabled the protected administrative controls. No deletion or regeneration of saved public boards was performed.
- Localhost remains available at [localhost:4189](http://localhost:4189/) using the isolated test catalogue. Restart occurred only after confirming no active job. Reopening the saved Motor result succeeded without a new inference. Original manifest recheck: 3,144 entries, zero changes or missing files, with the traversal limitation stated above.

Publication makes the verified corrections available. It does **not** declare the remaining Motor coverage/reverse alignment, Arduino additional-body recovery, phone camera or Nano 4 checks resolved.

Reproduce the deterministic suites from the repository root:

```text
node --test --test-reporter=tap --test-concurrency=2 tests/*.test.mjs experiments/board-library/tests/*.test.mjs experiments/board-library/name-onboarding-test.mjs experiments/board-library/photo-onboarding-test.mjs experiments/board-library/selection-whole-policy-test.mjs
python -m unittest discover -s experiments/board-library/tests -p test_*.py -v
node experiments/board-library/build.mjs
```

Python tests require the existing PDF/CAD preparation dependencies (`PYTHONPATH` pointed to the already installed local environment). Actual browser runs require configured Firebase/App Check and explicit Cloud consent; they are not part of the deterministic test command.
