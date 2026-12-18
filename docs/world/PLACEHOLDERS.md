# Placeholders in the engine

Shapes the engine draws until "Claude chat: models" delivers the real ones. Each one is
named `placeholder:<id>:lod<n>` in the scene. The rules for where each grows are in
`src/world/scatter/rules.ts` and the shapes are in `src/world/scatter/placeholders.ts`.
Every species is **VERIFY**: please confirm it, or replace it with the right one.

## What a delivered plant or rock needs

The engine places, scales, rotates and sways these.

- GLB with no image textures; colour from vertex colours (GAME-PLAN rule 3).
- 1 unit = 1 m, base at y = 0, centred on the trunk or root. The engine sinks each one a
  little into the ground. Trunks should reach about 1.5 m below y = 0.
- Two detail levels for trees, shrubs and palms: full mesh and a simple mesh, ideally about
  40 triangles or fewer. The engine bakes the far impostor itself.
- Optional: a vertex attribute or colour channel for sway, 0 at the root and 1 at the tips.
  Otherwise the engine works it out from height.
- Obstacle radius at scale 1 (trunk or boulder), for vehicles and walking.

| Id | Place type | Placeholder | Where it grows | Obstacle |
|---|---|---|---|---|
| grass | all | 7-blade clump, ground-coloured | grass ground, within 45 m | no |
| tussock | alpine | 18 arched blades | tussock band 55–105 m | no |
| beech | alpine | trunk + 4 foliage blobs | groves on range flanks and valley sides | 0.45 m |
| cabbage-tree | alpine | trunk, 3 branches, leaf tufts | lowlands, near water | 0.25 m |
| flax | alpine | upright blade fan | lake and river banks | no |
| matagouri | alpine | 3 blobs | dry basins, sparse | no |
| norfolk-pine | pine-cliff | trunk + 6 tiers | paddocks and cliffs | 0.5 m |
| coast-shrub | pine-cliff | 3 blobs | near the coast | no |
| coconut | atoll | curved trunk + 9 fronds | over the islets | 0.25 m |
| pandanus | atoll | stilt roots + spiky tufts | islets | 0.3 m |
| beach-scrub | atoll | 3 blobs | beach edge | no |
| boulder | alpine, pine-cliff | jittered icosahedron | scree, mountain flanks, a few on grass | 0.9 m |
| rubble / coral-rubble | all | 3 small stones | scree, gravel banks, beaches | no |

## The walker (player on foot)

`placeholder:walker` (src/player/Walker.ts): a 1.75 m figure with a capsule body, a sun hat
and swinging arms and legs. The engine moves it (walking, running, wading); a delivered model
would only animate.

- GLB, 1 unit = 1 m, feet at y = 0, facing +Z like the vehicles and the boat.
- An `animate(dt, { speed, turn, wading })` like the vehicle packages: walk and run cycles
  matched to 5 and 7.5 m/s, idle, and a wading pose.
- Optional: a seated pose for the vehicles (the moped already has its own rider).
