# Territories Game

Territories Game is a planned browser multiplayer game where players form factions and fight for control of territories in real-time arenas. A shared world map shows current ownership, and a history book lets players revisit past ownership maps.

## How it plays

1. **Found a faction.** A player who wants to conquer territory creates a faction, gives it a name and color, and designs a flag on a 9 × 9 pixel grid. A territory can have at most one owning faction.
2. **Challenge a territory.** A faction with no holdings can attack any territory. A faction that owns land can attack only territories adjacent to at least one of its holdings. Declaring an attack takes the founder straight into battle, including when a fight is already underway. A territory can sit idle until someone attacks.
3. **Fight for control.** Each territory has one shared arena with a single central capture point. Anyone can join the defending faction at any time, even without an active contest. Defenders spawn near the center. Each attacking faction gets a virtual spawn point at the edge of the arena. Players can join a side while the fight is underway. Capturing the central point transfers ownership, and fighting can continue as long as factions want to contest the territory.
4. **Revisit the world map.** At a set time each day, the game saves a snapshot of territory ownership. Any player can open the history book and view the map from a previous day.

## Equipment and extraction

Open **Inventory** on the map to move individual items between 20 stash slots and four character slots. Drag onto another item to swap them. Drag outside the grid and confirm to discard permanently. A loadout has four slots, two hands and room for up to three pieces of clothing or armor once those items exist. Every current item uses one hand. An empty loadout or a respawn gives you a short spear. It can only jab and deals 35% more damage than an equivalent sword jab.

An attacker entering a province starts a battle. Eight swords and eight shields appear across the province. Picked supplies return after 30 seconds while the battle is active. A shield displays the flag of the side you joined. Crafting is planned for later.

- Hover over a ground item to highlight it. Click it within reach or press **E** to pick it up. Drag a carried item outside the battle bar to drop it on the ground.
- Left click uses the right hand and right click uses the left. The first two slots assign those hands directly. Handheld items in later slots use a free hand. **Q** swaps two held items. The slot labels show the mouse bindings.
- Hold a weapon button to wind up and release to strike. Holding a shield button blocks hits from the front within a 120° arc and halves movement speed. Release it before attacking.
- Use **Return to world map** when **Safe exit** appears. You must be inside your side’s capture circle or within 40 units of the boundary. Winning leaves you in battle. Leaving elsewhere forfeits carried items. Death drops all gear.
- A safe exit places each item in a free stash slot. If the stash is full, remaining items stay equipped. Entering a battle removes the selected items from storage until you extract.

The server saves gear in `server/inventory.sqlite` by default. Set `INVENTORY_PATH` to choose another database file. The browser keeps a private access key in local storage for this site. All names and guest sessions on that browser profile share one stash. Clearing site data loses access. In-progress battles are held in memory, so a server crash can lose equipment in play.

## Open design questions

- How does capture progress work if several factions are present at the center?
- How do spawn assignments and attack eligibility change when ownership changes during a fight?
- How should the arena assign edge spawn points when many factions enter?
- How should resources work in a later version?
- Could factions start with a king and pass the title to a successor when the king dies? How would succession work?

## Planned technology stack

| Area | Tools |
| --- | --- |
| Language and workspace | TypeScript, npm workspaces |
| Browser interface and world map | React, Vite |
| Battle rendering and input | Three.js |
| HTTP API | Node.js (active LTS), Express |
| Real-time multiplayer | Colyseus over WebSockets |
| Persistence and migrations | PostgreSQL, Prisma |
| Map authoring | Tiled Map Editor |
| Testing | Vitest, Playwright, Colyseus load-testing tools |
| Formatting and linting | Prettier, ESLint |
| Local infrastructure and initial deployment | Docker, Docker Compose |

## Architecture

The planned monorepo has three workspaces.

- **`client/`** contains the React world map, faction tools, and history book, plus the Three.js battle client.
- **`server/`** hosts a Colyseus world room and one arena room per active territory in one Node.js service. The server runs the authoritative arena simulation and serves Express routes as HTTP endpoints are needed.
- **`shared/`** contains TypeScript types and protocol contracts used by both sides.

PostgreSQL stores faction data, current territory ownership, capture results, and daily map snapshots. Active arena state stays in memory. Recording a capture and changing ownership happen in one transaction that can be safely retried.

The initial deployment targets a single VPS with Docker Compose. Redis is reserved for coordinating rooms across processes or hosts if needed. Google AdSense or H5 Games Ads may be considered once the core game is playable, subject to approval.

## Visual direction

Faction flags use pixel art. The v0.4 battlefield uses simple low-poly 3D geometry and faction-colored soldiers.

## Development workflow

Use Node.js 22.18 or later. Run `npm ci` from the repository root, then launch both the server and client with `./scripts/launch-app.sh` or `npm run dev`. Open the local URL printed by Vite to join the world room. Press Ctrl+C to stop both services.

See [Codex skills](docs/codex-skills.md) for the project’s shared agent tooling.

The [v0.1 plan](docs/versions/v0.1.md) covers the first playable local version. The [v0.2 plan](docs/versions/v0.2.md) covers the generated world map, player entry, and larger arena. The [v0.3 plan](docs/versions/v0.3.md) covers curved province borders, faction flags, and province-shaped battles.

## Project status

The [v0.4 plan](docs/versions/v0.4.md) covers the completed world-map rework and the transition to top-down 3D medieval battles on province-shaped battlefields.

The local scaffold includes a React client and a Colyseus world room.
