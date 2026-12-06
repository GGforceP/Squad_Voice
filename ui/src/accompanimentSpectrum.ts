import { useEffect } from 'react';
import type { RefObject } from 'react';

const bands = [
  { property: '--music-low', lower: 40, upper: 250 },
  { property: '--music-mid', lower: 250, upper: 2200 },
  { property: '--music-high', lower: 2200, upper: 10000 },
];

export function createAccompanimentAnalyser(context: AudioContext) {
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  analyser.minDecibels = -85;
  analyser.maxDecibels = -20;
  analyser.smoothingTimeConstant = .72;
  return analyser;
}

function bandEnergy(frequencies: Uint8Array, start: number, end: number) {
  let peak = 0, total = 0;
  for (let i = start; i < end; i++) {
    const value = frequencies[i];
    peak = Math.max(peak, value);
    total += value * value;
  }
  return (peak * .65 + Math.sqrt(total / (end - start)) * .35) / 255;
}

export function useAccompanimentSpectrum(root: RefObject<HTMLElement | null>, source: AnalyserNode | MediaStreamTrack | null) {
  useEffect(() => {
    const element = root.current;
    if (!source || !element) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let stop = () => {};

    function sync() {
      stop();
      stop = () => {};
      if (!source || !element || document.hidden || reducedMotion.matches) return;
      let remoteContext: AudioContext | undefined;
      let input: MediaStreamAudioSourceNode | undefined;
      let analyser: AnalyserNode;
      try {
        if (source instanceof MediaStreamTrack) {
          remoteContext = new AudioContext();
          input = remoteContext.createMediaStreamSource(new MediaStream([source]));
          analyser = createAccompanimentAnalyser(remoteContext);
          input.connect(analyser);
          void remoteContext.resume().catch(() => {});
        } else {
          analyser = source;
        }
      } catch {
        void remoteContext?.close().catch(() => {});
        return;
      }
      const frequencies = new Uint8Array(analyser.frequencyBinCount);
      const binWidth = analyser.context.sampleRate / analyser.fftSize;
      const ranges = bands.map(band => ({
        property: band.property,
        start: Math.max(1, Math.ceil(band.lower / binWidth)),
        end: Math.min(frequencies.length, Math.ceil(band.upper / binWidth)),
      }));
      const timer = window.setInterval(() => {
        analyser.getByteFrequencyData(frequencies);
        for (const { property, start, end } of ranges) {
          const level = end > start ? bandEnergy(frequencies, start, end) : 0;
          element.style.setProperty(property, level.toFixed(2));
        }
      }, 50);
      stop = () => {
        window.clearInterval(timer);
        bands.forEach(band => element.style.removeProperty(band.property));
        input?.disconnect();
        void remoteContext?.close().catch(() => {});
      };
    }

    sync();
    document.addEventListener('visibilitychange', sync);
    reducedMotion.addEventListener('change', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      reducedMotion.removeEventListener('change', sync);
      stop();
    };
  }, [root, source]);
}
