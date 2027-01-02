/**
 * Conditions that the compiler may decide from the bounds of the signals.
 *
 * A branch is dropped only when its condition never holds: -0 and 0 are equal
 * for a comparison, and a counter of the samples may be ahead of a counter of
 * the runs of an ondemand by any amount.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    instantiateFaustModuleFromFile,
    LibFaust,
    FaustCompiler,
    FaustMonoDspGenerator
} from '../../dist/esm/index.js';

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);

/** @type {any} */
let compiler;

before(async () => {
    const faustModule = await instantiateFaustModuleFromFile(
        path.join(ROOT, 'libfaust-wasm', 'libfaust-wasm.js')
    );
    compiler = new FaustCompiler(new LibFaust(faustModule));
});

/**
 * The samples of the output of a program.
 *
 * @param {string} name
 * @param {string} code
 * @param {number[]} input
 * @param {string} options
 */
async function run(name, code, input, options) {
    const generator = new FaustMonoDspGenerator();
    assert.ok(
        await generator.compile(
            compiler,
            name,
            code,
            `-I libraries/ -double ${options}`
        ),
        compiler.getErrorMessage()
    );
    /** @type {any} */
    const processor = await generator.createOfflineProcessor(48000, 128);
    const [output] = processor.render([Float64Array.from(input)], input.length);
    return Array.from(output);
}

const INPUT = [0, 1, -1, 0.5, 0];
const ZERO = [20, 10, 10, 10, 20];
const OTHER = [10, 20, 20, 20, 10];

for (const options of ['', '-nocert']) {
    for (const [condition, expected] of /** @type {[string, number[]][]} */ ([
        ['0.0 - abs(x) >= 0.0', ZERO],
        ['0.0 - abs(x) == 0.0', ZERO],
        ['0.0 - abs(x) < 0.0', OTHER],
        ['0.0 - abs(x) != 0.0', OTHER]
    ])) {
        test(`${condition} sees a silent input ${options}`, async () => {
            const code = `process(x) = select2(${condition}, 10.0, 20.0);`;
            assert.deepEqual(await run('zero', code, INPUT, options), expected);
        });
    }

    test(`a region compares counters of two clocks ${options}`, async () => {
        const code = `n = 1 : + ~ _;
            process(x) = ((n % 50) == 0), n + int(x)
                : ondemand(\\(y).(select2((y - n) > 5, 10, 20)));`;
        const output = await run('race', code, Array(200).fill(0), options);
        // the first run is at the sample 49: y = 50, n = 1
        assert.deepEqual(output.slice(0, 49), Array(49).fill(0));
        assert.deepEqual(output.slice(49), Array(151).fill(20));
    });
}
