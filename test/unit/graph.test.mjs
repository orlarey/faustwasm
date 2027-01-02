/**
 * The values of `graph("label", N, min, max)`, read by the host.
 *
 * An image is N consecutive values, the first one where the program allowed
 * the capture. A stream is the whole signal in pieces, or says where it was
 * cut. A graph that nobody reads sends nothing.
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
    FaustMonoDspGenerator,
    FaustPolyDspGenerator
} = await import('../../dist/esm/index.js');

/**
 * `n` counts the samples from 0. `wave` starts where `n` is a multiple of
 * 1000, `all` always; the sound is `n` too.
 */
const COUNT = `
n = (+(1) ~ _) - 1;
wave = n % 1000 == 0, _ : graph("wave[style:wave]", 300, 0, 1000);
all = 1, _ : graph("all", 2048, 0, 1000);
process = n <: wave, all :> /(2);`;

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

/** @returns {Promise<any>} */
const monoNode = async (code, sp, options = '-ftz 2') => {
    const generator = new FaustMonoDspGenerator();
    await generator.compile(compiler, 'gr', code, options);
    assert.ok(generator.factory, 'the program has to have compiled');
    return generator.createNode(
        audioContext(),
        'gr',
        generator.factory,
        sp,
        BLOCK
    );
};

const count = (from, length) => Array.from({ length }, (_, i) => from + i);

/** Let the promises already settled run what waits for them. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** @type {[string, boolean, string][]} */
const KINDS = [
    ['an AudioWorklet node', false, '-ftz 2'],
    ['a ScriptProcessor node', true, '-ftz 2'],
    ['an AudioWorklet node in double', false, '-ftz 2 -double']
];

for (const [kind, sp, options] of KINDS) {
    test(`${kind} gives complete images`, async () => {
        const node = await monoNode(COUNT, sp, options);
        const got = [];
        assert.equal(
            node.setGraphHandler('/gr/wave', (values) => {
                got.push([...values]);
            }),
            true
        );
        renderNode(node, 40 * BLOCK);
        // 5120 samples: a capture at every multiple of 1000, whole before the
        // next one, and the last one at 5000 is not complete
        assert.deepEqual(
            got,
            [0, 1000, 2000, 3000, 4000].map((from) => count(from, 300))
        );
    });

    test(`${kind} gives a stream that is the whole signal`, async () => {
        const node = await monoNode(COUNT, sp, options);
        const got = [];
        let pieces = 0;
        node.setGraphHandler(
            '/gr/all',
            (values, lost) => {
                assert.equal(lost, false);
                got.push(...values);
                pieces++;
            },
            'stream'
        );
        renderNode(node, 400 * BLOCK);
        assert.deepEqual(got, count(0, 400 * BLOCK));
        assert.equal(pieces, 100, 'a piece every 4 blocks');
    });

    test(`${kind} waits for the handler to be done with an image`, async () => {
        const node = await monoNode(COUNT, sp, options);
        const got = [];
        /** @type {any} */ let done;
        node.setGraphHandler('/gr/wave', (values) => {
            got.push(values[0]);
            return new Promise((resolve) => (done = resolve));
        });
        renderNode(node, 40 * BLOCK);
        assert.deepEqual(got, [0], 'nothing while the handler is busy');
        done();
        await settle();
        renderNode(node, 40 * BLOCK);
        // The capture of 1000 has waited since, and is given now
        assert.deepEqual(got, [0, 1000]);
    });

    test(`${kind} says where a stream was cut`, async () => {
        const node = await monoNode(COUNT, sp, options);
        const got = [];
        /** @type {(() => void)[]} */ const pending = [];
        let busy = true;
        node.setGraphHandler(
            '/gr/all',
            (values, lost) => {
                got.push({ first: values[0], length: values.length, lost });
                if (busy) return new Promise((r) => pending.push(() => r(0)));
            },
            'stream'
        );
        // One second without the page: more than what waits for it
        renderNode(node, 400 * BLOCK);
        const held = got.length;
        assert.ok(held < 100, `${held} pieces kept`);
        busy = false;
        pending.forEach((free) => free());
        await settle();
        renderNode(node, 40 * BLOCK);
        assert.equal(got.length, held + 10);
        got.forEach(({ first, length, lost }, i) => {
            const next = i ? got[i - 1].first + got[i - 1].length : 0;
            assert.equal(lost, i === held);
            if (!lost) assert.equal(first, next);
            else assert.ok(first > next);
        });
    });

    test(`${kind} stops, and starts again on fresh values`, async () => {
        const node = await monoNode(COUNT, sp, options);
        const got = [];
        const handler = (values) => {
            got.push(values[0]);
        };
        node.setGraphHandler('/gr/wave', handler);
        renderNode(node, 8 * BLOCK);
        node.setGraphHandler('/gr/wave', null);
        renderNode(node, 32 * BLOCK);
        assert.deepEqual(got, [0]);
        node.setGraphHandler('/gr/wave', handler);
        renderNode(node, 16 * BLOCK);
        assert.deepEqual(got, [0, 6000], 'not the capture left from 1000');
    });

    test(`${kind} describes its graphs, which are not parameters`, async () => {
        const node = await monoNode(COUNT, sp, options);
        const graphs = node.getGraphs();
        assert.deepEqual(
            graphs.map(({ type, address, size, min, max }) => ({
                type,
                address,
                size,
                min,
                max
            })),
            [
                {
                    type: 'graph',
                    address: '/gr/all',
                    size: 2048,
                    min: 0,
                    max: 1000
                },
                {
                    type: 'graph',
                    address: '/gr/wave',
                    size: 300,
                    min: 0,
                    max: 1000
                }
            ]
        );
        assert.deepEqual(graphs[1].meta, [{ style: 'wave' }]);
        assert.deepEqual(node.getParams(), []);
        assert.equal(
            node.setGraphHandler('/gr/none', () => {}),
            false
        );
        const got = [];
        node.setOutputParamHandler((at) => got.push(at));
        renderNode(node, 24 * BLOCK);
        assert.deepEqual(got, []);
    });
}

for (const [kind, sp, options] of KINDS) {
    test(`${kind} gives a long capture while it fills`, async () => {
        const code = `
        n = (+(1) ~ _) - 1;
        process = n <: attach(_, (n > 499, _ : graph("g", 5000, 0, 1)));`;
        const node = await monoNode(code, sp, options);
        const got = [];
        node.setGraphHandler('/gr/g', (values) => {
            assert.equal(values[0], 500);
            assert.equal(values.at(-1), 500 + values.length - 1);
            got.push(values.length);
        });
        renderNode(node, 43 * BLOCK);
        // the capture is seen from the block that ends at 512, then every
        // 16 blocks, then whole; 5504 samples in all
        assert.deepEqual(got, [1932, 3980, 5000]);
    });
}

test('the readings do not change the sound', async () => {
    const quiet = renderNode(await monoNode(COUNT, false), 100 * BLOCK);
    resetClock();
    const node = await monoNode(COUNT, false);
    node.setGraphHandler('/gr/wave', () => {});
    node.setGraphHandler('/gr/all', () => {}, 'stream');
    const read = renderNode(node, 100 * BLOCK);
    assert.deepEqual(read, quiet);
    assert.equal(quiet[0][1234], 1234);
});

test('a graph that nobody reads sends nothing', async () => {
    const node = await monoNode(COUNT, false);
    const types = [];
    node.port.addEventListener('message', (e) => types.push(e.data.type));
    renderNode(node, 100 * BLOCK);
    assert.deepEqual(types, []);
});

test('a handler that fails gives its buffer back', async () => {
    const node = await monoNode(COUNT, false);
    let calls = 0;
    node.setGraphHandler('/gr/wave', () => {
        calls++;
        return Promise.reject(new Error('the drawing failed'));
    });
    for (let i = 0; i < 40; i++) {
        renderNode(node, BLOCK);
        await settle();
    }
    assert.equal(calls, 5);
});

/** The voices: a sound that depends on the key and lasts after the release. */
const VOICES = `
gate = button("gate");
key = hslider("key", 60, 0, 127, 1);
phase = (+(key / 1024) : \\(x).(x - int(x))) ~ _;
sound = (phase - 0.5) * (max(gate) ~ *(0.995)) / 4;
process = sound <: attach(_, (1, _ : graph("all", 1024, -1, 1)))
    : \\(x).(attach(x, (key > 62, x : graph("high", 1024, -1, 1))))
    : \\(x).(attach(x, (gate > gate', key : graph("image", 300, 0, 127))));
effect = *(0.5) <: attach(_, (1, _ : graph("effect", 1024, -1, 1)));
`;

/** @returns {Promise<any>} */
const polyGenerator = async () => {
    const generator = new FaustPolyDspGenerator();
    await generator.compile(compiler, 'grpoly', VOICES, '-ftz 2');
    assert.ok(generator.voiceFactory, 'the voices have to have compiled');
    assert.ok(generator.effectFactory, 'the effect has to have compiled');
    return generator;
};

/** What a stream gives: its values, and where it was cut. */
const stream = (dsp, path) => {
    /** @type {{ values: number[], cuts: number[] }} */
    const got = { values: [], cuts: [] };
    const known = dsp.setGraphHandler(
        path,
        (values, lost) => {
            if (lost) got.cuts.push(got.values.length);
            got.values.push(...values);
        },
        'stream'
    );
    assert.equal(known, true);
    return got;
};

const assertNear = (got, expected, what) => {
    got.forEach((value, i) =>
        assert.ok(
            Math.abs(value - expected[i]) < 1e-6,
            `${what} at ${i}: ${value}, expected ${expected[i]}`
        )
    );
};

test('the stream of the voices is the sum that one hears', async () => {
    const generator = await polyGenerator();
    const dsp = await generator.createOfflineProcessor(SAMPLE_RATE, BLOCK, 4);
    const sum = stream(dsp, '/grpoly/all');
    const after = stream(dsp, '/grpoly/effect');
    const on = (frame, key) => ({
        frame,
        apply: () => dsp.keyOn(0, key, 100)
    });
    const off = (frame, key) => ({ frame, apply: () => dsp.keyOff(0, key, 0) });
    // Notes that begin and end inside a block, voices that die away and are
    // used again, and a silence at both ends
    const length = 100 * BLOCK;
    const [sound] = dsp.render([], length, {
        events: [
            on(700, 50),
            on(1000, 70),
            off(2003, 50),
            on(2005, 64),
            off(3000, 70),
            off(3001, 64),
            on(6500, 41),
            off(8000, 41)
        ]
    });
    assert.ok(sum.values.length >= length - 512);
    assert.ok(Math.max(...sound) > 0.1);
    assert.equal(sound[200], 0);
    assertNear(
        sum.values,
        Array.from(sound, (v) => 2 * v),
        'the sum of the voices'
    );
    assertNear(after.values, sound, 'the graph of the effect');
    assert.deepEqual([sum.cuts, after.cuts], [[], []]);
});

test('voices that do not store together give the last one, and say so', async () => {
    const generator = await polyGenerator();
    const dsp = await generator.createOfflineProcessor(SAMPLE_RATE, BLOCK, 4);
    const high = stream(dsp, '/grpoly/high');
    dsp.keyOn(0, 70, 100);
    const [alone] = dsp.render([], 16 * BLOCK);
    assertNear(
        high.values,
        Array.from(alone, (v) => 2 * v),
        'one voice'
    );
    assert.deepEqual(high.cuts, []);
    // A voice that stores nothing is triggered: nothing more is given
    dsp.keyOn(0, 50, 100);
    dsp.render([], 16 * BLOCK);
    assert.equal(high.values.length, 16 * BLOCK);
    // Then one that stores, under which the others are not added
    dsp.keyOn(0, 80, 100);
    dsp.render([], 16 * BLOCK);
    assert.deepEqual(high.cuts, [16 * BLOCK]);
    const level = Math.max(...high.values.slice(16 * BLOCK));
    assert.ok(level < 0.126, `${level}: a single voice`);
});

test('an image is that of the last voice triggered, and stays on it', async () => {
    const generator = await polyGenerator();
    const dsp = await generator.createOfflineProcessor(SAMPLE_RATE, BLOCK, 3);
    const got = [];
    dsp.setGraphHandler('/grpoly/image', (values) => {
        assert.equal(values.length, 300);
        assert.ok(values.every((v) => v === values[0]));
        got.push(values[0]);
    });
    dsp.keyOn(0, 50, 100);
    dsp.render([], 8 * BLOCK);
    assert.deepEqual(got, [50]);
    // Two notes together: the second one only
    dsp.keyOn(0, 70, 100);
    dsp.keyOn(0, 80, 100);
    dsp.render([], 8 * BLOCK);
    assert.deepEqual(got, [50, 80]);
    dsp.keyOff(0, 80, 0);
    dsp.render([], 8 * BLOCK);
    assert.deepEqual(got, [50, 80]);
    // No voice is free: this one takes the place of a voice that plays
    dsp.keyOn(0, 90, 100);
    dsp.render([], 8 * BLOCK);
    assert.deepEqual(got, [50, 80, 90]);
});

test('the image of a note is not that of the note it takes the place of', async () => {
    const generator = await polyGenerator();
    const dsp = await generator.createOfflineProcessor(SAMPLE_RATE, BLOCK, 1);
    const got = [];
    dsp.setGraphHandler('/grpoly/image', (values) => {
        got.push([values[0], values[299]]);
    });
    dsp.keyOn(0, 50, 100);
    dsp.render([], BLOCK);
    // 128 values of the first note are there
    dsp.keyOn(0, 70, 100);
    dsp.render([], 8 * BLOCK);
    assert.deepEqual(got, [[70, 70]]);
});

for (const sp of [false, true]) {
    test(`a polyphonic ${sp ? 'ScriptProcessor' : 'AudioWorklet'} node has the graphs of a voice once, and those of the effect`, async () => {
        const generator = await polyGenerator();
        const play = async (read) => {
            resetClock();
            const node = await generator.createNode(
                audioContext(),
                4,
                'grpoly',
                generator.voiceFactory,
                generator.mixerModule,
                generator.effectFactory,
                sp,
                BLOCK
            );
            const got = read && stream(node, '/grpoly/all');
            assert.deepEqual(
                node
                    .getGraphs()
                    .map((g) => g.address)
                    .sort(),
                [
                    '/grpoly/all',
                    '/grpoly/effect',
                    '/grpoly/high',
                    '/grpoly/image'
                ]
            );
            node.keyOn(0, 60, 100);
            node.keyOn(0, 67, 100);
            const [out] = renderNode(node, 40 * BLOCK);
            return { got, out: [...out] };
        };
        const quiet = await play(false);
        const { got, out } = await play(true);
        assert.deepEqual(out, quiet.out, 'the same sound');
        assert.equal(got.values.length, 40 * BLOCK);
        assertNear(
            got.values,
            out.map((v) => 2 * v),
            'the sum of the voices'
        );
    });
}
