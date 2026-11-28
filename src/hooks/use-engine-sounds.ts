import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';
import { Asset } from 'expo-asset';
import { useCallback, useEffect, useMemo } from 'react';
import { createEngineMixer, ENGINE_TICK_MS, loadEngineBank, type EngineAudioFrame } from '@/game/engine-audio';
import { sounds } from '../../assets/audio/sounds';

const playerOptions = { updateInterval: 1000, preferredForwardBufferDuration: 16, allowsExternalPlayback: false };

function useEnginePlayers() {
  const coast = useAudioPlayer(null, playerOptions);
  const power = useAudioPlayer(null, playerOptions);
  return useMemo(() => ({ coast, power }), [coast, power]);
}

export function useEngineSounds(muted: boolean) {
  const own = useEnginePlayers();
  const remoteA = useEnginePlayers();
  const remoteB = useEnginePlayers();
  const remoteC = useEnginePlayers();
  const mixer = useMemo(() => createEngineMixer([own, remoteA, remoteB, remoteC], null, sounds.engineVolume), [own, remoteA, remoteB, remoteC]);
  useEffect(() => { mixer.setMuted(muted); }, [mixer, muted]);
  useEffect(() => {
    let mounted = true;
    void Promise.all([
      loadEngineBank(sounds.engines, async id => {
        const asset = await Asset.fromModule(id).downloadAsync();
        return { uri: asset.localUri ?? asset.uri };
      }),
      setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, shouldPlayInBackground: false, interruptionMode: 'mixWithOthers' }),
    ]).then(([sources]) => { if (mounted) mixer.setSources(sources); })
      .catch(error => { if (mounted) console.warn('Não foi possível configurar o som dos motores.', error); });
    const timer = setInterval(() => mixer.tick(), ENGINE_TICK_MS);
    return () => { mounted = false; clearInterval(timer); mixer.dispose(); };
  }, [mixer]);
  const updateSound = useCallback((frame: EngineAudioFrame) => mixer.update(frame), [mixer]);
  const unlockSound = useCallback(() => mixer.unlock(), [mixer]);
  const silenceSound = useCallback(() => mixer.silence(), [mixer]);
  const releaseSound = useCallback(() => mixer.release(), [mixer]);
  return { updateSound, unlockSound, releaseSound, silenceSound };
}
