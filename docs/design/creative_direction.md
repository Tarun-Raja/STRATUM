# STRATUM creative direction

Phase 4.4.1 establishes the “Precision at every layer” identity for the academic virtual metrology project. The public site follows the path from film deposition to research evidence. The engineering workspace uses the same typography and colour system at a more compact density.

The user approved the refined landing page and accepted the creative direction at Phase 4.4.1 closure. Carry forward the semiconductor-inspired material sculpture, carbon black and graphite surfaces, electric lime accents, silicon-white light theme, editorial typography and minimal engineering interface. Continuous GSAP scroll choreography and responsive, reduced-motion alternatives support the public story, which pairs conceptual artwork with genuine scientific evidence. [Acceptance evidence](../testing_report.md#phase-441-user-acceptance)

## Reference review

The five supplied images were available as JPEGs with different filenames from the brief. All five were inspected and remain in the Git-ignored `docs/design/references/` directory.

| Local reference | Study | Principle used |
| --- | --- | --- |
| `inspo1.jpg` | FabMonitor | Graphite surfaces, compact analytical rows and a right-side inspector. |
| `inspo2.jpg` | Edge Silicon | Oversized editorial type, dark material studies and focused lime lighting. |
| `inspo3.jpg` | Parameter Editor | Explicit labels, grouped fields and clear placement of validation feedback. |
| `inspo4.jpg` | Validation Workspace | An editorial image beside structured content, with space for contextual tools. |
| `inspo5.jpg` | ChipSync | A collapsible navigation hierarchy and tables with restrained separators. |

The STRATUM wordmark is a spaced display treatment. The mark traces three stacked material edges. The signature artwork is an original three-part circular sculpture. The offline renderer in `frontend/art/render_material.py` uses an orthographic camera, beveled distance fields, finite studio strip lighting, deterministic brushed grain, die-field etching and selective lime reflections. The dished face, inset ring and graphite carrier render individually against transparency. Three local 1080 × 742 WebP images preserve the authored highlights as the composition turns. GSAP transforms individual HTML image layers inside a fixed-aspect scene. Desktop motion enables compositing hints for this artwork. The illumination on each plate is baked into the image, while the background light field follows scroll progress. The original notched SVG wafer supplies immediate artwork during decoding and on failure. The layer separation is conceptual and carries no dimensional or process-specific engineering meaning. The site uses only STRATUM artwork and interface components.

## System and typography

| Token role | Dark foundation | Light foundation |
| --- | --- | --- |
| Canvas and surfaces | Carbon Black `#0C100E` and Graphite `#171D19` | Silicon White `#F4F5EF` and neutral raised surfaces |
| Text and grid | Silicon White, Muted Steel `#929E95` and accessible related shades | Graphite text and cool neutral separators |
| Interactive accent | Electric Lime `#B9FF66` | Deep Forest `#214B37` |
| Technical semantics | Separate prediction, physical measurement, input warning, error, success and neutral tokens | Equivalent roles adjusted for contrast |

Space Grotesk sets titles and the wordmark. Geist sets body and interface copy. IBM Plex Mono distinguishes identifiers, values and inline technical labels. Vite serves the Fontsource packages locally. The bundled license texts under `frontend/public/licenses/` cover the SIL Open Font License 1.1 packages. SVG artwork lives in `components/brand` and `public/stratum.svg`. Lucide supplies interface icons under its packaged license.

## Choreography

1. **The surface** sets the oversized, two-line headline beside a tightly cropped assembled sculpture. A masked dot field and broad pool of light keep the copy readable.
2. **Beneath the surface** shares the sticky disc. One reversible timeline moves the sculpture across the canvas, rolls it toward a horizontal presentation and separates its three plates as the lighting field and property annotations enter.
3. **The signal** uses one pinned horizontal procession of four steps. A fan of conceptual paths converges into preprocessing and splits into two tree ensembles. Both output lines draw with scroll. Equipment context joins the resistance path. Dashed physical evidence stays separate. Static layouts show the relevant diagram beside each stage.
4. **The intelligence** moves into a flat editorial layout for frozen chronological research results. Landing MAPE values use three decimal places and stay numerically fixed during entry.
5. **Understanding the prediction** shows the model baseline, the signed contribution of T_DEP1_PROCESS, the sum of all remaining contributions, and the fitted prediction. Each selectable target has its own linear scale spanning the cumulative values.
6. **The workspace** flattens a perspective preview into a labelled interface preview with the shell rail and paired measured and fitted values from a documented development observation. Both calls to action share the real authentication destination.

The enhanced scene loads GSAP on demand at viewport sizes of at least 960 × 600 CSS pixels when motion is allowed. Smaller viewports and reduced-motion settings use stacked or tiled content in the same reading order. SVGs need neither WebGL nor video. The pinned track contains only readable content, with no off-screen tab stops. The public routes use native document scrolling. Focus indicators, meaningful status labels, visibly distinct links, native inputs and Radix-managed menus and mobile navigation support keyboard use.

## Research content provenance

`frontend/src/features/landing/research.ts` is deliberately small. A test checks the total and excluded observation counts and the APC field count against `docs/split_manifest.json`. It checks the eligible development count, reserved test count, MAPE values and reference comparisons against `ml/results/final_model_evaluation.json`. The tracked Phase 4.3.4 verification shows the TreeSHAP direction of `T_DEP1_PROCESS` for development wafer `V612558718`. The local Phase 4.3.4 historical explanation export (`data/processed/stratum-historical-explanation.json`) supplies the numeric baseline, first signed term and total for each target. Only those selected numbers enter the frontend. Native TreeSHAP reconstruction and fitted output can differ slightly through floating-point accumulation. The Phase 4.3.5 verification records the predicted and observed properties for that wafer. The sample demonstrates interpretation and comparison. The held-out evaluation uses the reserved chronological partition of the same dataset. [Project testing ledger](../testing_report.md) · [AlCu dataset](https://zenodo.org/records/23442538)

### Displayed TreeSHAP evidence

| Development observation V612558718 | Model baseline | T_DEP1_PROCESS | Sum across all features | Fitted prediction |
| --- | ---: | ---: | ---: | ---: |
| Mean thickness | 152.19647216796875 | −1.2564557790756226 | −1.3984446378981374 | 150.79783630371094 |
| Mean resistance | 0.0028978352255316967 | +0.000025716383345690846 | +0.000011003479001444205 | 0.0029088386800140142 |

The second bar uses the total minus the named feature contribution. Both bars use the same scale within a target. The prediction comes directly from the recorded fit. Signs, printed numbers and target buttons convey the evidence independently of motion and colour.

## Frontend conventions

Use semantic theme and status tokens across both themes. Prefer one compositional focal point per screen and preserve enough space for long identifiers, timestamps and units. Label empirical displays with the population, source and scope. Keep measurement observations, model estimates and heuristic input warnings visibly distinct. Use the inspector column for selected record context and keep detailed workflows in conventional document flow. Any motion should leave the full content and controls usable with reduced motion enabled.
