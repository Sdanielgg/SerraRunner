/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name).exports;
  const filename = path.resolve(__dirname, '../src/game', `${name}.ts`);
  const mod = new Module(filename, module); mod.filename = filename; mod.paths = module.paths; cache.set(name, mod);
  mod.require = request => request.startsWith('./') ? load(request.slice(2)) : Module.prototype.require.call(mod, request);
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
  return mod.exports;
}
const { createEngineMixer, createEngineTransmission, engineParameters, automaticGear, nearbyEngines, loadEngineBank } = load('engine-audio');
const { vehicles } = load('vehicles');
const voices = [];
for (let i = 0; i < 4; i++) voices.push({
  loop: false, shouldCorrectPitch: true, volume: 0, playing: false, isLoaded: true, rate: 1, source: 1,
  playCalls: 0, replaceCalls: 0, rateCalls: 0,
  play() { this.playing = true; this.playCalls++; }, pause() { this.playing = false; },
  replace(source) { this.source = source; this.replaceCalls++; }, setPlaybackRate(rate) { this.rate = rate; this.rateCalls++; },
});
const singleClips = { jeep: { coast: 1 }, crawler: { coast: 2 }, rally: { coast: 3 }, gt3: { coast: 4 } };
const engineVolume = 0.26;
const mixer = createEngineMixer(voices.map(coast => ({ coast })), singleClips, engineVolume);
const idle = { id: 'self', vehicleId: 'jeep', speed: 0, gearing: 'high', accelerating: false, braking: false, distance: 0, own: true };
const { createPhysics, emptyControls } = load('physics');
const pedalCar = createPhysics('rally');
pedalCar.reset({ x: 600, y: 2, z: 0, yaw: 0 });
const touchBrake = { ...emptyControls(), brake: true };
pedalCar.chassis.velocity.set(0, 0, -8);
pedalCar.applyControls(1 / 60, touchBrake);
assert.equal(pedalCar.getTelemetry().throttle, false, 'The mobile brake releases the exhaust when slowing down');
pedalCar.chassis.velocity.setZero();
pedalCar.applyControls(1 / 60, touchBrake);
assert.equal(pedalCar.getTelemetry().throttle, true, 'The same mobile pedal loads the engine once it drives in reverse');
pedalCar.applyControls(1 / 60, emptyControls());
assert.equal(pedalCar.getTelemetry().throttle, false, 'Releasing the pedal reports a coasting engine');
pedalCar.dispose();
const shiftLimit = vehicles.jeep.high.forwardLimit * 3.6;
for (const vehicleId of Object.keys(vehicles)) for (const gearing of ['low', 'high']) {
  const car = createPhysics(vehicleId);
  car.reset({ x: 600, y: 2, z: 0, yaw: 0 });
  for (let i = 0; i < 90; i++) car.step(1 / 60, emptyControls(), gearing);
  const gearbox = createEngineTransmission();
  const forward = { ...emptyControls(), throttle: true };
  const voice = { ...idle, vehicleId, gearing, accelerating: true };
  const shifts = [];
  let lastGear = 0;
  for (let i = 0; i < 32 * 60; i++) {
    const telemetry = car.step(1 / 60, forward, gearing);
    const transmissionState = car.getState().transmission;
    assert.equal(telemetry.gear, transmissionState.gear, 'Audio telemetry uses the physics gearbox');
    assert(telemetry.shiftGain >= 0.4 && telemetry.shiftGain <= 1, 'Shift load stays within the simulated transmission envelope');
    if (i % 3 !== 0) continue;
    voice.speed = Math.abs(telemetry.longitudinalSpeed); voice.reverse = telemetry.reverse;
    gearbox.update(voice, 0.05);
    if (gearbox.gear !== lastGear) {
      assert.equal(gearbox.gear, lastGear + 1);
      assert(gearbox.shifting && engineParameters(voice, gearbox.gear).rate < engineParameters(voice, lastGear).rate);
      shifts.push(i / 60); lastGear = gearbox.gear;
    }
  }
  assert.equal(shifts.length, gearing === 'high' ? 3 : 1, vehicleId + ' has a finite set of forward gears in ' + gearing);
  assert(shifts.every((time, i) => time - (shifts[i - 1] || 0) >= 0.75), 'Upshifts have a short cooldown to prevent gear hunting');
  const terminalGear = gearbox.gear;
  const restored = createPhysics(vehicleId);
  restored.restoreState(car.getState());
  assert.deepEqual(restored.getState().transmission, car.getState().transmission, 'Prediction restores the complete transmission state');
  restored.dispose();
  for (let tick = 0; tick < 2250; tick++) {
    gearbox.update(voice, 0.04);
    assert.equal(gearbox.gear, terminalGear); assert(!gearbox.shifting, 'Cruising cannot replay upshifts');
  }
  // Both reverse controls must choose R from rest, even before a wheel turns.
  for (const pedal of ['reverse', 'brake']) {
    car.reset({ x: 600, y: 1.5, z: 0, yaw: 0 });
    const input = { ...emptyControls(), [pedal]: true };
    for (let tick = 0; tick < 14 * 60; tick++) {
      const telemetry = car.step(1 / 60, input, gearing);
      const backing = { ...voice, speed: Math.abs(telemetry.longitudinalSpeed), reverse: telemetry.reverse };
      gearbox.update(backing, 1 / 60);
      assert.equal(gearbox.gear, -1); assert.equal(gearbox.gain, 1);
      assert(engineParameters(backing, gearbox.gear).rate < 1, 'Reverse has its own uninterrupted pitch range');
    }
  }
  car.dispose();
}
const cadence = createEngineTransmission();
const slow = { ...idle, accelerating: true, speed: shiftLimit * 0.12 };
for (let i = 0; i < 500; i++) cadence.update(slow, 0.04);
assert.equal(cadence.gear, 0, 'Holding the throttle at low road speed cannot shift');
const corrected = { ...slow, speed: shiftLimit * 0.95 };
for (let i = 0; i < 500; i++) {
  cadence.update(corrected, 0.04);
  assert.equal(cadence.gear, 3); assert(!cadence.shifting, 'A network correction cannot queue later changes');
}
cadence.update({ ...slow, speed: 0, reverse: true }, 0.04);
assert.equal(cadence.gear, -1);
cadence.update({ ...slow, speed: 0 }, 0.04);
assert.equal(cadence.gear, 0, 'A new forward launch starts in first');
const nearBoundary = { ...slow, speed: shiftLimit * 0.451 };
for (let i = 0; i < 200; i++) cadence.update(slow, 0.04);
for (let i = 0; i < 100; i++) cadence.update({ ...nearBoundary, accelerating: false }, 0.04);
assert.equal(cadence.gear, 0, 'Lifting the pedal never requests an upshift');
for (let i = 0; i < 5; i++) cadence.update(nearBoundary, 0.04);
assert(cadence.shifting);
cadence.update({ ...nearBoundary, reverse: true }, 0.04);
assert.equal(cadence.gear, -1); assert.equal(cadence.gain, 1, 'Selecting reverse cancels an ongoing forward shift');
for (let i = 0; i < 90; i++) cadence.update({ ...slow, reverse: true }, 0.04);
assert.equal(cadence.gear, -1);
assert.equal(automaticGear({ ...slow, speed: shiftLimit * 0.449 }, 1), 1, 'Small speed changes around a boundary hold the gear');
assert.equal(automaticGear({ ...slow, speed: shiftLimit * 0.26 }, 1), 0, 'A real slowdown allows a downshift');
mixer.update({ active: true, voices: [idle] }); mixer.tick();
assert.equal(voices[0].playing, false, 'Audio waits for a user gesture');
mixer.unlock();
assert(voices[0].playing && voices[0].loop && voices[0].volume > 0, 'User gesture starts the looping engine');
const idleRate = voices[0].rate;
mixer.update({ active: true, voices: [{ ...idle, speed: 50, accelerating: true }] });
for (let i = 0; i < 10; i++) mixer.tick();
assert(voices[0].rate > idleRate, 'Engine pitch increases under acceleration and speed');
assert.equal(voices[0].shouldCorrectPitch, false, 'Playback rate changes engine pitch');
const starts = voices[0].playCalls;
voices[0].playing = false;
mixer.tick();
assert.equal(voices[0].playCalls, starts, 'A transient playing=false at a loop boundary does not restart playback');
voices[0].playing = true;
for (let i = 0; i < 100; i++) mixer.tick();
const stableRateCalls = voices[0].rateCalls;
for (let i = 0; i < 100; i++) { mixer.unlock(); mixer.tick(); }
assert.equal(voices[0].rateCalls, stableRateCalls, 'Steady speed and repeated input gestures do not reconfigure the audio processor');
const rateUnderLoad = voices[0].rate;
const startsBeforeRelease = voices[0].playCalls;
mixer.release();
for (let i = 0; i < 20; i++) mixer.tick();
assert(voices[0].playing && voices[0].volume > 0, 'Releasing controls on window blur keeps the motor audible');
assert.equal(voices[0].playCalls, startsBeforeRelease, 'Lifting throttle and blur do not pause or restart the motor');
assert(voices[0].rate < rateUnderLoad, 'Releasing controls lets engine speed settle gradually');
const nearby = engineParameters({ ...idle, distance: 5, own: false });
const distant = engineParameters({ ...idle, distance: 40, own: false });
assert(nearby.volume > distant.volume * 5, 'Remote engines attenuate with distance');
assert.equal(engineParameters({ ...idle, distance: 61, own: false }).volume, 0);
assert(engineParameters({ ...idle, speed: 10, gearing: 'low' }, 0).rate > engineParameters({ ...idle, speed: 10, gearing: 'high' }, 0).rate, 'Low gearing revs higher at the same road speed in the same gear');
const beforeMute = voices[0].volume;
mixer.toggle();
assert.equal(voices[0].volume, beforeMute, 'Mute begins without an immediate volume jump');
mixer.tick(0.1);
assert(voices[0].playing && voices[0].volume > 0 && voices[0].volume < beforeMute, 'Fade-out lowers the volume before pausing');
mixer.tick(0.15);
assert(!voices[0].playing && voices[0].volume === 0, 'Playback pauses only after the fade reaches silence');
mixer.toggle(); assert(voices[0].playing && voices[0].volume === 0, 'Unmuting starts at silence');
mixer.tick(0.1);
assert(voices[0].volume > 0 && voices[0].volume < beforeMute, 'Fade-in raises the volume progressively');
mixer.tick(0.15);
const startsBeforeReverse = voices[0].playCalls;
mixer.toggle(); mixer.tick(0.08);
const intermediateVolume = voices[0].volume;
mixer.toggle();
assert.equal(voices[0].volume, intermediateVolume, 'Reversing a fade keeps the current volume');
mixer.tick(0.08);
assert.equal(voices[0].playCalls, startsBeforeReverse, 'A rapid focus/mute reversal does not restart playback');
mixer.update({ active: true, voices: [{ ...idle, vehicleId: 'crawler' }, { ...idle, id: 'friend', vehicleId: 'rally', own: false, distance: 8 }] }); mixer.tick();
assert.equal(voices[0].source, 2); assert.equal(voices[1].source, 3);
assert(voices[1].playing, 'Nearby multiplayer vehicles have their own engine sounds');
const replacementCounts = voices.map(voice => voice.replaceCalls);
mixer.update({ active: true, voices: [{ ...idle, id: 'friend', vehicleId: 'rally', own: false, distance: 8 }, { ...idle, vehicleId: 'crawler' }] }); mixer.tick();
assert.deepEqual(voices.map(voice => voice.replaceCalls), replacementCounts, 'Reordering nearby cars keeps the same audio players and does not reload clips');
mixer.update({ active: true, voices: [{ ...idle, vehicleId: 'gt3' }] }); mixer.tick();
assert.equal(voices[0].source, 4, 'GT3 has its own engine clip');
assert(voices[0].playing, 'GT3 engine plays through the same stable mixer');
mixer.update({ active: true, voices: [idle] }); mixer.tick();
assert(!voices[1].playing, 'Departing remote vehicles stop their engine sound');
for (const vehicleId of ['jeep','crawler','rally','gt3']) {
  mixer.setMuted(true); mixer.setMuted(true);
  mixer.update({active:true,voices:[{...idle,vehicleId},{...idle,id:'friend',own:false,vehicleId,distance:2}]});
  mixer.unlock(); for(let i=0;i<5;i++)mixer.tick();
  assert(voices.every(voice=>!voice.playing&&voice.volume===0),'Saved mute blocks own and remote engines across vehicle/mode changes');
  mixer.setMuted(false);mixer.tick();assert(voices.some(voice=>voice.playing),'Explicit unmute restores playback without toggling state twice');
}
mixer.update({active:true,voices:[idle]}); mixer.tick(.25);
mixer.silence(); mixer.tick(0.1);
assert(voices[0].playing && voices[0].volume > 0, 'Opening a menu fades the engine instead of cutting it');
mixer.tick(0.15); assert(voices.every(voice => !voice.playing), 'Menus/background pause every voice once faded out');
voices[0].isLoaded = false; mixer.update({ active: true, voices: [idle] }); mixer.tick();
assert(!voices[0].playing, 'Unloaded assets do not start playback');
mixer.dispose();
const cachedPlayer = { ...voices[0], playing: false, playCalls: 0, replaceCalls: 0, isLoaded: true };
const cachedMixer = createEngineMixer([{ coast: cachedPlayer }], null, engineVolume);
cachedMixer.update({ active: true, voices: [idle] }); cachedMixer.unlock();
assert.equal(cachedPlayer.replaceCalls, 0, 'Playback waits until sources finish caching');
cachedMixer.setSources({ ...singleClips, jeep: { coast: { uri: 'file:///engine-jeep.wav' } } }); cachedMixer.tick();
assert.equal(cachedPlayer.source.uri, 'file:///engine-jeep.wav', 'Playback uses the cached local asset');
assert(cachedPlayer.playing); cachedMixer.dispose();
const snapshot = { players: [
  { id: 'self', body: { position: { x: 0, y: 0, z: 0 } } },
  ...[100, 10, 5].map((x, i) => ({ id: `p${i}`, vehicleId: 'jeep', speed: 8, gearing: 'high', body: { position: { x, y: 0, z: 0 } } })),
] };
assert.deepEqual(nearbyEngines(snapshot, 'self').map(voice => voice.distance), [5, 10], 'Only nearby engines are mixed, closest first');
snapshot.players[3].throttle = false;
assert.deepEqual(nearbyEngines(snapshot, 'self').map(voice => voice.accelerating), [false, true], 'A moving remote car can coast; old snapshots still produce engine sound');

const layeredClips = { ...singleClips, jeep: { coast: 1, power: 5 } };
const freshPlayer = () => ({ ...voices[0], playing: false, volume: 0, playCalls: 0, replaceCalls: 0, isLoaded: true });
const coast = freshPlayer(); const power = freshPlayer();
const layeredMixer = createEngineMixer([{ coast, power }], layeredClips, engineVolume);
function hold(voice, ticks) {
  layeredMixer.update({ active: true, voices: [voice] });
  for (let i = 0; i < ticks; i++) {
    layeredMixer.tick();
    assert(coast.volume >= 0 && power.volume >= 0, 'Both layers have valid gains during crossfades');
    assert(coast.volume + power.volume <= engineVolume + 0.0001, 'All playback stays within the configured gain');
  }
}
hold(idle, 1); layeredMixer.unlock(); hold(idle, 50);
assert(coast.playing && power.volume < 0.0001, 'Idle uses the off-throttle recording');
const opening = { ...idle, speed: shiftLimit * 0.44, accelerating: true };
power.isLoaded = false; hold(opening, 5);
assert(coast.volume > 0, 'The available recording plays while the other buffers');
power.isLoaded = true; hold(opening, 150);
assert(power.source === 5 && power.playing && coast.volume < 0.001);
const fullPower = power.volume; const preShiftRate = power.rate; const startsBeforeShift = power.playCalls;
const second = { ...opening, speed: shiftLimit * 0.46 };
hold(second, 12);
assert(power.volume < fullPower * 0.99 || power.rate < preShiftRate, 'A shift briefly reduces load or engine speed');
hold(second, 25);
assert(power.volume > fullPower * 0.80 && power.rate < preShiftRate * 0.90);
assert.equal(power.playCalls, startsBeforeShift, 'Shifting keeps the same recording running');
hold({ ...opening, braking: true }, 22);
assert(power.volume < 0.001 && coast.playing && coast.volume > 0);
for (let i = 0; i < 30; i++) hold({ ...opening, accelerating: i % 2 === 0 }, 1);
hold(opening, 30); layeredMixer.release();
for (let i = 0; i < 20; i++) layeredMixer.tick();
assert(coast.playing && power.volume < 0.001);
hold(opening, 20); layeredMixer.silence(); layeredMixer.tick(0.25);
assert(!coast.playing && !power.playing && !coast.volume && !power.volume, 'Leaving the scene silences the engine');
hold({ ...opening, vehicleId: 'crawler' }, 25);
assert(coast.source === 2 && coast.volume > 0 && !power.playing, 'A one-file replacement never inherits the previous exhaust');
layeredMixer.dispose();
const sharedModules = { ...layeredClips, rally: { coast: 1, power: 5 } }; const loads = [];
loadEngineBank(sharedModules, async id => { loads.push(id); return { uri: String(id) }; })
  .then(bank => {
    assert.deepEqual(loads.sort(), [1, 2, 4, 5]);
    assert.equal(bank.jeep.power.uri, '5'); assert.equal(bank.crawler.power, undefined);
  }).catch(error => { console.error(error); process.exitCode = 1; });

for (const id of ['jeep', 'crawler', 'rally', 'gt3']) {
  for (const mode of ['coast', 'power']) {
    const recorded = fs.readFileSync(path.resolve(__dirname, `../assets/audio/${id}-${mode}.wav`));
    assert.equal(recorded.toString('ascii', 8, 12), 'WAVE'); assert.equal(recorded.readUInt16LE(20), 1);
    assert.equal(recorded.readUInt16LE(22), 1); assert.equal(recorded.readUInt16LE(34), 16);
    assert.equal(recorded.readUInt32LE(24), 24000); assert.equal(recorded.readUInt32LE(40), recorded.length - 44);
    assert(recorded.length > 24000 * 5 * 2, 'Recorded loops are long enough for uninterrupted native playback');
    assert(Math.abs(recorded.readInt16LE(44) - recorded.readInt16LE(recorded.length - 2)) < 1000, 'The recorded loop wraps cleanly');
    let sum = 0; let peak = 0;
    for (let i = 44; i < recorded.length; i += 2) { const sample = recorded.readInt16LE(i) / 32768; sum += sample ** 2; peak = Math.max(peak, Math.abs(sample)); }
    assert(Math.sqrt(sum / ((recorded.length - 44) / 2)) > 0.15 && peak < 0.97, 'The recording has audible level and headroom');
  }
  const wav = fs.readFileSync(path.resolve(__dirname, `../assets/audio/engine-${id}.wav`));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF'); assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(22), 1); assert.equal(wav.readUInt32LE(24), 22050); assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), 22050 * 16 * 2, 'Long mono PCM loop avoids frequent queue transitions');
  assert(Math.abs(wav.readInt16LE(44) - wav.readInt16LE(wav.length - 2)) < 3000, 'Loop boundary is continuous');
  let energy = 0; let maximum = 0;
  for (let i = 44; i < wav.length; i += 2) { const value = wav.readInt16LE(i); energy += value * value; maximum = Math.max(maximum, Math.abs(value)); }
  assert(energy > 0 && maximum < 32767, 'Loop is audible and does not clip');
}
console.log('Audio checks passed: gesture unlock, stable loop playback, rate deadband, persistent vehicle voices, cached sources, pitch/load/gearing, mute/background, long seamless WAV assets.');

// Verify the web backend schedules audio-clock ramps and retains its source
// across throttle releases, speed changes, muting and resuming.
const { createWebEnginePlayer } = load('web-engine-player');
class AudioParameter {
  constructor(value = 0) { this.value = value; this.targets = []; }
  cancelScheduledValues() {}
  cancelAndHoldAtTime() {}
  setValueAtTime(value) { this.value = value; }
  setTargetAtTime(value, time, timeConstant) { this.targets.push({ value, time, timeConstant }); }
}
const nodes = []; const gains = [];
const context = {
  currentTime: 0, destination: {},
  createGain() { const node = { gain: new AudioParameter(), connect() {}, disconnect() {} }; gains.push(node); return node; },
  createBufferSource() {
    const node = { playbackRate: new AudioParameter(1), starts: 0, stops: 0, connect() {}, disconnect() {}, start() { this.starts++; }, stop() { this.stops++; } };
    nodes.push(node); return node;
  },
};
const webPlayer = createWebEnginePlayer(context, new Map([['1', {}], ['2', {}], ['3', {}]]));
const webMixer = createEngineMixer([{ coast: webPlayer }], singleClips, engineVolume);
webMixer.update({ active: true, voices: [{ ...idle, speed: 40, accelerating: true }] }); webMixer.unlock();
for (let tick = 0; tick < 40; tick++) {
  context.currentTime += 0.08;
  webMixer.update({ active: true, voices: [{ ...idle, speed: 40 - tick * 0.5, accelerating: tick < 10 }] });
  webMixer.tick();
}
webMixer.release(); webMixer.tick(); webMixer.toggle(); webMixer.tick(0.1); webMixer.tick(0.15); webMixer.toggle(); webMixer.tick(0.1);
assert.equal(nodes.length, 1, 'Web speed changes, throttle release and mute/resume reuse one audio buffer source');
assert.equal(nodes[0].starts, 1); assert.equal(nodes[0].stops, 0, 'Playback stays continuous through transitions');
assert(nodes[0].playbackRate.targets.length > 0, 'Pitch changes use scheduled ramps');
assert(gains[0].gain.targets.some(target => target.value === 0), 'Pausing fades volume towards silence');
assert(gains[0].gain.targets.every(target => target.timeConstant > 0), 'Volume transitions use nonzero fade times');
webMixer.silence(); webMixer.tick(0.25); webMixer.update({ active: true, voices: [idle] }); webMixer.tick();
assert.equal(nodes[0].starts, 1, 'Returning from a menu resumes the same source phase');
webMixer.dispose(); webPlayer.dispose();
assert.equal(nodes[0].stops, 1, 'The source is released when the audio backend is disposed');
console.log('Web audio checks passed: continuous buffer playback, smooth pitch/gain, blur/throttle release, fade-out, phase-preserving resume, disposal.');

const { createHornMixer, createHornPulse, hornRate, nearbyHorns, isHornTone } = load('horn-audio');
const pulseEvents = []; const pulseTimers = [];
const pulse = createHornPulse((active, tone) => pulseEvents.push({ active, tone }), (delay, callback) => {
  const timer = { delay, callback, cancelled: false }; pulseTimers.push(timer); return () => { timer.cancelled = true; };
});
pulse.trigger(); assert(pulse.active && pulse.tone === 'mid', 'A press immediately starts the medium horn');
assert.equal(pulseTimers[0].delay, 280, 'Short duration threshold is configured');
assert.equal(pulseTimers[1].delay, 900, 'Long duration threshold is configured');
pulseTimers[0].callback(); assert(pulse.active && pulse.tone === 'low', 'A longer press changes to a low tone');
pulseTimers[1].callback(); assert(pulse.active && pulse.tone === 'high', 'A sustained press changes to a high tone');
pulse.release(); assert(!pulse.active && pulseEvents.at(-1).active === false, 'Releasing stops the horn');
assert(pulseTimers.every(timer => timer.cancelled), 'Release cancels pending duration changes');
pulse.trigger(); const eventsBeforeDispose = pulseEvents.length; pulse.dispose(); pulseTimers.at(-2).callback();
assert(!pulse.active && pulseEvents.length === eventsBeforeDispose, 'Dispose cancels late duration updates');
const hornPlayers = Array.from({ length: 4 }, () => ({
  loop: false, shouldCorrectPitch: true, volume: 0, playing: false, isLoaded: true, rate: 1,
  plays: 0, pauses: 0, replacements: 0,
  play() { this.playing = true; this.plays++; }, pause() { this.playing = false; this.pauses++; },
  replace() { this.replacements++; }, setPlaybackRate(rate) { this.rate = rate; },
}));
const ownHorn = { id: 'self', vehicleId: 'jeep', tone: 'auto', honking: true, distance: 0, own: true };
assert.equal(new Set(['jeep', 'crawler', 'rally', 'gt3'].map(id => hornRate(id, 'auto'))).size, 4, 'Each vehicle has a distinct automatic horn pitch');
assert(hornRate('jeep', 'low') < hornRate('jeep', 'mid') && hornRate('jeep', 'mid') < hornRate('jeep', 'high'), 'Manual horn tones run from low to high');
assert(isHornTone('auto') && isHornTone('high') && !isHornTone(100000) && !isHornTone('unknown'), 'Only the supported horn tones are accepted');
const horns = createHornMixer(hornPlayers);
horns.update({ active: true, voices: [ownHorn] }); horns.tick();
assert.equal(hornPlayers[0].plays, 0, 'Horn waits for its cached clip');
horns.setSource(9); horns.tick();
assert.equal(hornPlayers[0].plays, 1); assert.equal(hornPlayers[0].rate, hornRate('jeep', 'auto'));
assert.equal(hornPlayers[0].shouldCorrectPitch, false, 'Horn playback changes the actual pitch');
const initialHornGain = hornPlayers[0].volume;
for (let i = 0; i < 20; i++) horns.tick();
assert(hornPlayers[0].volume > initialHornGain, 'Horn attacks with a short fade');
horns.update({ active: true, voices: [{ ...ownHorn, tone: 'high' }] }); horns.tick();
assert.equal(hornPlayers[0].rate, hornRate('jeep', 'high'));
assert.equal(hornPlayers[0].plays, 1); assert.equal(hornPlayers[0].replacements, 1, 'Changing pitch keeps the continuous horn source');
horns.update({ active: true, voices: [{ ...ownHorn, honking: false }] }); horns.tick();
assert(hornPlayers[0].playing && hornPlayers[0].volume > 0, 'Releasing a horn fades before pausing');
for (let i = 0; i < 30; i++) horns.tick();
assert(!hornPlayers[0].playing && hornPlayers[0].volume === 0, 'Released horn becomes fully silent');
const quartet = [ownHorn, ...['crawler', 'rally', 'gt3'].map((vehicleId, i) => ({ ...ownHorn, id: `friend${i}`, vehicleId, distance: 8 + i * 5, own: false }))];
horns.update({ active: true, voices: quartet });
for (let i = 0; i < 20; i++) horns.tick();
assert(hornPlayers.every(player => player.playing), 'Four players can sound their horns together');
const hornPlayCounts = hornPlayers.map(player => player.plays);
horns.update({ active: true, voices: [...quartet].reverse() }); horns.tick();
assert.deepEqual(hornPlayers.map(player => player.plays), hornPlayCounts, 'Reordering nearby horns does not restart them');
horns.setMuted(true); horns.tick(); assert(hornPlayers.some(player => player.playing), 'Mute uses the horn fade');
for (let i = 0; i < 30; i++) horns.tick();
assert(hornPlayers.every(player => !player.playing), 'Sound mute silences all horns');
horns.setMuted(false); horns.update({ active: true, voices: [ownHorn] }); horns.tick();
horns.silence(); for (let i = 0; i < 30; i++) horns.tick();
assert(hornPlayers.every(player => !player.playing), 'Focus loss and menus release the horn pool');
horns.dispose();
const hornSnapshot = { players: [
  { id: 'self', body: { position: { x: 0, y: 0, z: 0 } } },
  ...[10, 40, 100].map((x, i) => ({ id: `horn${i}`, vehicleId: 'gt3', horn: true, hornTone: 'low', body: { position: { x, y: 0, z: 0 } } })),
] };
assert.deepEqual(nearbyHorns(hornSnapshot, 'self').map(voice => voice.distance), [10, 40], 'Remote horns are audible only within 80 metres');
const hornWav = fs.readFileSync(path.resolve(__dirname, '../assets/audio/horn.wav'));
assert.equal(hornWav.toString('ascii', 0, 4), 'RIFF');
assert.equal(hornWav.readUInt32LE(40), 22050 * 16 * 2);
const boundarySlope = hornWav.readInt16LE(44) - hornWav.readInt16LE(hornWav.length - 2);
const firstSlope = hornWav.readInt16LE(46) - hornWav.readInt16LE(44);
assert(Math.abs(boundarySlope - firstSlope) < 100, 'High-frequency horn loop keeps a continuous slope at its boundary');
let hornEnergy = 0;
for (let i = 44; i < hornWav.length; i += 2) { const sample = hornWav.readInt16LE(i); hornEnergy += sample * sample; assert(Math.abs(sample) < 32767, 'Horn does not clip'); }
assert(hornEnergy > 0, 'Horn asset is audible');
const nodeCount = nodes.length; const gainCount = gains.length;
const webHornPlayer = createWebEnginePlayer(context, new Map([['horn', {}]]), { gainRamp: 0.012, pitchRamp: 0.025 });
const webHorns = createHornMixer([webHornPlayer]); webHorns.setSource({ uri: 'horn' }); webHorns.update({ active: true, voices: [ownHorn] }); webHorns.tick();
webHorns.update({ active: true, voices: [{ ...ownHorn, tone: 'low' }] }); webHorns.tick();
assert.equal(nodes.length, nodeCount + 1, 'Web horn pitch changes use one buffer source');
assert(gains[gainCount].gain.targets.every(target => target.timeConstant === 0.012), 'Web horn uses its shorter audio-clock attack ramp');
assert(nodes[nodeCount].playbackRate.targets.some(target => target.timeConstant === 0.025), 'Web horn pitch transitions are smoothed');
webHorns.dispose(); webHornPlayer.dispose();
console.log('Horn checks passed: duration-based tones, press/release cleanup, cached loops, fades, four voices, mute/focus, distance, continuous web playback.');
