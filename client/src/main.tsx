import { Client, ErrorCode, type Room, type SeatReservation } from "@colyseus/sdk";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ArenaState } from "../../shared/src/arena-schema";
import { canAttackTerritory } from "../../shared/src/attack-eligibility";
import type { ArenaEntryResult, TerritoryActivity } from "../../shared/src/challenges.ts";
import { editableFactionFlag, factionFlag, type FactionFlag as FlagColors, type FactionResult, type Faction } from "../../shared/src/factions";
import { worldMap } from "../../shared/src/world-map";
import { battleFlagPosition, battleFlagSize, groupBattleFlags } from "./battle-flag-position";
import { MapLabels } from "./MapLabels";
import { factionMapLabels } from "./faction-map-labels";
import { ColorPicker } from "./ColorPicker";
import { FactionFlag } from "./FactionFlag";
import { FlagEditor } from "./FlagEditor";
import { InventoryPanel } from "./InventoryPanel";
import type { Inventory } from "../../shared/src/gear";
import { ArenaMinimap } from "./ArenaMinimap";
import "./world.css";

const client = new Client(import.meta.env.VITE_GAME_SERVER_URL ?? "http://127.0.0.1:2567");
const ArenaView = lazy(() => import("./ArenaView"));
const defaultFactionColor = "#369b72";
const visibleBorders = worldMap.borderPaths.filter(({ kind }) => kind !== "map-edge");
const provinceLabels = worldMap.territories.map(({ id, name, labelAnchor, labelFontSize }) => ({
  id, name, anchor: [labelAnchor[0], labelAnchor[1]] as const, fontSize: labelFontSize, outlineIds: [id],
}));
type Province = (typeof worldMap.territories)[number];

function App() {
  const [inventory, setInventory] = useState<Inventory>();
  const [joinRequest, setJoinRequest] = useState<{ username?: string; inventoryKey: string } | null>(null);
  const [joinError, setJoinError] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [room, setRoom] = useState<Room | null>(null);
  const [factions, setFactions] = useState<Faction[]>([]);
  const [founded, setFounded] = useState<Faction | null>(null);
  const [factionColor, setFactionColor] = useState(defaultFactionColor);
  const [paintedCells, setPaintedCells] = useState<Partial<Record<number, string>>>({});
  const [editedFlag, setEditedFlag] = useState<FlagColors | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [arena, setArena] = useState<{ room: Room<unknown, ArenaState>; province: Province; sideName: string } | null>(null);
  const [activity, setActivity] = useState<TerritoryActivity | null>(null);
  const [territoryId, setTerritoryId] = useState("");
  const [provinceError, setProvinceError] = useState("");
  const [mapWidth, setMapWidth] = useState(0);
  const [openFlagGroup, setOpenFlagGroup] = useState("");
  const [factionOpen, setFactionOpen] = useState(false);
  const mapStage = useRef<HTMLDivElement>(null);
  const provincePanel = useRef<HTMLElement>(null);
  const pendingEntry = useRef<symbol | null>(null);
  const owners = activity?.owners;
  const factionLabels = useMemo(() => factionMapLabels(owners ?? {}, factions), [owners, factions]);

  useEffect(() => {
    if (!joinRequest) return;
    let active = true;
    const connection = client.joinOrCreate("world", joinRequest);

    void connection.then(
      (room) => {
        if (!active) return;
        room.onMessage("inventory", (next: Inventory) => { if (active) setInventory(next); });
        room.onMessage("displayName", (displayName: string) => {
          if (!active) return;
          setDisplayName(displayName);
          setRoom(room);
        });
        room.onMessage("factions", (factions: Faction[]) => {
          if (active) setFactions(factions);
        });
        room.onMessage("territoryActivity", (snapshot: TerritoryActivity) => {
          if (!active) return;
          setActivity(snapshot);
        });
        room.onLeave(() => {
          if (!active) return;
          setInventory(undefined);
          setRoom(null);
          setArena(null);
          setFactions([]);
          setFounded(null);
          setFactionColor(defaultFactionColor);
          setFactionOpen(false);
          setPaintedCells({});
          setEditedFlag(null);
          setActivity(null);
          setTerritoryId("");
          pendingEntry.current = null;
          setIsSubmitting(false);
          setProvinceError("");
          setError("");
          setJoinError("Disconnected from the world. Join again to continue.");
          setJoinRequest(null);
        });
      },
      (error: unknown) => {
        if (!active) return;
        const invalidName = error instanceof Error && "code" in error && error.code === ErrorCode.AUTH_FAILED;
        setJoinError(invalidName ? error.message : "Could not connect to the world. Try again.");
        setJoinRequest(null);
      },
    );

    return () => {
      active = false;
      void connection.then((room) => room.leave()).catch(() => {});
    };
  }, [joinRequest]);

  useEffect(() => {
    if (!arena) return;
    return () => {
      void arena.room.leave().catch(() => {});
    };
  }, [arena]);

  useEffect(() => {
    const stage = mapStage.current;
    if (!stage) return;
    const observer = new ResizeObserver(([entry]) => setMapWidth(entry.contentRect.width));
    observer.observe(stage);
    return () => observer.disconnect();
  }, [room, arena]);

  const territory = worldMap.territories.find(({ id }) => id === territoryId);
  useEffect(() => {
    const stage = mapStage.current;
    const panel = provincePanel.current;
    const shape = territoryId ? stage?.querySelector<SVGPathElement>(`#${CSS.escape(territoryId)}`) : null;
    if (!stage || !panel || !shape) return;

    function position() {
      if (!stage || !panel || !shape) return;
      const map = stage.getBoundingClientRect();
      const province = shape.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      panel.style.left = `${Math.max(8, province.left - map.left - bounds.width - 8)}px`;
      panel.style.top = `${Math.max(8, Math.min(map.height - bounds.height - 8,
        (province.top + province.bottom) / 2 - map.top - bounds.height / 2))}px`;
    }

    position();
    const observer = new ResizeObserver(position);
    observer.observe(stage);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [territoryId, arena]);

  const ownAction = territory && getOwnBattleAction(territory);
  const canAttack = ownAction === "attack";
  const creationFlag = factionFlag().map((color, index) => paintedCells[index] ?? color);

  function getOwnBattleAction(province: Province): "join" | "attack" | undefined {
    if (!founded || !activity) return;
    if (activity.owners[province.id] === founded.id || activity.challenges.some(({ territoryId, challengerFactionId }) =>
      territoryId === province.id && challengerFactionId === founded.id)) return "join";
    if (canAttackTerritory(founded.id, province, new Map(Object.entries(activity.owners)))) return "attack";
  }

  function selectProvince(id: string) {
    if (isSubmitting) return;
    setTerritoryId(id);
    setOpenFlagGroup("");
    setProvinceError("");
  }

  function doubleClickProvince(province: Province) {
    const action = getOwnBattleAction(province);
    if (!founded || !action || isSubmitting || pendingEntry.current) return;
    selectProvince(province.id);
    void actOnTerritory(action === "attack" ? "attack" : founded, province);
  }

  function joinWorld(username?: string) {
    if (joinRequest) return;
    setJoinError("");
    try {
      const inventoryKey = localStorage.getItem("territories.inventory") ?? crypto.randomUUID();
      localStorage.setItem("territories.inventory", inventoryKey);
      setJoinRequest({ username, inventoryKey });
    } catch {
      setJoinError("Enable site storage to save and access your inventory.");
    }
  }

  function joinWithUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = new FormData(event.currentTarget).get("username");
    if (typeof username === "string") joinWorld(username);
  }

  async function createFaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room || isSubmitting || founded) return;

    const form = new FormData(event.currentTarget);
    setIsSubmitting(true);
    setError("");
    try {
      const result: FactionResult = await room.request("createFaction", {
        name: form.get("name"),
        color: form.get("color"),
        ...(Object.keys(paintedCells).length > 0 ? { flag: creationFlag } : {}),
      });
      if (result.ok) setFounded(result.faction);
      else setError(result.error);
    } catch {
      setError("Could not confirm faction creation. Try again if you’re still connected.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function saveFlag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room || !founded || !editedFlag || isSubmitting) return;
    setIsSubmitting(true);
    setError("");
    try {
      const result: FactionResult = await room.request("updateFactionFlag", {
        factionId: founded.id, flag: editedFlag, color: factionColor,
      });
      if (result.ok) {
        setFounded(result.faction);
        setEditedFlag(null);
      } else setError(result.error);
    } catch {
      setError("Could not save the faction. Try again if you’re still connected.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function actOnTerritory(action: "attack" | Faction, province = territory) {
    if (!room || !province || isSubmitting || pendingEntry.current) return;
    const side = action === "attack" ? founded : action;
    if (!side || (action === "attack" && getOwnBattleAction(province) !== "attack")) return;

    const entry = Symbol();
    pendingEntry.current = entry;
    setIsSubmitting(true);
    setProvinceError("");
    try {
      const result: ArenaEntryResult<SeatReservation> = action === "attack"
        ? await room.request("declareAndEnter", province.id)
        : await room.request("enterArena", { territoryId: province.id, factionId: side.id });
      if (pendingEntry.current !== entry) return;
      if (!result.ok) {
        setProvinceError(result.error);
        return;
      }
      const arenaRoom = await client.consumeSeatReservation(result.reservation, ArenaState);
      if (pendingEntry.current !== entry) {
        await arenaRoom.leave();
        return;
      }
      arenaRoom.onLeave(() => setArena((current) => current?.room === arenaRoom ? null : current));
      setArena({ room: arenaRoom, province, sideName: side.name });
    } catch {
      if (pendingEntry.current === entry) setProvinceError("Could not enter the arena. Try again from this province.");
    } finally {
      if (pendingEntry.current === entry) {
        pendingEntry.current = null;
        setIsSubmitting(false);
      }
    }
  }

  if (!room) {
    return (
      <main className="entry">
        <h1>Territories Game</h1>
        <div className="entry-options">
          <form onSubmit={joinWithUsername}>
            <fieldset disabled={Boolean(joinRequest)}>
              <label>
                Choose a username
                <input name="username" autoComplete="nickname" autoCapitalize="none" required />
              </label>
              <button type="submit">Join with username</button>
            </fieldset>
          </form>
          <button className="guest-button" type="button" disabled={Boolean(joinRequest)} onClick={() => joinWorld()}>
            Play as guest
          </button>
        </div>
        {joinRequest && <p role="status">Connecting to the world…</p>}
        {joinError && <p role="alert">{joinError}</p>}
      </main>
    );
  }

  async function exitBattle() {
    if (!arena || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const safe = await arena.room.request("exit", false);
      if (!safe) {
        if (!window.confirm("Leaving here drops all your gear. Leave anyway?")) return;
        await arena.room.request("exit", true);
      }
      setArena(null);
    } catch {
      setProvinceError("Could not confirm your exit. Try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (arena) {
    return (
      <main className="world-screen">
        <section className="battle" aria-label="Battle">
          <Suspense fallback={<p role="status">Loading battlefield…</p>}>
            <ArenaView room={arena.room} factions={factions} provinceId={arena.province.id} />
          </Suspense>
          <div className="battle-map">
            <ArenaMinimap key={arena.room.sessionId} room={arena.room} provinceId={arena.province.id} />
            <strong>{arena.province.name}</strong>
            <span>{arena.sideName}</span>
          </div>
          <div className="battle-menu">
            <details>
              <summary>Controls</summary>
              <p>WASD to move, mouse to aim. Left click uses your right hand. Right click uses your left. Hold and release to strike. Hold a shield to block frontal hits at half speed. Spears jab only. With a sword, turn against the desired swing until the arrow turns gold.</p>
              <p>Click nearby gear or press E to pick up. Q swaps weapons. Click a held item to drop it. Exit at the edge or your flag to keep gear.</p>
            </details>
            <button type="button" disabled={isSubmitting} onClick={() => void exitBattle()}>Return to world map</button>
            {provinceError && <p role="alert">{provinceError}</p>}
          </div>
        </section>
      </main>
    );
  }

  const factionsById = new Map(factions.map((faction) => [faction.id, faction]));
  const territories = worldMap.territories.map((territory) => ({
    ...territory,
    owner: factionsById.get(activity?.owners[territory.id] ?? ""),
    challenges: activity?.challenges.filter(({ territoryId }) => territoryId === territory.id) ?? [],
  }));
  const selectedProvince = territories.find(({ id }) => id === territoryId);
  const selectedOwner = owners?.[territoryId];
  const solidBorders: string[] = [];
  const dottedBorders: string[] = [];
  for (const { kind, territoryIds: [first, second], path } of visibleBorders) {
    const owner = owners?.[first];
    (kind === "shared" && owner && owner === owners?.[second] ? dottedBorders : solidBorders).push(path);
  }

  const attackers = (selectedProvince?.challenges ?? []).flatMap(({ challengerFactionId }) => {
    const faction = factionsById.get(challengerFactionId);
    return faction ? [faction] : [];
  });
  const contested = Boolean(selectedProvince?.challenges.length);

  const battleFlags = selectedProvince && contested ? [
    ...selectedProvince.challenges.flatMap((challenge, index, all) => {
      const faction = factionsById.get(challenge.challengerFactionId);
      return faction ? [{ faction, defender: false, ...battleFlagPosition(selectedProvince, challenge, index, all.length) }] : [];
    }),
    ...(selectedProvince.owner ? [{ faction: selectedProvince.owner, defender: true, ...battleFlagPosition(selectedProvince) }] : []),
  ] : [];

  const markers = mapWidth >= battleFlagSize ? groupBattleFlags(battleFlags, mapWidth).map(marker => ({
    ...marker, id: marker.flags.map(({ faction }) => faction.id).sort().join(","),
  })) : [];
  const activeGroup = markers.find(({ id, flags }) => id === openFlagGroup && flags.length > 1);
  const sideCount = (factionId: string) => activity?.sideCounts[territoryId]?.[factionId] ?? 0;

  function renderSide(faction: Faction) {
    return (
      <div className="province-side">
        <button className="faction-display" type="button" aria-label={`Join ${faction.name}, ${sideCount(faction.id)} players`}
          disabled={isSubmitting} onClick={() => void actOnTerritory(faction)}>
          <FactionFlag faction={faction} />{faction.name}
          <span className="side-count">{sideCount(faction.id)}</span>
        </button>
      </div>
    );
  }

  return (
    <main className="world-screen">
      <section className="world" data-world-map aria-label="World map">
        <div className="world-map-stage" ref={mapStage}>
          <svg
            className="map"
            viewBox={`0 0 ${worldMap.width} ${worldMap.height}`}
            role="group"
            aria-label="Select a province"
            onClick={event => { if (event.target === event.currentTarget) selectProvince(""); }}
          >
            {territories.map(({ owner, challenges, ...province }) => (
              <path
                key={province.id}
                id={province.id}
                className="territory-shape"
                d={province.path}
                fillRule="evenodd"
                style={{ fill: owner?.color }}
                role="button"
                tabIndex={0}
                aria-label={`${province.name}, ${owner ? `owned by ${owner.name}` : "unclaimed"}${challenges.length ? ", contested" : ""}`}
                aria-pressed={province.id === territoryId}
                onClick={() => selectProvince(province.id)}
                onDoubleClick={() => doubleClickProvince(province)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  selectProvince(province.id);
                }}
              />
            ))}
            <defs>
              <clipPath id="province-land-clip">
                {territories.map(({ id, path }) => <path key={id} d={path} clipRule="evenodd" />)}
              </clipPath>
              <filter id="contested-province-blur" filterUnits="userSpaceOnUse"
                x={-6} y={-6} width={worldMap.width + 12} height={worldMap.height + 12}>
                <feGaussianBlur stdDeviation="1.15" />
              </filter>
            </defs>
            <g className="map-relief" clipPath="url(#province-land-clip)" aria-hidden="true">
              {worldMap.reliefPaths.map((path, index) => (
                <path key={index} d={path} fillRule="evenodd" opacity={0.12} />
              ))}
            </g>
            <g className="contested-glow" aria-hidden="true">
              {territories.filter(({ challenges }) => challenges.length > 0).map(({ id, path }) => (
                <path key={id} d={path} filter="url(#contested-province-blur)" />
              ))}
            </g>
            <g className="map-borders" aria-hidden="true">
              <path className="map-border-halo" d={solidBorders.join("")} />
              <path d={solidBorders.join("")} />
              <path className="map-border-halo map-border-dotted-halo" d={dottedBorders.join("")} />
              <path className="map-border-dotted" d={dottedBorders.join("")} />
            </g>
            <MapLabels labels={factionLabels} opacity={({ factionId }) => factionId === selectedOwner ? 0 : 1} />
            <MapLabels labels={provinceLabels} opacity={({ id }) => {
              const owner = owners?.[id];
              return !owner || owner === selectedOwner ? 1 : 0;
            }} />
          </svg>
          {markers.map(({ id, flags, x, y }) => {
            const [{ faction }] = flags;
            const grouped = flags.length > 1;
            return (
              <button key={id} className="map-battle-flag" type="button" style={{ left: x, top: y }}
                aria-label={grouped ? `Show ${flags.length} overlapping factions`
                  : `Join ${faction.name} from the map, ${sideCount(faction.id)} players`}
                aria-expanded={grouped ? id === openFlagGroup : undefined}
                disabled={isSubmitting}
                onClick={() => grouped ? setOpenFlagGroup(id === openFlagGroup ? "" : id) : void actOnTerritory(faction)}>
                {grouped ? "•••" : <>
                  <FactionFlag faction={faction} />
                  <span className="map-side-count">{sideCount(faction.id)}</span>
                </>}
              </button>
            );
          })}
          {activeGroup && (
            <dialog ref={dialog => { if (dialog && !dialog.open) dialog.showModal(); }}
              className="world-overlay flag-overflow" aria-labelledby="flag-overflow-heading"
              onCancel={event => { event.preventDefault(); setOpenFlagGroup(""); }}>
              <div className="province-heading">
                <h2 id="flag-overflow-heading">Attacking factions</h2>
                <button type="button" onClick={() => setOpenFlagGroup("")}>Close</button>
              </div>
              <ul className="overlay-content province-challenges">
                {activeGroup.flags.map(({ faction }) => <li key={faction.id}>{renderSide(faction)}</li>)}
              </ul>
            </dialog>
          )}
        </div>
        <div className="world-side world-side-left">
          <header className="world-identity">
            <h1>Territories Game</h1>
            <p role="status">Connected to the world as {displayName}.</p>
          </header>
        </div>
          {selectedProvince && (
            <section ref={provincePanel} className="world-overlay province-panel" aria-labelledby="province-heading">
              <div className="province-heading">
                <h2 id="province-heading">{selectedProvince.name}</h2>
                <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => selectProvince("")}>
                  Close
                </button>
              </div>
              <div className="overlay-content">
                <p>{contested ? "Contested" : "No active contest"}</p>
                <h3 className="province-side-heading">Defender</h3>
                {selectedProvince.owner ? renderSide(selectedProvince.owner) : <p>Unclaimed</p>}
                {contested && (
                  <>
                    <h3 className="province-side-heading">Attackers</h3>
                    <ul className="province-challenges">
                      {attackers.map(faction => <li key={faction.id}>{renderSide(faction)}</li>)}
                    </ul>
                  </>
                )}
                <div className="province-actions">
                  {canAttack && (
                    <button type="button" disabled={isSubmitting} onClick={() => void actOnTerritory("attack")}>Declare attack</button>
                  )}
                  {activity && !contested && !ownAction && (
                    <p>{founded ? "Your faction can only attack neighboring provinces." : "Found a faction to declare an attack."}</p>
                  )}
                </div>
                {provinceError && <p role="alert">{provinceError}</p>}
              </div>
            </section>
          )}
        <div className="world-side world-side-right">
          {inventory && <InventoryPanel inventory={inventory} room={room} />}
          <button className="faction-toggle" type="button" aria-expanded={factionOpen} aria-controls="faction-panel"
            onClick={() => setFactionOpen(open => !open)}>Faction</button>
          <section id="faction-panel" className="world-overlay" aria-labelledby="faction-heading" hidden={!factionOpen}>
            <h2 id="faction-heading" className="faction-heading">Faction</h2>
            <div className="overlay-content">
              {founded ? (
                <div className="faction-profile">
                  <FactionFlag faction={founded} />
                  <strong>{founded.name}</strong>
                  <span className="faction-color">
                    <span className="swatch" style={{ backgroundColor: founded.color }} aria-hidden="true" />
                    {founded.color}
                  </span>
                  {editedFlag ? (
                    <form onSubmit={saveFlag}>
                      <fieldset disabled={isSubmitting}>
                        <ColorPicker label="Faction color" color={factionColor} onChange={setFactionColor} />
                        <FlagEditor flag={editedFlag} onPaint={(index, color) =>
                          setEditedFlag(flag => flag?.map((cell, pixel) => pixel === index ? color : cell) ?? null)} />
                        <button type="submit">Save faction</button>
                        <button type="button" onClick={() => { setEditedFlag(null); setError(""); }}>Cancel</button>
                      </fieldset>
                    </form>
                  ) : (
                    <button type="button" disabled={isSubmitting} onClick={() => {
                      setFactionColor(founded.color);
                      setEditedFlag(editableFactionFlag(founded));
                    }}>Edit faction</button>
                  )}
                </div>
              ) : (
                <form onSubmit={createFaction}>
                  <fieldset disabled={!room || isSubmitting}>
                    <label>
                      Faction name
                      <input name="name" required maxLength={40} />
                    </label>
                    <ColorPicker label="Faction color" name="color" color={factionColor} onChange={setFactionColor} />
                    <FlagEditor flag={creationFlag} onPaint={(index, color) =>
                      setPaintedCells(cells => ({ ...cells, [index]: color }))} />
                    <button type="submit">{isSubmitting ? "Creating…" : "Create faction"}</button>
                  </fieldset>
                </form>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}

const container = document.getElementById("root");
if (!container) throw new Error("Missing React root.");
createRoot(container).render(<App />);
