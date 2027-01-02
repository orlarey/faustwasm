/**
 * The host side of `graph("label", N, min, max)`: a bargraph that shows N
 * consecutive values of a signal, a waveform or the input of a spectrum.
 *
 * The program writes the values in a buffer of N + 1 cells and moves a
 * position up to N; then it waits. Only the host sets the position back to 0,
 * between two blocks, once it has read the values. A graph that nobody reads
 * costs nothing here.
 */
import type { FaustUIOutputItem } from './types';

/**
 * How a graph is read:
 *
 * - `image`: N consecutive values, the first one where the program started
 *   the capture. The next capture is asked for when the handler is ready for
 *   it. A capture that lasts is also given while it fills, every 40 ms or so:
 *   it has less than N values then, always from the first one;
 * - `stream`: the values present, every 10 ms or so. When the program always
 *   allows a capture (`start` = 1) and N is at least the size of the audio
 *   blocks, the pieces put end to end are the whole signal.
 */
export type GraphReading = 'image' | 'stream';

/**
 * Receives the values of a graph.
 *
 * `values` belongs to the handler until it returns, or until the promise it
 * returns settles, then it is used again: draw it or copy it. An image waits
 * for that moment before the next capture, so a handler that returns the
 * promise of the next frame of the screen gets one image per frame at most.
 *
 * `lost` tells that the values of a stream do not follow those of the last
 * piece: pieces were dropped because the handler did not keep up, the graph is
 * smaller than the audio blocks, or a polyphonic DSP shows another voice.
 */
export type GraphHandler = (
    values: Float32Array,
    lost: boolean
) => void | Promise<unknown>;

/**
 * Takes the values out of the memory of the DSP, a view that is valid during
 * the call only. False: not ready, the image waits, the piece is dropped.
 */
export type GraphSink = (
    values: Float32Array | Float64Array,
    lost: boolean
) => boolean;

/** The values gathered in one piece of a stream: 10 ms at 48 kHz. */
const PIECE = 512;

/** A capture that lasts longer is given while it fills: 43 ms at 48 kHz. */
const PROGRESS = 2048;

/** The blocks between two pieces of a stream. */
export const pieceBlocks = (bufferSize: number) =>
    Math.max(1, Math.floor(PIECE / bufferSize));

/** The most values a reading gives at once. */
export const readingLength = (
    size: number,
    reading: GraphReading,
    bufferSize: number
) =>
    reading === 'image'
        ? size
        : Math.min(size, pieceBlocks(bufferSize) * bufferSize);

/** What reads one graph of a DSP, between two blocks. */
export class GraphReader {
    /** The blocks since the capture began, or since the last values given. */
    private fBlocks = 0;
    private fLost = false;

    constructor(
        readonly item: FaustUIOutputItem,
        readonly reading: GraphReading,
        private readonly fSink: GraphSink
    ) {}

    /** Forget the values already there. */
    start(positions: Int32Array, base: number) {
        positions[(base + this.item.position!) >> 2] = 0;
    }

    /** After a block; the next one has at most `bufferSize` samples. */
    read(
        values: Float32Array | Float64Array,
        positions: Int32Array,
        base: number,
        bufferSize: number
    ) {
        const at = (base + this.item.position!) >> 2;
        const count = positions[at];
        const size = this.item.size!;
        if (count > 0) this.fBlocks++;
        else this.fBlocks = 0;
        if (this.reading === 'image') {
            if (
                count < size &&
                (count === 0 || this.fBlocks * bufferSize < PROGRESS)
            )
                return;
        } else if (
            count === 0 ||
            (this.fBlocks < pieceBlocks(bufferSize) &&
                count + bufferSize <= size)
        )
            return;
        const first = (base + this.item.index) / values.BYTES_PER_ELEMENT;
        const taken = this.fSink(
            values.subarray(first, first + count),
            this.fLost || bufferSize > size
        );
        if (this.reading === 'image') {
            if (!taken) return;
        } else this.fLost = !taken;
        this.fBlocks = 0;
        if (this.reading === 'stream' || count === size) positions[at] = 0;
    }
}

/** What a voice computed in a block: `frames` samples from `first`. */
export interface VoiceSlice {
    first: number;
    frames: number;
}

/**
 * What reads one graph of the voices of a polyphonic DSP, between two blocks.
 *
 * - `image`: the captures of the voice that was triggered last. A capture
 *   starts on the signal of its voice: those of two voices do not line up, and
 *   their sum would be the image of no signal;
 * - `stream`: the sum of the voices, sample by sample, as one hears them. A
 *   voice that is not computed counts for zero. When the voices did not store
 *   their values at the same samples, those of the last voice triggered.
 */
export class VoicesGraphReader {
    private readonly fImage: GraphReader | null;
    /** The values of the stream that wait to be given, and their number */
    private readonly fSum: Float64Array;
    private fCount = 0;
    private fLost = false;
    /** The voice of the last block, or the sum of all */
    private fShown = VoicesGraphReader.kSum;
    private static readonly kSum = -1;

    constructor(
        readonly item: FaustUIOutputItem,
        readonly reading: GraphReading,
        private readonly fSink: GraphSink,
        /** The size of the DSP struct of a voice: they follow each other */
        private readonly fVoiceSize: number,
        private readonly fSlices: VoiceSlice[],
        bufferSize: number
    ) {
        this.fImage =
            reading === 'image' ? new GraphReader(item, reading, fSink) : null;
        this.fSum = new Float64Array(
            this.fImage ? 0 : readingLength(item.size!, reading, bufferSize)
        );
    }

    /** Forget the values already there. */
    start(positions: Int32Array) {
        this.fSlices.forEach((_, voice) => this.reset(positions, voice));
    }

    private at(voice: number) {
        return (voice * this.fVoiceSize + this.item.position!) >> 2;
    }

    private reset(positions: Int32Array, voice: number) {
        positions[this.at(voice)] = 0;
    }

    /** A voice is triggered: its captures show the new note. */
    trigger(positions: Int32Array, voice: number) {
        if (this.fImage) this.reset(positions, voice);
    }

    /** After a block of `frames` samples, `last` the voice triggered last. */
    read(
        values: Float32Array | Float64Array,
        positions: Int32Array,
        last: number,
        frames: number,
        bufferSize: number
    ) {
        if (this.fImage) {
            const base = last * this.fVoiceSize;
            this.fImage.read(values, positions, base, bufferSize);
            return;
        }
        // The values of every voice at their own samples, or as many for all
        let whole = true;
        let equal = true;
        let most = -1;
        this.fSlices.forEach((slice, voice) => {
            if (slice.frames === 0) return;
            const count = positions[this.at(voice)];
            if (count !== slice.frames) whole = false;
            if (most !== -1 && count !== most) equal = false;
            most = Math.max(most, count);
        });
        const shown = whole || equal ? VoicesGraphReader.kSum : last;
        if (shown !== this.fShown) {
            this.flush();
            this.fLost = true;
            this.fShown = shown;
        }
        const count = Math.min(
            this.fSum.length,
            shown !== VoicesGraphReader.kSum
                ? positions[this.at(shown)]
                : whole
                  ? frames
                  : most
        );
        if (this.fCount + count > this.fSum.length) this.flush();
        const sum = this.fSum;
        sum.fill(0, this.fCount, this.fCount + count);
        this.fSlices.forEach((slice, voice) => {
            const stored = positions[this.at(voice)];
            this.reset(positions, voice);
            if (slice.frames === 0) return;
            if (shown !== VoicesGraphReader.kSum && voice !== shown) return;
            const from =
                (voice * this.fVoiceSize + this.item.index) /
                values.BYTES_PER_ELEMENT;
            const offset = whole ? slice.first : 0;
            const taken = Math.min(stored, count - offset);
            for (let i = 0; i < taken; i++)
                sum[this.fCount + offset + i] += values[from + i];
        });
        this.fCount += count;
        // All the values of the block do not fit in the graph
        if (bufferSize > this.item.size!) this.fLost = true;
        if (this.fCount + bufferSize > sum.length) this.flush();
    }

    private flush() {
        if (this.fCount === 0) return;
        const taken = this.fSink(
            this.fSum.subarray(0, this.fCount),
            this.fLost
        );
        this.fLost = !taken;
        this.fCount = 0;
    }
}

/**
 * A sink that gives a copy of the values to a handler of the same thread. The
 * copy is made in one buffer, taken again once the handler is done with it.
 */
export const handlerSink = (
    handler: GraphHandler,
    length: number
): GraphSink => {
    const buffer = new Float32Array(length);
    let busy = false;
    return (values, lost) => {
        if (busy) return false;
        buffer.set(values);
        const done = handler(buffer.subarray(0, values.length), lost);
        if (done) {
            busy = true;
            const free = () => (busy = false);
            done.then(free, free);
        }
        return true;
    };
};

/** What a processor sends to its node. */
export interface GraphMessage {
    type: 'graph';
    path: string;
    id: number;
    buffer: Float32Array;
    /** The values of the buffer that are filled */
    count: number;
    lost: boolean;
}

/**
 * The sink of an AudioWorkletProcessor: the values go to the node in buffers
 * the node made, which it sends back once its handler is done. No memory is
 * allocated for them in the audio thread, and a buffer that comes back is what
 * tells that the handler is ready.
 */
export class GraphPort {
    constructor(
        private readonly fPort: MessagePort,
        private readonly fPath: string,
        /** Tells the buffers of this reading from those of an older one. */
        readonly id: number,
        private readonly fFree: Float32Array[]
    ) {}

    sink: GraphSink = (values, lost) => {
        const buffer = this.fFree.pop();
        if (!buffer) return false;
        buffer.set(values);
        this.fPort.postMessage(
            {
                type: 'graph',
                path: this.fPath,
                id: this.id,
                buffer,
                count: values.length,
                lost
            },
            [buffer.buffer]
        );
        return true;
    };

    giveBack(buffer: Float32Array) {
        this.fFree.push(buffer);
    }
}

/** The seconds of a stream that wait for a busy page before pieces are lost. */
const PATIENCE = 0.25;

/** The buffers of a reading, made by the node. */
export const makeBuffers = (
    size: number,
    reading: GraphReading,
    bufferSize: number,
    sampleRate: number
): Float32Array[] => {
    const length = readingLength(size, reading, bufferSize);
    const count =
        reading === 'image' ? 1 : Math.ceil((PATIENCE * sampleRate) / length);
    return Array.from({ length: count }, () => new Float32Array(length));
};
