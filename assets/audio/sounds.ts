import type { EngineBank } from '../../src/game/engine-audio';

// Altera os caminhos aqui para substituir os sons em todas as plataformas.
// O Metro precisa de caminhos escritos diretamente dentro de require().
export const sounds = {
  // Volume dos motores entre 0 e 1. A buzina tem o seu próprio volume.
  engineVolume: 0.26,
  engines: {
    // coast = acelerador solto; power = a acelerar (opcional).
    jeep: { coast: require('./jeep-coast.wav'), power: require('./jeep-power.wav') },
    crawler: { coast: require('./crawler-coast.wav'), power: require('./crawler-power.wav') },
    rally: { coast: require('./rally-coast.wav'), power: require('./rally-power.wav') },
    gt3: { coast: require('./gt3-coast.wav'), power: require('./gt3-power.wav') },
  } satisfies EngineBank<number>,
  horn: require('./horn.wav') as number,
};
