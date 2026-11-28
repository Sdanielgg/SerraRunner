import { vehicleList, vehicles, type VehicleId } from './vehicles';
import type { Gearing } from './physics';
import type { RoomSnapshot } from './network-types';

export type EngineVoice = { id: string; vehicleId: VehicleId; speed: number; gearing: Gearing; accelerating: boolean; braking: boolean; reverse?: boolean; distance: number; own: boolean; gear?: number; shiftGain?: number };
export type EngineAudioFrame = { active: boolean; voices: EngineVoice[] };
export const ENGINE_FADE_SECONDS = 0.25;
export const ENGINE_TICK_MS = 40;
export type EngineSource = number | { uri: string };
type EngineLayers<T> = { coast: T; power?: T };
export type EngineBank<T = EngineSource> = Record<VehicleId, EngineLayers<T>>;
export type EnginePlayer = {
  loop: boolean; shouldCorrectPitch: boolean; volume: number; playing: boolean; isLoaded: boolean;
  play(): void; pause(): void; deactivate?(): void; replace(source: EngineSource): void; setPlaybackRate(rate: number): void;
};

export async function loadEngineBank(modules: EngineBank<number>, load: (moduleId: number) => Promise<EngineSource>): Promise<EngineBank> {
  const cache = new Map<number, Promise<EngineSource>>();
  function resolve(id: number) {
    const existing = cache.get(id);
    if (existing) return existing;
    const source = load(id);
    cache.set(id, source);
    return source;
  }
  const entries = await Promise.all(vehicleList.map(async ({ id }) => {
    const { coast, power } = modules[id];
    const [coastSource, powerSource] = await Promise.all([resolve(coast), power === undefined ? undefined : resolve(power)]);
    return [id, { coast: coastSource, power: powerSource }] as const;
  }));
  return Object.fromEntries(entries) as EngineBank;
}

// Boundaries are fractions of the range's road speed. Separate lower thresholds
// prevent gear hunting when the vehicle turns or briefly loses speed on a hill.
const ranges = {
  high: { up: [0.45, 0.73, 0.91], down: [0.27, 0.51, 0.69], redline: [0.49, 0.80, 1.01, 1.30] },
  low: { up: [0.68], down: [0.38], redline: [0.70, 1.35] },
};
const reverseGear = -1;
export type TransmissionState = { range: Gearing | null; gear: number; previousSpeed: number; drivenSeconds: number; requestSeconds: number; shiftRemaining: number; requestedGear: number };
const minUpshiftSeconds = 0.8;
const shiftDuration = 0.32;
function shiftGain(remaining: number) {
  if (remaining <= 0) return 1;
  const elapsed = shiftDuration - remaining;
  if (elapsed < 0.10) return 1 - 0.6 * elapsed / 0.10;
  const recovery = Math.max(0, (elapsed - 0.20) / (shiftDuration - 0.20));
  return 0.4 + 0.6 * recovery * recovery * (3 - 2 * recovery);
}
function roadSpeedFraction(voice: EngineVoice) {
  const limit = vehicles[voice.vehicleId][voice.gearing].forwardLimit * 3.6;
  return Math.max(0, voice.speed) / limit;
}
export function automaticGear(voice: EngineVoice, previous = 0) {
  if (voice.reverse) return reverseGear;
  if (previous === reverseGear) return 0;
  const { up, down } = ranges[voice.gearing];
  const speed = roadSpeedFraction(voice);
  if (previous < up.length && voice.accelerating && !voice.braking && speed >= up[previous]) return previous + 1;
  if (previous > 0 && speed < down[previous - 1]) return previous - 1;
  return previous;
}
function initialGear(voice: EngineVoice) {
  if (voice.reverse) return reverseGear;
  const speed = roadSpeedFraction(voice);
  const { up } = ranges[voice.gearing];
  const index = up.findIndex(boundary => speed < boundary);
  return index === -1 ? up.length : index;
}

export function createEngineTransmission() {
  let range: Gearing | null = null;
  let gear = 0, previousSpeed = 0, drivenSeconds = 0, requestSeconds = 0, shiftRemaining = 0;
  let requestedGear = 0;
  function engage(next: number) {
    gear = next; requestedGear = next; drivenSeconds = 0; requestSeconds = 0; shiftRemaining = 0;
  }
  return {
    get gear() { return gear; },
    get shifting() { return shiftRemaining > 0; },
    get gain() { return shiftGain(shiftRemaining); },
    getState() { return { range, gear, previousSpeed, drivenSeconds, requestSeconds, shiftRemaining, requestedGear }; },
    restore(state: TransmissionState) {
      ({ range, gear, previousSpeed, drivenSeconds, requestSeconds, shiftRemaining, requestedGear } = state);
    },
    reset() { range = null; engage(0); },
    update(voice: EngineVoice, dt: number) {
      const limit = vehicles[voice.vehicleId][voice.gearing].forwardLimit * 3.6;
      const jumped = Math.abs(voice.speed - previousSpeed) > limit * 0.30;
      previousSpeed = voice.speed;
      // Bind a newly audible car or a corrected network position directly to
      // its road speed. Never play a backlog of missed changes at steady speed.
      if (range !== voice.gearing || (jumped && Math.abs(initialGear(voice) - gear) > 1)) {
        range = voice.gearing; engage(initialGear(voice)); return;
      }
      if (voice.reverse || gear === reverseGear || voice.speed < 1) {
        engage(voice.reverse ? reverseGear : 0); return;
      }
      if (voice.accelerating && !voice.braking) drivenSeconds += dt;
      const next = automaticGear(voice, gear);
      if (next !== requestedGear) { requestedGear = next; requestSeconds = 0; }
      if (next !== gear) requestSeconds += dt;
      if (next > gear && drivenSeconds >= minUpshiftSeconds && requestSeconds >= 0.16 && shiftRemaining <= 0) {
        engage(next); shiftRemaining = shiftDuration;
      } else if (next < gear && requestSeconds >= 0.35 && shiftRemaining <= 0) {
        engage(next); shiftRemaining = shiftDuration;
      }
      shiftRemaining = Math.max(0, shiftRemaining - dt);
    },
  };
}

export function engineParameters(voice: EngineVoice, gear = initialGear(voice)) {
  const range = vehicles[voice.vehicleId][voice.gearing];
  const reversing = voice.reverse || gear === reverseGear;
  const revs = reversing
    ? Math.min(1, Math.max(0, voice.speed) / (range.reverseLimit * 3.6))
    : Math.min(1, roadSpeedFraction(voice) / ranges[voice.gearing].redline[gear]);
  const onThrottle = voice.accelerating && !voice.braking;
  const attenuation = voice.own ? 1 : voice.distance >= 60 ? 0 : 1 / (1 + (Math.max(0, voice.distance) / 12) ** 2);
  return {
    revs,
    rate: 0.60 + revs * (reversing ? 0.32 : 0.84) + (onThrottle ? 0.065 : 0),
    volume: (voice.own ? 1 : 0.18) * (onThrottle ? 0.66 + 0.34 * revs : 0.27 + 0.22 * revs) * (reversing ? 0.72 : 1) * attenuation,
  };
}

export function nearbyEngines(snapshot: RoomSnapshot, sessionId: string): EngineVoice[] {
  const own = snapshot.players.find(player => player.id === sessionId);
  if (!own) return [];
  return snapshot.players.filter(player => player.id !== sessionId).map(player => ({
    id: player.id, vehicleId: player.vehicleId, speed: Math.abs(player.longitudinalSpeed ?? player.speed), gearing: player.gearing,
    accelerating: player.throttle ?? (player.speed > 2), braking: false, reverse: player.reverse, own: false, gear: player.gear, shiftGain: player.shiftGain,
    distance: Math.hypot(player.body.position.x - own.body.position.x, player.body.position.y - own.body.position.y, player.body.position.z - own.body.position.z),
  })).filter(voice => voice.distance < 60).sort((a, b) => a.distance - b.distance).slice(0, 3);
}

function engineLayer(player: EnginePlayer) {
  let bound = false;
  let started = false;
  let appliedRate: number | null = null;
  let appliedVolume = -1;
  let level = 0;
  function applyGain(gain: number) {
    const next = level * gain;
    if (Math.abs(next - appliedVolume) > 0.0005 || (next === 0 && appliedVolume !== 0)) {
      player.volume = next;
      appliedVolume = next;
    }
  }
  function stop() {
    level = 0;
    if (started) { applyGain(0); player.pause(); }
    started = false;
  }
  return {
    get ready() { return bound && player.isLoaded; },
    bind(source?: EngineSource) {
      stop();
      bound = source !== undefined;
      appliedVolume = -1; appliedRate = null;
      if (source !== undefined) {
        player.loop = false;
        player.replace(source);
        player.shouldCorrectPitch = false;
      }
    },
    mix(rate: number, volume: number, gain: number) {
      level = volume;
      if (!bound || !player.isLoaded) return;
      // Set varispeed before iOS queues the next loop item. Native rate setters
      // reconfigure the processor, so skip imperceptible changes at steady speed.
      if (appliedRate === null || Math.abs(rate - appliedRate) >= 0.018) {
        const first = appliedRate === null;
        player.setPlaybackRate(rate); appliedRate = rate;
        if (first) player.loop = true;
      }
      applyGain(gain);
      if (!started) { player.play(); started = true; }
    },
    fade(gain: number) { if (started) applyGain(gain); },
    deactivate() {
      if (player.deactivate) { player.deactivate(); level = 0; started = false; appliedVolume = -1; }
      else stop();
    },
    stop,
  };
}

export function createEngineMixer(players: EngineLayers<EnginePlayer>[], initialSources: EngineBank | null, engineVolume: number) {
  const master = Math.max(0, Math.min(1, engineVolume));
  const slots = players.map(({ coast, power }) => ({
    coast: engineLayer(coast), power: power && engineLayer(power),
    voiceId: null as string | null, vehicleId: null as VehicleId | null,
    pedalGain: 0,
    volume: 0, rate: null as number | null, transmission: createEngineTransmission(),
  }));
  let sources = initialSources;
  let frame: EngineAudioFrame = { active: false, voices: [] };
  let muted = false; let unlocked = false;
  let fadeGain = 0;
  function stopSlot(slot: typeof slots[number], discard = false) {
    if (discard) { slot.coast.deactivate(); slot.power?.deactivate(); }
    else { slot.coast.stop(); slot.power?.stop(); }
    slot.pedalGain = 0;
    slot.volume = 0; slot.rate = null; slot.transmission.reset();
  }
  function stop() {
    slots.forEach(slot => stopSlot(slot));
  }
  function tick(deltaSeconds = ENGINE_TICK_MS / 1000) {
    const dt = Math.max(0, Math.min(0.25, deltaSeconds));
    const audible = !muted && unlocked && frame.active && sources !== null;
    const step = dt / ENGINE_FADE_SECONDS;
    fadeGain = audible ? Math.min(1, fadeGain + step) : Math.max(0, fadeGain - step);
    if (fadeGain < 0.0001) fadeGain = 0;
    if (!audible) {
      // Keep playing while the gain falls. Pause only after the fade finishes;
      // reversing a fade never restarts the source or resets its volume to zero.
      slots.forEach(slot => { slot.coast.fade(fadeGain); slot.power?.fade(fadeGain); });
      if (fadeGain === 0) stop();
      return;
    }
    const volumeBlend = 1 - Math.pow(0.65, dt / 0.08);
    const rateBlend = 1 - Math.exp(-dt / 0.26);
    for (const slot of slots) {
      if (slot.voiceId !== null && !frame.voices.some(voice => voice.id === slot.voiceId)) {
        stopSlot(slot, true); slot.voiceId = null;
      }
    }
    frame.voices.forEach(voice => {
      // Keep a player bound to the same car when nearby cars swap distance order.
      const slot = slots.find(candidate => candidate.voiceId === voice.id) ?? slots.find(candidate => candidate.voiceId === null);
      if (!slot) return;
      slot.voiceId = voice.id;
      if (slot.vehicleId !== voice.vehicleId) {
        stopSlot(slot, true);
        const clips = sources![voice.vehicleId];
        slot.coast.bind(clips.coast); slot.power?.bind(clips.power);
        slot.vehicleId = voice.vehicleId;
      }
      if (!slot.coast.ready) return;
      if (voice.gear === undefined) slot.transmission.update(voice, dt);
      const target = engineParameters(voice, voice.gear ?? slot.transmission.gear);
      if (target.volume === 0) { stopSlot(slot, true); return; }
      slot.volume += (master * target.volume - slot.volume) * volumeBlend;
      const previousRate = slot.rate ?? target.rate;
      const shifting = voice.shiftGain !== undefined ? voice.shiftGain < 0.99 : slot.transmission.shifting;
      slot.rate = previousRate + (target.rate - previousRate) * (shifting ? 1 - Math.exp(-dt / 0.13) : rateBlend);
      const powerTarget = voice.accelerating && !voice.braking && slot.power?.ready ? 1 : 0;
      slot.pedalGain += (powerTarget - slot.pedalGain) * (1 - Math.exp(-dt / 0.12));
      const gain = slot.volume * (voice.shiftGain ?? slot.transmission.gain);
      slot.coast.mix(slot.rate, gain * (1 - slot.pedalGain), fadeGain);
      if (slot.power?.ready) slot.power.mix(slot.rate, gain * slot.pedalGain, fadeGain);
    });
  }
  return {
    update(next: EngineAudioFrame) { frame = next; },
    setSources(next: EngineBank) {
      stop(); sources = next; fadeGain = 0;
      slots.forEach(slot => { slot.vehicleId = null; });
    },
    tick,
    setMuted(value: boolean) { muted = value; if (muted) { fadeGain = 0; stop(); } },
    unlock() { if (!unlocked) { unlocked = true; tick(); } },
    toggle() { muted = !muted; unlocked = true; tick(0); return muted; },
    release() { frame = { ...frame, voices: frame.voices.map(voice => voice.own ? { ...voice, accelerating: false, braking: false } : voice) }; },
    silence() { frame = { ...frame, active: false }; tick(0); },
    dispose() { slots.forEach(slot => stopSlot(slot, true)); },
  };
}
