# WARVEX — Browser-Based Multiplayer 3D Tactical TDM

## Phase 1: 3D Foundation (Completed)
- Monorepo with `@browser-tdm/shared` and `@browser-tdm/client`
- Three.js + TypeScript + Vite setup
- 400m × 400m island terrain with two opposite hills, central combat basin, and tactical cover blocks
- Third-person character controller with WASD movement, sprint (`Shift`), crouch (`C`), jump (`Space`), gravity, and terrain/AABB collision
- Over-the-shoulder third-person camera with pointer-lock mouse look

## Run Locally
```bash
npm install
npm run dev:client
```

## Build & Typecheck
```bash
npm run typecheck
npm run build:client
```
