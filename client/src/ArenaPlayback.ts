import { angleDelta, arenaTickRate, type Pose } from "../../shared/src/arena";

const bufferTicks = 2;
const ticksPerMs = arenaTickRate / 1000;

export class ArenaPlayback {
  private tick?: number;
  private pace = 1;

  advance(latestTick: number, elapsedMs: number) {
    const bufferedTick = latestTick - bufferTicks;
    // Recover from a suspended tab without replaying the old movement.
    if (this.tick === undefined || bufferedTick - this.tick > arenaTickRate) {
      this.tick = bufferedTick;
      this.pace = 1;
    } else {
      const drift = bufferedTick - this.tick;
      const targetPace = Math.max(0.9, Math.min(1.1, 1 + drift * 0.04));
      // A packet can change the buffer depth instantly. Ease the correction across several frames.
      this.pace += (targetPace - this.pace) * (1 - Math.exp(-elapsedMs / 180));
      this.tick = Math.min(latestTick, this.tick + elapsedMs * ticksPerMs * this.pace);
    }
    return this.tick;
  }
}

export type ArenaFrame = Pose & { simulationTick: number; attack: string; attackTick: number; attackHand?: number; cover?: number };

export function sampleArenaFrame(frames: readonly ArenaFrame[], tick: number): ArenaFrame {
  let index = frames.length - 1;
  while (index > 0 && frames[index].simulationTick > tick) index--;
  const from = frames[index];
  const to = frames[index + 1];
  if (!to || tick <= from.simulationTick) return from;
  const blend = (tick - from.simulationTick) / (to.simulationTick - from.simulationTick);
  return {
    x: from.x + (to.x - from.x) * blend,
    y: from.y + (to.y - from.y) * blend,
    aim: from.aim + angleDelta(from.aim, to.aim) * blend,
    simulationTick: tick,
    attack: from.attack,
    attackHand: from.attackHand,
    cover: from.cover,
    attackTick: from.attack === to.attack
      ? from.attackTick + (to.attackTick - from.attackTick) * blend
      : from.attackTick,
  };
}
