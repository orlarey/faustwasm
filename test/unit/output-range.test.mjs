/**
 * A bargraph is reported every 6 blocks, with the smallest and the largest
 * value it had at the end of these blocks.
 *
 * A display that shows how far a value goes would miss, with the reported
 * values alone, five blocks out of six.
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    BLOCK,
    FakeAudioContext,
    installWebAudio,
    renderNode,
    resetClock
} from './web-audio.mjs';

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const SAMPLE_RATE = 48000;

installWebAudio(SAMPLE_RATE);

const {
    instantiateFaustModuleFromFile,
    LibFaust,
    FaustCompiler,
    FaustBaseWebAudioDsp,
    FaustMonoDspGenerator,
    FaustPolyDspGenerator
} = await import('../../dist/esm/index.js');

/** `up` counts the samples, and comes back to 0 after 1024 of them. */
const COUNT = `
n = (+(1) ~ _) & 1023;
up = n : hbargraph("up", 0, 1023);
gate = button("gate");
process = attach(gate, up);`;

/** @type {any} */ let compiler;

before(async () => {
    const faustModule = await instantiateFaustModuleFromFile(
        path.join(ROOT, 'libfaust-wasm', 'libfaust-wasm.js')
    );
    compiler = new FaustCompiler(new LibFaust(faustModule));
});

beforeEach(resetClock);

/** @returns {any} */
const audioContext = () => new FakeAudioContext(SAMPLE_RATE);

/** The values of `up` at the end of the 6 blocks of a report. */
const expected = (report) => {
    const values = [1, 2, 3, 4, 5, 6].map(
        (block) => ((report * 6 + block) * BLOCK) & 1023
    );
    return {
        value: values[5],
        range: { min: Math.min(...values), max: Math.max(...values) }
    };
};

/** @type {[string, boolean][]} - the name of a node kind, and its `sp` flag */
const KINDS = [
    ['an AudioWorklet node', false],
    ['a ScriptProcessor node', true]
];

for (const [kind, sp] of KINDS) {
    test(`${kind} reports the range of a bargraph`, async () => {
        const generator = new FaustMonoDspGenerator();
        await generator.compile(compiler, 'orange', COUNT, '-ftz 2');
        assert.ok(generator.factory, 'the program has to have compiled');
        /** @type {any} */ const node = await generator.createNode(
            audioContext(),
            'orange',
            generator.factory,
            sp,
            BLOCK
        );
        const got = [];
        node.setOutputParamHandler((at, value, range) =>
            got.push({ at, value, range })
        );
        renderNode(node, 24 * BLOCK);
        assert.deepEqual(
            got,
            [0, 1, 2, 3].map((i) => ({ at: '/orange/up', ...expected(i) }))
        );
    });

    test(`${kind}, polyphonic, reports the range of a bargraph`, async () => {
        const generator = new FaustPolyDspGenerator();
        await generator.compile(compiler, 'orpoly', COUNT, '-ftz 2');
        assert.ok(generator.voiceFactory, 'the voices have to have compiled');
        /** @type {any} */ const node = await generator.createNode(
            audioContext(),
            1,
            'orpoly',
            generator.voiceFactory,
            generator.mixerModule,
            generator.effectFactory,
            sp,
            BLOCK
        );
        const got = [];
        node.setOutputParamHandler((at, value, range) => {
            if (at.endsWith('/up')) got.push({ value, range });
        });
        node.keyOn(0, 60, 100);
        renderNode(node, 24 * BLOCK);
        assert.equal(got.length, 4);
        for (const { value, range } of got) {
            assert.ok(range.min <= value && value <= range.max);
            assert.ok(range.max - range.min >= 5 * BLOCK, 'six blocks');
        }
    });
}

test('the range leaves out the values that are not finite', () => {
    const given = [NaN, 3, Infinity, 1, 2, NaN, NaN, NaN, NaN, NaN, NaN, NaN];
    class Probe extends FaustBaseWebAudioDsp {
        constructor() {
            super(4, BLOCK, {});
            this.fOutputsItems = ['/a'];
            this.reads = 0;
        }
        getParamValue() {
            return given[this.reads++];
        }
    }
    const dsp = /** @type {any} */ (new Probe());
    const got = [];
    dsp.setOutputParamHandler((at, value, range) => got.push(range));
    given.forEach(() => dsp.updateOutputs());
    assert.deepEqual(got, [{ min: 1, max: 3 }, undefined]);
});
