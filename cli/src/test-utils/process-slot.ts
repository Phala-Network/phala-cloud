import { availableParallelism } from "node:os";

/**
 * Bounds how many CLI subprocesses concurrent tests run at once.
 *
 * Each CLI process spends its time loading modules on the CPU. Starting more
 * of them than there are cores only time-slices them, so on a small CI runner
 * an unbounded fan-out would stretch every test toward its timeout without
 * finishing the batch any sooner.
 *
 * Hold a slot for as long as the process runs: `using _slot = await processSlot();`
 */
const slots = availableParallelism();
let active = 0;
const waiting: Array<() => void> = [];

export async function processSlot(): Promise<Disposable> {
	if (active < slots) {
		active += 1;
	} else {
		// The releasing holder hands its slot over directly, so `active` is unchanged.
		await new Promise<void>((resolve) => waiting.push(resolve));
	}
	let released = false;
	return {
		[Symbol.dispose]() {
			if (released) return;
			released = true;
			const next = waiting.shift();
			if (next) next();
			else active -= 1;
		},
	};
}
