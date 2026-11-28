# Changelog

## v0.3.0

- Redrew the ten named provinces with curved vector borders and smoother elevation contours. Shared borders within a faction are dotted, and selecting an owned province reveals the names of its faction's provinces.
- Moved province details to the left of the square world map and the expanded faction panel to the right. Added a paintable 6 × 6 faction flag and side-opening color palettes.
- Made attacks start immediately from the province panel or by double-clicking an eligible province. Contested provinces show the defender and each attacking faction with their flags and join controls. A faction's attack clears when its last player leaves.
- Matched arenas to province outlines and added a minimap that tracks the local player. Attackers with land spawn along the recorded shared border, and landless attackers spawn along the arena perimeter.
- Added pixel-art soldiers, grass, trees, rifles, bullets, and capture flags. Trees block shots and movement, cast shadows, and layer with players according to their position.
- Added right-click aiming, hip-fire spread, manual and automatic reloading, and Space pickup. The health bar remains visible in the top-left of the battle viewport.

## v0.2.0

- Replaced the three-territory prototype map with ten provinces on a continent generated from Perlin elevation noise using seed `202`. Province borders follow coastlines and are shaped by ridges and drainage.
- Added guest and custom username entry. Display names appear above players in the arena.
- Made the world map square and interactive. Select a province to see its owner, confirm an attack, or choose a side in an active contest. Province colors update when ownership changes.
- Let guests and faction founders fight for eligible sides. Contests end when the last player leaves the arena, and the current owner keeps the province.
- Expanded arenas to 2400 × 1440 world units. Added a square viewport, a smooth player-following camera, and camera-aware aim.
- Replaced instant hits with traveling square projectiles. Shots appear immediately for the shooter, and the server resolves collisions and damage.
- Added a single weapon slot with drag-to-drop and nearby click-to-pick-up controls. Players drop their equipped AK-47 on death, cannot fire with an empty slot, and respawn with a weapon.
- Moved the local health bar below the character. It appears on hover or briefly after taking damage.

## v0.1.0

- Released the first local multiplayer prototype with a three-territory world map, guest identities, and faction creation.
- Added server-validated attack eligibility, independent gathering state for each attacking faction, and shared arenas that players can join mid-fight.
- Added defender spawns near the center and attacker spawns at the arena edges. Capturing the central point transfers ownership and updates the world map.
- Added server-authoritative movement and damage, local movement and firing prediction, remote player interpolation, and five-second respawns.
- Added a local launch script to start the browser client and game server together.
