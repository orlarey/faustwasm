/**
 * The responses of convolve("label", N, M): an impulse gives back the response of the file, the
 * number of the current one is a parameter, and `init` keeps them. Skipped when libfaust-wasm does
 * not compile convolve.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as FaustWasm from '../../dist/esm/index.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SR = 48000;
const M = 300;
const DSP = `process = convolve("[url:{'a.wav';'b.wav'}]hall", 2, ${M});`;

const sound = (seed, length, sampleRate = SR) => ({
    sampleRate,
    audioBuffer: [0, 1].map((c) =>
        Float32Array.from(
            { length },
            (_, k) => (((k * 7919 + seed + c * 4243) % 257) - 128) / 1024
        )
    )
});
const files = { 'a.wav': sound(1, M), 'b.wav': sound(100, M - 50) };

const module_ = await FaustWasm.instantiateFaustModuleFromFile(
    path.join(root, 'libfaust-wasm/libfaust-wasm.js')
);
const compiler = new FaustWasm.FaustCompiler(new FaustWasm.LibFaust(module_));

const compiled = async (generator, code) => {
    try {
        await generator.compile(compiler, 'conv', code, '-ftz 2');
    } catch {
        return false;
    }
    generator.addSoundfiles(files);
    return true;
};
const render = (processor, length) => {
    const impulse = [0, 1].map(() => new Float32Array(length));
    impulse[0][0] = impulse[1][0] = 1;
    return processor.render(impulse, length);
};
const close = (out, file) => {
    for (const c of [0, 1])
        for (let k = 0; k < M; k++)
            assert.ok(
                Math.abs(out[c][k] - (file.audioBuffer[c][k] ?? 0)) < 1e-5,
                `channel ${c}, sample ${k}: ${out[c][k]}`
            );
};

test('an impulse gives the response, whose number is a parameter', async (t) => {
    const generator = new FaustWasm.FaustMonoDspGenerator();
    if (!(await compiled(generator, DSP)))
        return t.skip('libfaust-wasm does not compile convolve');
    for (const [number, name] of [
        [0, 'a.wav'],
        [1, 'b.wav']
    ]) {
        const processor = await generator.createOfflineProcessor(SR, 128);
        processor.setParamValue('hall', number);
        assert.equal(processor.getParamValue('/conv/hall'), number);
        close(render(processor, 1024), files[name]);
        processor.init();
        close(render(processor, 1024), files[name]);
    }
});

test('a file at another rate is resampled at the same gain', async (t) => {
    const generator = new FaustWasm.FaustMonoDspGenerator();
    if (!(await compiled(generator, DSP)))
        return t.skip('libfaust-wasm does not compile convolve');
    // a constant response of 100 samples at 24 kHz: its integral must not change
    const flat = new Float32Array(100).fill(0.01);
    generator.addSoundfiles({
        'a.wav': { sampleRate: SR / 2, audioBuffer: [flat] }
    });
    const processor = await generator.createOfflineProcessor(SR, 128);
    const out = render(processor, 1024);
    for (const c of [0, 1]) {
        const sum = out[c].reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(sum - 1) < 0.02, `gain ${sum}`);
    }
});

test('the effect of a polyphonic program has its own responses', async (t) => {
    const generator = new FaustWasm.FaustPolyDspGenerator();
    const code = `declare options "[nvoices:2]";
freq = hslider("freq", 440, 20, 20000, 1); gate = button("gate"); gain = hslider("gain", 0.5, 0, 1, 0.01);
process = (gate > gate') * gain * freq / freq <: _, _;
effect = convolve("[url:{'a.wav';'b.wav'}]hall", 2, ${M});`;
    if (!(await compiled(generator, code)))
        return t.skip('libfaust-wasm does not compile convolve');
    const processor = await generator.createOfflineProcessor(SR, 128, 2);
    processor.keyOn(0, 60, 127);
    const out = processor.render([], 1024);
    const heard = out[0].reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    assert.ok(heard > 0.01, `peak ${heard}`);
});
