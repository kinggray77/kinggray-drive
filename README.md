# KINGGRAY DRIVE

**Aurelia Valley · Open World Driving**

KINGGRAY DRIVE is an original, fully playable 3D open-world driving game that runs entirely in the browser. Explore a 4.9 km loop highway, a mountain pass, a gravel river trail, a village, farms, forests and a river valley in the **Kestrel Vanta GT** — with force-based vehicle physics, dynamic time of day and weather, procedural audio and a complete racing-style interface. Everything (terrain, roads, car, textures, sky and sound) is generated in code; there are no downloaded models, images or audio files.

---

## Play now (no installation)

### Online — its own website

**https://kinggray77.github.io/kinggray-drive/**

Open that link in any modern browser on a PC, phone or tablet. It is a static HTTPS site hosted on GitHub Pages, so there is nothing to install and no account to create.

### Offline on this PC (Windows)

1. Double-click **`Start KINGGRAY DRIVE.bat`** in this folder.
2. A small server window opens and your default browser loads `http://localhost:8080/` (the next free port is used if 8080 is taken).
3. Keep the server window open while playing. Press `Ctrl+C` in it to stop.

The launcher uses only Windows' built-in PowerShell HTTP listener — no Node.js, no admin rights and no internet connection are needed. The game itself is the static production build in `dist/`.

**Requirements:** a WebGL2 browser with hardware acceleration enabled (Chrome, Edge, Firefox or Safari; Chrome/Edge recommended). A keyboard, an Xbox-compatible gamepad, or a touch screen. On phones and tablets the game automatically switches to an on-screen touch layout; rotate to landscape for the best view. On integrated graphics such as Intel HD Graphics 615 the game automatically selects the **Very Low** preset.

You can also serve `dist/` with any static web server — the build uses relative asset paths (`base: './'`), so it works from any folder or sub-path (such as `/kinggray-drive/` on GitHub Pages).

---

## Controls

### Keyboard

| Action | Keys |
| --- | --- |
| Throttle | `W` / `↑` |
| Brake · Reverse | `S` / `↓` (brake to a stop, release, then hold again to engage reverse) |
| Steer | `A` `D` / `←` `→` |
| Handbrake (drift) | `Space` |
| Camera: Chase → Close → Hood → Cockpit | `C` |
| Recover car to nearest road | `R` |
| Pause / resume | `Esc` or `P` |
| Toggle HUD | `H` |
| Performance overlay | `F3` |
| Mute audio | `M` |
| Start from main menu | `Enter` |

### Gamepad (Xbox layout)

| Action | Input |
| --- | --- |
| Throttle (analog) | Right trigger |
| Brake / reverse (analog) | Left trigger |
| Steer (analog) | Left stick (configurable deadzone) |
| Handbrake | `A` or `RB` |
| Camera | `Y` |
| Recover car | `B` |
| Toggle HUD | `Back` / `View` |
| Pause | `Menu` / `Start` |

D-pad works as a digital fallback (up = throttle, down = brake, left/right = steer). Impact rumble is sent to the controller when supported.

### Touch controls (phones & tablets)

| Action | On-screen control |
| --- | --- |
| Throttle | Hold **GAS** (bottom-right) |
| Brake · Reverse | Hold **BRAKE**; stop, release, then hold again to engage reverse |
| Steer (analog) | Drag the **steering pad** left/right (bottom-left) |
| Handbrake (drift) | Hold **HANDBRAKE** above the pedals |
| Camera: Chase → Close → Hood → Cockpit | Tap **CAMERA** (top-right) |
| Recover car to nearest road | Tap **RECOVER** |
| Pause / settings | Tap **PAUSE** |

- All controls are multi-touch: steer while holding gas, or hold gas + handbrake together to drift.
- The steering pad moves with your thumb and returns to centre on release; pedals ramp in smoothly. Releasing a finger, switching tabs or losing focus always lets go of every control.
- The touch layout (controls, compact HUD, larger menu buttons, safe-area insets for notched screens) turns on automatically on touch-first devices (`pointer: coarse`) and the first time the screen is touched on hybrid laptops. The HUD is rearranged for touch: tachometer top-centre, minimap above the steering pad, pause/camera/recover column top-right.
- You can override the behaviour in **Settings → Controls → On-screen touch controls**: `Auto (touch devices)`, `Always on` (also handy for trying touch controls with a mouse) or `Off`.

---

## What is in the game

### The world — Aurelia Valley

- **Kingsway Loop** — a 4.9 km closed two-lane highway with lane markings, edge lines, guard rails and elevation changes.
- **Ridgeline Pass** — a 1.5 km mountain climb winding up to **Eagle's Rest** with rock faces and long vistas.
- **Old Mill Trail** — a 1.1 km gravel trail through **Whisper Pines** that fords the Mirrorwater River (deep water slows the car dramatically).
- **Alder's Lane & Alder's Rest** — a village with houses, barns, a wheel, fences and signs, surrounded by four working farms.
- **Mirrorwater River** — a branching river with a shader-driven water surface, bridge crossings and a flooded ford.
- Procedural terrain: rolling grassland, forests (spruce and broadleaf), cliffs, rocky slopes, distant mountain skyline, textured fields and dirt.
- **Five discoverable landmarks** — Alder's Rest, Mirrorwater Bridge, Old Mill Ford, Eagle's Rest and Whisper Pines. Discovery toasts appear as you reach them and progress is saved on the device (localStorage).

### The car — Kestrel Vanta GT

An original fictional sports coupe: front-engine, rear-wheel drive, 7-speed automatic, 1420 kg, peak 560 N·m and **462 hp @ 6600 rpm**, 0–100 km/h in ≈5.2 s, top speed ≈300 km/h (all measured by the included physics bench).

- Force-based bicycle model with Pacejka-style lateral tyre forces, friction circle, longitudinal load transfer, downforce and aero drag, at a fixed 120 Hz step.
- Per-wheel surface sampling: asphalt, gravel, grass, mud, rock and water each have their own grip, rolling resistance and drag. Wet weather lowers grip.
- Weight transfer and suspension: body pitch/roll under braking, acceleration and cornering; wheels follow terrain individually with suspension travel.
- Automatic gearbox with shift logic (shift-up ≈7050 rpm), torque-curve-driven acceleration, engine braking and reverse latch.
- Driver aids: launch traction control (straight-line starts) and a subtle stability assist that keeps limit cornering catchable while the handbrake is held to open drifts.
- Detailed visual model with clearcoat paint (4 colours), glass canopy, active rear wing, brake calipers, spinning wheels with extra slip spin, brake/tail/reverse lights, automatic headlights and a full **cockpit interior** with steering wheel, gauges and touchscreen.
- Four camera modes: chase, close chase, hood and cockpit — the cockpit view is rigidly attached to the body with counter-roll and a turning steering wheel.

### Atmosphere

- Dynamic sun, moon and hemisphere lighting with a keyframed palette for night, dawn, day and overcast; ACES filmic tone mapping.
- Procedural sky dome with drifting clouds, sun/moon disc, stars and weather-aware fog.
- Weather: **Auto** (drifts between clear, cloudy and rain), **Clear**, **Cloudy / Overcast**, **Rain** — rain lines, wet reflective roads with reduced grip, darker overcast lighting, river swell and rain ambience.
- Day/night cycle with adjustable speed; manual time of day slider. Headlights, tail lights and the warm ground light pool switch on automatically at dusk and in heavy gloom.
- Refreshing PMREM environment map drives realistic paint, glass and chrome reflections at a preset-dependent rate.
- Effects: tyre smoke, gravel dust, mud clods, river spray, impact puffs, braking skid marks, rain streaks and radial speed blur.

### Audio — 100% procedural WebAudio

No sound files: engine oscillators through a waveshaper and filter, intake/exhaust layers, gear-shift cuts and crackle, tyre scrub, off-road rumble, wind, river, rain, birdsong ambience, discovery chimes and UI clicks, all mixed through separate buses with individual volume sliders.

### Interface

- **Main menu** — attract camera orbiting the Vanta GT, live GPU detection, paint swatches, quick time/weather chips, honest measured car specs.
- **HUD** — circular tachometer and speedometer, gear, RPM, speed, location/area/road/surface tags, FPS pill, environment clock and weather, minimap with roads, player arrow and discovered landmarks, contextual hints and toasts.
- **Pause menu** — Resume, Settings, Controls, Recover car, Main menu, live preview of setting changes in the paused frame.
- **Settings** with four tabs:
  - **Graphics** — 5 preset cards, render scale, dynamic resolution, target FPS, adaptive quality, terrain detail, view distance, vegetation density, grass, texture quality, shadow quality, reflections, particles, post-processing, SSAO, bloom, speed blur, FXAA, plus Reset graphics / Reset everything.
  - **Audio** — master, engine, tyres, ambience, UI volumes, mute.
  - **Controls** — steering sensitivity, gamepad deadzone, camera shake, default camera, km/h or mph, HUD/FPS/perf overlay/hints toggles, on-screen touch controls (Auto / Always on / Off) and the key bindings reference.
  - **World & Car** — time of day, day/night cycle, cycle speed, weather and the four paint cards.
- All settings are saved automatically on the device (`kinggray-drive-settings-v1`).

---

## Graphics presets & performance

Every preset changes real renderer, world and FX parameters — nothing is cosmetic:

| Preset | Render scale | Target | Shadows | Terrain detail | View distance | Vegetation / grass | Post-processing | Reflections | Particles |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Very Low** | 0.62 | 30 FPS | Basic · 512, 42 m | Basic | 900 m | 45% / off | Direct render | Off (150 s refresh) | 35% |
| **Low** | 0.82 | 40 FPS | Medium · 1024, 62 m | Low | 1250 m | 65% / 30% | Direct render | Low (30 s) | 60% |
| **Medium** | 0.90 | 60 FPS | Medium · 1024, 62 m | Medium | 1750 m | 82% / 55% | Bloom + FXAA | Medium (12 s) | 85% |
| **High** | 1.00 | 60 FPS | High · 2048, 82 m | High | 2400 m | 100% / 85% | SSAO + bloom + speed blur + FXAA | High (12 s) | 100% |
| **Ultra** | 1.00 | 60 FPS | Ultra · 2048 soft, 108 m | Ultra | 3200 m | 115% / 100% | SSAO + bloom + speed blur + FXAA | Ultra (6 s) | 125% |

- **Dynamic resolution** scales the internal buffer between the preset's `renderScale` and `minDynamicScale` to hold the target frame rate (the CSS canvas stays full-size, so the HUD stays sharp).
- **Adaptive quality** steps down one preset (with a toast notice) when the target cannot be held even at the minimum resolution; turn it off in Graphics settings if you prefer to keep a preset.
- **Real spotlight headlights** are used on Medium and above; Very Low and Low use an additive ground light-pool that costs one draw call.
- **F3 performance overlay** shows FPS, frame times, 1% lows, dynamic scale, output resolution + DPR, draw calls, triangles, texture/geometry/program counts, terrain leaves (active/cached/queued), scatter counts, FX particles, colliders, surface, time, weather, wetness and a frame-time graph.

### Measured on the development machine

Intel HD Graphics 615 (2 cores, 8 GB RAM, Chrome, 800×574 test viewport, DPR 1):

| Preset | FPS (driving, stationary/driving mix) | Draw calls | Triangles | Notes |
| --- | --- | --- | --- | --- |
| Very Low | ~45–60 | ~230 | ~65–90k | Direct render, 30 FPS target held comfortably |
| Low | ~42–56 | ~205–245 | ~90k | Direct render |
| Medium | ~38–49 | ~185–270 | ~105k | Bloom + FXAA composer |
| High | ~28–34 → auto-steps down | ~425 | ~320k | SSAO + FXAA composer |

At night add ~1 draw call for the headlight pool. Startup world generation is scheduled in chunks so the loading bar can repaint.

### Optimization architecture (all real, no fake knobs)

- **Frustum culling** (Three.js) plus **custom small-object distance culling** (grass, small props), **back-face culling**, per-cell scatter budgets and **shadow casters disabled** on terrain-far and small objects.
- **Terrain quadtree LOD** with per-leaf error metric, async chunk streaming on a per-frame time budget, LRU-style leaf disposal and GPU-friendly indexed buffers.
- **Instanced rendering** for trees, rocks, bushes, grass, fence posts and other repeated props, grouped into streamed cells around the player; shadows toggled by distance.
- **Road meshes** built as merged ribbons with baked lane markings, rails and texture-based detail — a handful of draw calls for the whole network.
- **Batching / merging** of settlement geometry and statics; **material count kept small** with procedural canvas textures (mipmapped, anisotropic filtering set by texture quality).
- **Dynamic resolution + adaptive preset governor** measuring a 120-frame window; **frame-time based** step-down logic.
- **Throttled updates**: HUD at 20 Hz, minimap at ~11 Hz, performance overlay at 5 Hz, discovery checks at ~3.5 Hz, environment map rebuilds at preset intervals, collider cache refresh on movement.
- **Object pools** for particles and skid marks (preallocated buffers, no per-frame allocations in the hot path), scratch objects reused in physics and world sampling.
- **Fixed 120 Hz physics** decoupled from rendering with acculumator clamping after hitches; renderer info reset once per presented frame so composer passes are counted.
- **Post-processing composer built only when needed** (post/bloom/ao/fxaa/motion blur), disposed when disabled; direct render path on Very Low/Low.
- **Device detection** chooses the starting preset from the GPU string; settings persist; `Reset everything` restores device defaults.

---

## Development

Requires Node.js 18+ (built and tested with Node 22).

```bash
npm install        # installs Vite, Three.js and the two font packages
npm run dev        # dev server on http://127.0.0.1:5173/
npm run build      # production build into dist/
npm run preview    # serve the build with Vite on http://127.0.0.1:4173/
npm run test:physics   # deterministic 14-check vehicle physics bench (Node only)
npm run deploy     # production build + publish dist/ to the gh-pages branch (GitHub Pages)
```

Tech stack: **Three.js 0.160** (WebGL2), **Vite 5**, vanilla ES modules, plain CSS, WebAudio and the Canvas 2D API. Fonts: Barlow Condensed and Manrope via `@fontsource`.

### Hosting on GitHub Pages

- Public repository: **https://github.com/kinggray77/kinggray-drive** (`main` branch — source, docs, launcher and tools).
- Live site: **https://kinggray77.github.io/kinggray-drive/** — published from the **`gh-pages`** branch (root), which holds only the static production build (no build step runs on the server).
- `npm run deploy` (`scripts/publish-pages.mjs`) builds `dist/` and pushes its contents as a fresh commit to `gh-pages` without touching your working tree. It needs Git with push access to `origin` (for example GitHub CLI's credential helper: `gh auth setup-git`).
- `public/.nojekyll` is copied into the build so GitHub Pages serves the `assets/` folder as-is.
- First-time setup (already done for this repository): create the repo, push `main`, run `npm run deploy`, then set **Settings → Pages → Source** to the `gh-pages` branch `/ (root)` — or with the GitHub CLI: `gh api -X POST repos/kinggray77/kinggray-drive/pages -f 'source[branch]=gh-pages' -f 'source[path]=/'`.

### Project structure

```
KINGGRAY-DRIVE/
├─ Start KINGGRAY DRIVE.bat   double-click launcher (server + browser)
├─ server.ps1                 dependency-free static server for dist/
├─ index.html                 app shell
├─ vite.config.js             relative-base static build config
├─ public/.nojekyll           GitHub Pages marker (copied into dist/)
├─ dist/                      ready-to-run production build (generated by npm run build)
├─ scripts/
│  ├─ test-physics.mjs        deterministic handling / performance bench
│  └─ publish-pages.mjs       publishes dist/ to the gh-pages branch
└─ src/
   ├─ main.js                 boot, font/CSS imports, fatal-error overlay
   ├─ style.css               complete UI styling
   ├─ Game.js                 orchestrator, state machine, loop, settings wiring, debug API
   ├─ core/
   │  ├─ Settings.js          presets, defaults, persistence, GPU detection, paints
   │  ├─ Input.js             keyboard + analog gamepad + touch channel merging
   │  └─ Perf.js              FPS window, dynamic resolution governor, auto downgrade
   ├─ render/
   │  ├─ Renderer.js          WebGL2 wrapper, quality tiers, composer chain, resizing
   │  └─ Textures.js          procedural road / terrain / particle textures (canvas)
   ├─ world/
   │  ├─ World.js             world orchestrator, streaming, collider cache, destinations
   │  ├─ WorldLayout.js       road definitions, POIs, village, farms, districts
   │  ├─ RoadNetwork.js       Catmull-Rom road splines, sampling, nearest-road queries
   │  ├─ RoadMeshes.js        merged road ribbons, markings, rails, wetness, colliders
   │  ├─ Terrain.js           quadtree LOD terrain, streaming, surface colouring
   │  ├─ HeightField.js / TerrainSampler.js / Noise.js / Geo.js / Surfaces.js
   │  ├─ Water.js             river surface shader, rain ripples, flow
   │  ├─ Scatter.js           instanced trees, rocks, bushes, grass cells
   │  ├─ Settlements.js       Alder's Rest village, farms, signs, animated wheel
   │  └─ Sky.js               lighting, palette, sky dome, clouds, weather, PMREM env
   ├─ vehicle/
   │  ├─ VehiclePhysics.js    force-based RWD physics, surfaces, TC/ESC, gearbox
   │  ├─ CarModel.js          procedural Vanta GT, interior, lights, headlight pool
   │  └─ CameraRig.js         chase / close / hood / cockpit cameras + attract orbit
   ├─ fx/Effects.js           particles, skid marks, rain, speed blur hooks
   ├─ audio/AudioEngine.js    procedural WebAudio engine, tyres, wind, ambience, UI
   └─ ui/Ui.js                all screens, HUD, minimap, tachometer, settings panes
```

### Physics test bench

`npm run test:physics` runs `scripts/test-physics.mjs` directly on the physics module (no browser). It checks:

- 0–100 km/h (≈5.2 s) and 0–200 km/h (≈13.0 s) acceleration, 45 s top speed (≈301 km/h, 7th gear);
- 100–0 km/h braking distance and time; brake hold at rest does not creep or select reverse;
- straight-line stability, 70 km/h half-steer corner (no spin-out), 90 km/h full-lock and slalom;
- handbrake drift initiation and recovery; reverse engage + exit;
- a 38 s Kingsway Loop lap staying on the road (surface/off-road accounting);
- surface comparison info on gravel, grass, mud and water.

### Debug API (browser console)

A `window.kinggray` (`window.__KG`) handle is exposed for development:

```js
kinggray.stats()                     // state, FPS, frame times, render info, physics, camera, world
kinggray.setQuality('high')          // apply a preset
kinggray.teleportDestination('alder-rest')   // start, alder-rest, mirrorwater, old-mill-ford,
                                             // eagles-rest, whisper-pines
kinggray.teleport(x, z, yaw)         // put the car at any world position
kinggray.start(); kinggray.pause(); kinggray.resume(); kinggray.recover()
kinggray.settings.set('weather', 'rain')
```

`window.__kgReady` becomes `true` once the world is built; boot failures are shown in a readable overlay and stored in `window.__kgError`.

---

## Notes & limitations

- Desktop play uses keyboard or gamepad; phones and tablets get on-screen touch controls automatically. Landscape orientation is recommended on phones (portrait is fully playable, with a rearranged HUD). Touch devices receive the same adaptive graphics presets as desktops, so older phones may sit on Very Low and rely on dynamic resolution.
- Audio starts after the first click, tap or key press (browser autoplay policy).
- The device's GPU string selects the initial preset. If your browser blocks GPU-string access, the game starts on Medium; Very Low is always one click away in Graphics.
- Auto weather drifts between conditions roughly every 1.5–2.5 minutes; pick an explicit weather to keep it fixed. Manual weather changes take effect immediately (clouds, rain, wet roads).
- Paint, weather, time and HUD preferences, graphics settings and discovered landmarks are stored locally in the browser.

## Credits & licenses

- **Three.js** 0.160 — MIT License.
- **Barlow Condensed** and **Manrope** typefaces via `@fontsource` — SIL Open Font License 1.1.
- **Vite** 5 — MIT License (development/build tooling only).
- World, vehicle, physics, shaders, interface, audio and all other code — original work created for KINGGRAY DRIVE.

KINGGRAY DRIVE, Aurelia Valley, Kestrel Motors and the Vanta GT are original fictional names; this project is not affiliated with or endorsed by any existing racing game or car manufacturer.
