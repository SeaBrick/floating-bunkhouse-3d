# SeaBrick Marine 3D Explorer — Floating Bunkhouse & Platforms

Interactive WebGL / Three.js architectural explorer for interlocking SeaBrick floating marine structures.

**Live URL:** https://seabrick.github.io/floating-bunkhouse-3d/

## Features
- **4 Single-Lattice Marine Structures (Zero Staples):**
  - **Floating Bunkhouse (Houseboat)** — 12-sided cellular hull with 31 ballast compartments, open interior living deck, and upper cabin
  - **Warren Dock (DF)** — Rectangular truss-bulkhead working pontoon
  - **Hex Island** — Hexagonal modular floating platform
  - **Catamaran Moonpool** — Twin-hull floating platform with open central working moonpool
- **Interactive Construction Sequence (`Play`):** 3-stage assembly showing courses dropping in, staggered redundant Tier A/B post-tension rods & clamping yokes, and hot oleo-gel crack waterproofing pours.
- **Buoyancy & 2-Bulkhead Puncture Simulator:** Live draft, freeboard, heel/trim, and directional 2-compartment puncture stability checks.
- **Visibility Layers & Transparency:** Switch between Bricks-only, +Deck/Interior, and Full Outfit; adjust brick glass transparency; slice any elevation zone; inspect individual bricks on hover; or explore via Orbit, Free Drone, and Cinematic Fly-Through Tour.
- **33-Brick Palette Showcase:** Inspect simplified 2D-extruded brick profiles and bills of materials, with client-side local GLB/STL preview hot-swap.

## Notes
- Built as a self-contained static site using simplified visualization geometry profiles (no CAD/STEP source files).
- Bundled with [Three.js](https://threejs.org/) (`MIT` license, see `vendor/three/LICENSE`).
