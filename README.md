# Christmas Tree — A Winter Tale in Glass

A first-person, real-time 3D snowglobe game built with **Three.js**. You are a tiny winter keeper at the foot of an enormous old fir inside a giant glass snowglobe. Look up into its rounded boughs, shake the rooted trunk so its top bends and jiggles like soft wood, jump to rattle the whole cradle and your view for about two seconds, climb the snow bank at the edge of the globe, wake the six lost embers sleeping in the drifts, then ride the new Globe tour around the glass.

There is no title screen — after a short load you are inside the globe, in first person, with snow drifting through the glass.

![The Globe tour circling the Christmas Tree snowglobe](screenshots/tour.jpg)
*The new Globe tour — a 26-second looping flight around the whole snowglobe.*

## Run it

With Node.js 18 or newer:

```bash
npm install
npm run dev        # http://127.0.0.1:5173/
# or a production build
npm run build
npm run preview    # http://127.0.0.1:5173/
```

The production bundle is in `dist/`. Use a current desktop or mobile browser with WebGL 2. Headphones are recommended; wind, pad, bells, snow, glass-shake rumble and tree foley are synthesized live with the Web Audio API. The first load can take several seconds while the fir, its ornaments, the galaxy and the shaders are prepared; the loader covers it.

## Controls

| Action | Desktop | Touch |
| --- | --- | --- |
| Walk | `W A S D` / arrow keys · `Shift` to hurry | Left joystick |
| Look around / look up | Drag | Drag |
| Climb the snow bank | Walk out to the edge of the globe | Walk out with the joystick |
| Jump & rattle the snowglobe | `Space` | **Jump** |
| Shake the old fir | Hold `F` near the trunk, or walk into it once | Hold **Push** near the trunk |
| Cinematic orbit | `C` or the eye button | Eye button |
| Globe tour | `T` or the round play button | Tour button |
| Push the fir from cinematic / tour | `F` or click the globe | Tap the globe |
| Shiver the globe from cinematic / tour | `Space` | — |
| Zoom (cinematic view) | Scroll / pinch | Pinch |
| Sound / field guide | `M` / `H` | Speaker / `?` buttons |
| Close a panel / leave cinematic or tour | `Esc` | Close buttons / back arrow |

The snow meter at the top left is the storm's remaining strength. Jumping, shivering the globe or stepping into the Globe tour fills it; shaking the fir brings a little snow back. It drains over **15 seconds**, and when it reaches zero the last flakes settle out of the glass.

In both exterior views, the interaction still works: the fir bends across the frame, its baubles swing and glow, snow bursts from the boughs, and the globe rocks on its base. The tour loops around the whole globe and returns you to first person when you press `T`, `Esc`, its back button or the tour button again.

## What is in the globe

- **A true first-person view, with no held lantern** — you see the world through the keeper's own eyes at ant-height. The hand-carried lantern is gone; the fir's garland, its canopy lights, the ornaments and a soft unseen warmth at the snow keep the foreground legible. Drag the view freely upward to study the crown and the turning stars; no character blocks the camera, and play mode is never an orbit camera.
- **A rooted, bending giant fir** — 17 tiers of boughs, roughly **105,000 individually shaded, rounded leaf blades** with blunt tips instead of sharp needles, and a full, heavy silhouette. The trunk is a single deeply flared, fluted column with knotty bark, with only a little snow and a few fallen leaves at its foot — there are **no roots**. The base never moves when you push; a height-weighted bend plus a faster secondary flex make the top sway, wobble and settle like soft wood jelly while the ornaments and canopy lights follow both modes. Walking into the trunk bumps it once instead of shaking forever.
- **Baubles that glow in a travelling circle** — **125 ornaments** hung from the real boughs, in six hand-made families (mercury ribbed glass, wine velvet, gold-painted porcelain, midnight glass, antique brass, faceted crystal). Each has its own shape, PBR normal/roughness maps and patina, so they read as glass, cloth, ceramic and metal rather than plastic. A wave of light runs around each tier, climbs to the next, and arrives at the star at the top; the glow lives in the ornaments themselves, with a small glint riding with the wave. There is **no separate light ring** around the tree.
- **A living snowglobe** — a hand-turned walnut and brass base with an engraved plaque on a snow-dusted dais. The whole interior rests on a cradle that rocks and settles. Jumping sets off a **two-second shiver** in the cradle and in your view, with a new low glass-and-bell rumble; **8,000 snowflakes** are flung through the entire glass, not just the centre, then settle as the snow meter drains. Six-armed crystal flakes, diamond dust, snow bursts, clump release and footprints that conform to the slope are all still there. Shaking the fir adds a little snow to the air as its boughs shed.
- **Depth of field** — a custom depth-texture pass keeps the fir and the globe crisp while the far pines, snowfield and stars melt into soft bokeh. The effect is subtler in first person and stronger in the cinematic orbit and Globe tour, where the background opens up.
- **Snow that lands on the lens** — in first person, a few flakes now stick to the "camera": they drift, slide a little, shrink and melt away. The 2D overlay sits above the scene but below the HUD, so it never fights the tonemapping or depth of field; outside views keep the lens clean.
- **The Globe tour** — a new closed-spline camera flight that loops around the whole snowglobe every **26 seconds**, with a gentle camera roll and field-of-view drift. Press `T` or the round tour button to enter or leave it; `F`, `Space` and tap/click still shake the fir and shiver the globe while you watch.
- **A stronger, stranger night sky** — the distant mountain ridges are gone. In their place: **6,800 stars** (band stars, field stars and bright feature stars with tiny diffraction spikes), a layered Milky Way with dust lanes, and a hand-painted spiral galaxy hanging beyond the glass. The snowglobe's own flickering LED wraps and base bracelet remain the warm outer garland.
- **A darker world, a brighter tree** — exterior snow, pines and ground are pushed toward deep blue-black; the snow inside the glass is darker too. The fir's leaves, warm canopy lights, fairy lights, star and ornaments carry the light. Ambient, moon, crown spot, exterior lamps and interior lights were rebalanced for contrast.
- **Climb the hill** — the snow rises steeply up the inside of the glass. You can walk all the way out to it, climb for a keener view of the globe and the valley, and collect two embers placed up on the bank.
- **Six lost embers** — warm crystals in spinning gold rings with light pillars. Collect all six and *The Heartwood Wakes*: the fir lights from within, snow lifts, the camera pulls back into a letterboxed orbit, and a completion card follows. You can then keep wandering, awake, or return to the cinematic view.
- **A filmic pipeline** — HDR half-float target, UnrealBloom, the custom depth-of-field pass, warm halation and horizontal anamorphic highlights, cool-shadow/warm-highlight split-tone, saturation lift, vignette, fine animated grain, subtle lens fringing, ACES tone mapping and FXAA. Cinematic and tour views are framed with soft letterbox bars.
- **A gorgeous night score** — generative wind, a slow B-minor pad cycle, glass bells, tree jingle and snow foley, a new rolling glass-and-bell snowglobe shake, a shimmer when the tour opens, footstep crunch, ember chimes and the awakening swell, all synthesized live with Web Audio.
- **Quiet interface** — a six-pip ember counter and snow meter at the top left, four icon buttons at the top right (cinematic, globe tour, sound, field guide), a small prompt near the fir, and a fading first-run control hint. The field guide, completion card and brief awakening title use the same dark-glass language. Fully responsive down to phones with an analog stick, Jump and Push.

## Screenshots

![Cinematic view of the snowglobe](screenshots/cinematic.jpg)
*The cinematic orbit: the globe and fir stay crisp while the outer pines and stars fall into bokeh.*

![First-person view under the old fir](screenshots/first-person.jpg)
*Inside the glass: rounded leaf blades, depth-of-field bokeh, and the snow meter above the snowfield.*

![Looking up](screenshots/look-up.jpg)
*Drag upward into the boughs — stars, the Milky Way and the globe's LED garlands overhead.*

![Climbing the snow bank](screenshots/snowbank.jpg)
*Climb the snow bank at the edge of the globe for a view back over the whole snowfield.*

![The foot of the old fir](screenshots/tree-base.jpg)
*One deeply flared, fluted trunk with knotty bark — no roots — rising out of the drift.*

![Shaking the fir from the cinematic view](screenshots/tree-shake.jpg)
*Push from cinematic view or tour: the top bends and jiggles across the frame while the base stays rooted.*

![The heartwood wakes](screenshots/awakening.jpg)
*All six embers collected: the fir lights from within, snow fountains, and the orbit draws back.*

![Completion card](screenshots/completion.jpg)

![Field guide](screenshots/field-guide.jpg)

<p>
  <img src="screenshots/mobile-first.jpg" width="250" alt="Mobile first-person view with snow meter, joystick, Jump and Push" />
  <img src="screenshots/mobile-cinematic.jpg" width="250" alt="Mobile cinematic view of the snowglobe" />
  <img src="screenshots/mobile-tour.jpg" width="250" alt="Mobile Globe tour around the snowglobe" />
</p>

## Tech notes

- **Three.js r160**, ES modules, **Vite 5**.
- Geometry and materials:
  - Procedural fir builders; roughly 105k rounded leaf blades (nine vertices, seven triangles each, blunt tips) merged into one vertex-coloured, wind-lit mesh; tube-built boughs/twigs and a fluted, knotted trunk with vertex-coloured bark; per-instance bending — primary sway plus a second flex — in both the standard and custom depth shaders so the tree and its shadows stay in sync while the base stays fixed.
  - A custom instanced-glow channel (`aOrnGlow`) injected into the ornament PBR fragment shaders, so the ordered glow wave is true per-ornament emission rather than a separate ring or overlay.
  - Procedural canvas textures: bark (map/normal/roughness), walnut, snow, stone, wool, knit and scarf patterns, leather, fur, painted ornament patterns with derived relief/roughness maps, a mottled mercury-glass map, a 768px spiral-galaxy painting, plaque engraving, glow/flare sprites and footprint decals.
  - Custom GLSL for glass (fresnel, night reflections, frost, sparkle pockets, shake ripple), LED wraps, tree fairy lights, wave glow, depth of field, snow, snow bursts, embers and the night sky/Milky Way.
- Simulation:
  - Top-displacement spring for the fir plus a faster secondary jiggle spring for the jelly flex, with extra settle damping and a true zero-rest snap; base anchored in the shader; per-ornament pendulum springs; bounded auto-bump latch; rock-and-settle cradle spring.
  - Snowflake state machine now carries a finite snow level: full-volume area-weighted sampling inside the glass, full-volume swirl targets, density controlled by geometry draw range, and a 15-second linear drain. Layered wind and turbulence, pooled transient snow, sparkles and terrain-normal-aligned footprints sit on top.
  - Per-frame first-person camera at eye height with head bob, free yaw/pitch look (up to ~75° upward), climbable terrain, and eased orbit transitions for cinematic and awakening views. The held lantern is removed; only a faint camera-attached fill light remains. A two-second camera/cradle shake envelope is layered over the existing trauma jitter.
  - The Globe tour is a closed centripetal Catmull-Rom loop around the diorama, sampled by arc length; it drives position, look target, roll and field of view, and pauses while the field guide is open.
  - The lens snow is a lightweight 2D canvas overlay with pre-rendered six-arm crystal sprites; it only updates in first person.
- Depth of field:
  - A dedicated fullscreen pass after the scene render samples the scene colour and depth, linearises perspective depth and applies a 12-tap disc blur only beyond the mode-dependent focus distance. Foreground samples are down-weighted to stop sharp edges bleeding into the blurred far field.
  - The composer targets carry depth textures for the pass. Because `EffectComposer` clones its second target from the first and Three shares the depth texture's `Source`, both targets get independent depth textures rebuilt whenever the composer resizes; without that, ANGLE rejects depth sampling with a framebuffer feedback loop.
- Performance:
  - Half-float HDR target without MSAA for ANGLE/D3D11 reliability, UnrealBloom, the custom DOF pass, custom grade, ACES output and FXAA. Shadow maps 2048 (moon) / 1536 (crown spot). Materials are precompiled during the loader. Adaptive pixel ratio if frame times climb.
- UI:
  - Self-hosted **Cormorant Garamond** and **Manrope** via `@fontsource`; no runtime network requests. Glass panels, responsive breakpoints, snow meter, tour/cinematic chips, touch joystick/actions, focus outlines and ARIA labels.
- Debug: `window.__christmasTree` exposes live state and helpers (`api.advance(seconds)`, `api.collectAll()`, `api.enterCinematic()`, `api.enterTour()`, `api.leaveTour()`, `api.cinematicPush()`, `api.refillSnow()`, `api.setSnowLevel(level)`, `api.look(yaw, pitch)`, etc.). Not needed to play.

## Project layout

```
snowglobe/
├─ index.html
├─ src/
│  ├─ main.js       — boot, loop, input, first-person camera, story flow, embers, DOF & post FX
│  ├─ world.js      — globe, glass, LED wraps, pedestal, terrain, sky, galaxy, lights
│  ├─ tree.js       — fir geometry, rounded leaves, ornaments & glow wave, lights, snow clumps, spring + jiggle bending
│  ├─ snow.js       — Snowfall (full-volume, finite storm), SnowBurst, SparkleBurst, slope-aligned Footprints
│  ├─ lensSnow.js   — 2D snowflakes that stick to the camera lens
│  ├─ textures.js   — procedural tree, ornament, galaxy & decal textures
│  ├─ audio.js      — generative Web Audio score, foley, globe-shake and tour shimmer
│  ├─ util.js       — constants, noise, snow height/normal, helpers
│  └─ style.css     — quiet interface, snow meter, chips, responsive layout, overlays
├─ screenshots/     — preview images
└─ dist/            — production build
```

Made with Three.js, Vite, Cormorant Garamond (SIL OFL) and Manrope (SIL OFL).
