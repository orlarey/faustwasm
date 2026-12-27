import type { AudioData } from './types';

/** An element convolve("label", N, M) of the JSON description */
export interface ConvolveItem {
    /** Its address, shortname and label, that all name its current response */
    paths: string[];
    /** The names of its responses, one file each */
    files: string[];
    /** N */
    channels: number;
    /** M, the coefficients of a channel */
    length: number;
    /** The bytes of a prepared response */
    dataBytes: number;
    /** Its structure {current, count, data} in the DSP struct, three 32 bits numbers */
    index: number;
    /** Its rate, as a factor of the rate of the context */
    ratio: number;
    /** The prepared responses in wasm memory, 0 before they are */
    data: number;
    /** The number of the current response */
    current: number;
}

/**
 * Resample a signal: y(n) = sum_k x(k) g(n from/to - k), g a sinc under a Kaiser window of 32 zero
 * crossings on each side, cut below the lower Nyquist frequency. The C++ counterpart is
 * convolveResample, in architecture/faust/gui/ConvolveUI.h.
 */
function resample(x: Float32Array, from: number, to: number): Float32Array {
    if (from === to || x.length === 0) return x;
    const ratio = to / from;
    const fc = Math.min(1, ratio) * 0.97;
    const half = 32 / fc;
    const beta = 8.6;
    const bessel = (v: number) => {
        let sum = 1;
        let term = 1;
        for (let k = 1; k < 64; k++) {
            term *= (v / (2 * k)) * (v / (2 * k));
            sum += term;
            if (term < 1e-17 * sum) break;
        }
        return sum;
    };
    const i0beta = bessel(beta);
    const y = new Float32Array(Math.ceil(x.length * ratio));
    for (let n = 0; n < y.length; n++) {
        const t = n / ratio;
        const k0 = Math.max(0, Math.ceil(t - half));
        const k1 = Math.min(x.length - 1, Math.floor(t + half));
        let sum = 0;
        for (let k = k0; k <= k1; k++) {
            const arg = Math.PI * fc * (t - k);
            const r = (t - k) / half;
            if (Math.abs(r) >= 1) continue;
            sum +=
                (x[k] *
                    (arg === 0 ? 1 : Math.sin(arg) / arg) *
                    bessel(beta * Math.sqrt(1 - r * r))) /
                i0beta;
        }
        y[n] = sum * fc;
    }
    return y;
}

/**
 * The N x M coefficients of a response, from the sound of its file, at the rate of the element:
 * resampled, scaled by the ratio of the rates (a sampled response approaches h(t) dt), cut with a
 * short fade or completed by zeros to M coefficients, the channel c reading the channel c % C of
 * the file. The same rules as ConvolveUI, in C++.
 */
export function convolveCoefficients(
    sound: AudioData | null | undefined,
    channels: number,
    length: number,
    rate: number
): Float64Array {
    const coefficients = new Float64Array(channels * length);
    if (!sound || sound.audioBuffer.length === 0) return coefficients;
    const scale = sound.sampleRate / rate;
    const fade = Math.max(1, Math.min(length, Math.floor(rate / 1000)));
    const resampled = sound.audioBuffer.map((channel) =>
        resample(channel as Float32Array, sound.sampleRate, rate)
    );
    for (let c = 0; c < channels; c++) {
        const h = resampled[c % resampled.length];
        const count = Math.min(h.length, length);
        for (let k = 0; k < count; k++) {
            const late = k - (length - fade);
            const gain =
                h.length > length && late >= 0
                    ? 0.5 * (1 + Math.cos((Math.PI * (late + 1)) / fade))
                    : 1;
            coefficients[c * length + k] = h[k] * scale * gain;
        }
    }
    return coefficients;
}
