import { describe, expect, it } from "vitest";
import { ArenaPlayback, sampleArenaFrame, type ArenaFrame } from "./ArenaPlayback";

const frame = (simulationTick: number, x: number): ArenaFrame => ({
  simulationTick, x, y: 0, aim: 0, attack: "", attackTick: 0,
});

describe("arena playback", () => {
  it("keeps moving between confirmed snapshots even when packet arrivals are uneven", () => {
    const playback = new ArenaPlayback();
    const frames = [frame(0, 0), frame(1, 5), frame(2, 10)];
    let latestTick = 2;
    const positions = [3, 3, 5, 5, 6, 6].map(tick => {
      if (tick > latestTick) {
        latestTick = tick;
        frames.push(frame(tick, tick * 5));
      }
      return sampleArenaFrame(frames, playback.advance(latestTick, 16)).x;
    });
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i] - positions[i - 1]).toBeGreaterThan(2);
      expect(positions[i] - positions[i - 1]).toBeLessThan(3);
    }
  });

  it("stops at the newest confirmed pose when the connection stalls", () => {
    const playback = new ArenaPlayback();
    playback.advance(10, 0);
    expect(playback.advance(10, 200)).toBe(10);
    expect(sampleArenaFrame([frame(9, 20), frame(10, 25)], 11).x).toBe(25);
  });

  it("eases playback speed when multiple snapshots arrive together", () => {
    const playback = new ArenaPlayback();
    playback.advance(10, 0);
    const before = playback.advance(10, 16);
    const after = playback.advance(13, 16);
    expect(after - before).toBeCloseTo(0.48, 2);
  });

  it("interpolates across the angle seam and switches attacks at the confirmed tick", () => {
    const frames = [
      { ...frame(1, 0), aim: 3.1 },
      { ...frame(3, 10), aim: -3.1, attack: "left" },
    ];
    expect(sampleArenaFrame(frames, 2)).toMatchObject({ x: 5, aim: Math.PI, attack: "" });
    expect(sampleArenaFrame(frames, 3).attack).toBe("left");
  });
});
