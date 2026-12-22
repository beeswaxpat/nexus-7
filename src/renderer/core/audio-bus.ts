// Shared zero-allocation audio reactivity bus.
// Jukebox writes real Web Audio FFT energy (bass / mid / high / 24 spectrum bins)
// on every animation frame while playing. Night City and Globe sample these scalars
// inside their existing rAF loops so neon signs, retro grids, HUD rings and auroras
// breathe with the soundtrack at 60fps with zero extra timers or DOM writes.

export interface AudioBusState {
  playing: boolean;
  /** User setting: when false, scenes stay calm even while Jukebox plays. */
  enabled: boolean;
  /** True when fed by real Web Audio AnalyserNode; false when using synthetic fallback. */
  liveFft: boolean;
  /** Smoothed energy levels in [0, 1]. */
  bass: number;
  mid: number;
  high: number;
  energy: number;
  /** 24 normalized spectrum bars in [0, 1]. */
  bins: Float32Array;
}

export const audioBus: AudioBusState = {
  playing: false,
  enabled: true,
  liveFft: false,
  bass: 0,
  mid: 0,
  high: 0,
  energy: 0,
  bins: new Float32Array(24)
};

/** Safe read for scenes: returns 0 when paused or audio-reactive mode is disabled. */
export function reactiveBass(): number {
  return audioBus.playing && audioBus.enabled ? audioBus.bass : 0;
}

export function reactiveHigh(): number {
  return audioBus.playing && audioBus.enabled ? audioBus.high : 0;
}

export function reactiveEnergy(): number {
  return audioBus.playing && audioBus.enabled ? audioBus.energy : 0;
}

export function resetAudioBus(): void {
  audioBus.playing = false;
  audioBus.liveFft = false;
  audioBus.bass = 0;
  audioBus.mid = 0;
  audioBus.high = 0;
  audioBus.energy = 0;
  audioBus.bins.fill(0);
}
