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

test('a polyphonic node gives no graph and plays', async () => {
    const generator = new FaustPolyDspGenerator();
    await generator.compile(
        compiler,
        'grpoly',
        `gate = button("gate");
         process = gate <: attach(_, (1, _ : graph("g", 256, 0, 1)));`,
        '-ftz 2'
    );
    assert.ok(generator.voiceFactory, 'the voices have to have compiled');
    for (const sp of [false, true]) {
        resetClock();
        /** @type {any} */ const node = await generator.createNode(
            audioContext(),
            2,
            'grpoly',
            generator.voiceFactory,
            generator.mixerModule,
            generator.effectFactory,
            sp,
            BLOCK
        );
        assert.deepEqual(node.getGraphs(), []);
        assert.equal(
            node.setGraphHandler('/grpoly/g', () => {}),
            false
        );
        node.keyOn(0, 60, 100);
        const [out] = renderNode(node, 8 * BLOCK);
        assert.ok(out.some((value) => value !== 0));
    }
});
