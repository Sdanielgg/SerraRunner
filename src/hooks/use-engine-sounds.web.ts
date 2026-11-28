import { Asset } from 'expo-asset';
import { useCallback, useEffect, useRef } from 'react';
import { createEngineMixer, ENGINE_TICK_MS, loadEngineBank, type EngineAudioFrame } from '@/game/engine-audio';
import { createWebEnginePlayer } from '@/game/web-engine-player';
import { sounds } from '../../assets/audio/sounds';

type Runtime = { context: AudioContext; mixer: ReturnType<typeof createEngineMixer> };

export function useEngineSounds(muted: boolean) {
  const runtime = useRef<Runtime | null>(null);
  const currentFrame = useRef<EngineAudioFrame>({ active: false, voices: [] });
  const unlocked = useRef(false); const mutedRef = useRef(muted);
  useEffect(() => { mutedRef.current = muted; runtime.current?.mixer.setMuted(muted); }, [muted]);
  useEffect(() => {
    const Context = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    const context = new Context();
    const buffers = new Map<string, AudioBuffer>();
    const makeLayer = () => createWebEnginePlayer(context, buffers);
    const players = Array.from({ length: 4 }, () => ({ coast: makeLayer(), power: makeLayer() }));
    const mixer = createEngineMixer(players, null, sounds.engineVolume);
    const instance = { context, mixer }; runtime.current = instance;
    mixer.update(currentFrame.current);
    if (unlocked.current) mixer.unlock();
    mixer.setMuted(mutedRef.current);
    const abort = new AbortController();
    let mounted = true;
    void loadEngineBank(sounds.engines, async id => {
      const { uri } = Asset.fromModule(id);
      const response = await fetch(uri, { signal: abort.signal });
      if (!response.ok) throw new Error(`Não foi possível carregar o motor (${response.status}).`);
      const decoded = await context.decodeAudioData(await response.arrayBuffer());
      if (mounted) buffers.set(uri, decoded);
      return { uri };
    }).then(sources => { if (mounted) mixer.setSources(sources); })
      .catch(error => { if (mounted) console.warn('Não foi possível preparar o som dos motores.', error); });
    const timer = setInterval(() => mixer.tick(), ENGINE_TICK_MS);
    const resume = () => { if (unlocked.current && !document.hidden && context.state === 'suspended') void context.resume().catch(() => {}); };
    window.addEventListener('focus', resume);
    return () => {
      mounted = false; abort.abort(); clearInterval(timer); window.removeEventListener('focus', resume);
      if (runtime.current === instance) runtime.current = null;
      mixer.dispose(); players.forEach(({ coast, power }) => { coast.dispose(); power.dispose(); }); void context.close().catch(() => {});
    };
  }, []);
  const updateSound = useCallback((frame: EngineAudioFrame) => { currentFrame.current = frame; runtime.current?.mixer.update(frame); }, []);
  const unlockSound = useCallback(() => {
    unlocked.current = true;
    const live = runtime.current;
    if (live) { void live.context.resume().catch(() => {}); live.mixer.unlock(); }
  }, []);
  const releaseSound = useCallback(() => {
    currentFrame.current = { ...currentFrame.current, voices: currentFrame.current.voices.map(voice => voice.own ? { ...voice, accelerating: false, braking: false } : voice) };
    runtime.current?.mixer.release();
  }, []);
  const silenceSound = useCallback(() => {
    currentFrame.current = { active: false, voices: [] }; runtime.current?.mixer.silence();
  }, []);
  return { updateSound, unlockSound, releaseSound, silenceSound };
}
