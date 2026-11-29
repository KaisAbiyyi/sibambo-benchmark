import { parseArgs } from 'node:util';
import { convertXkt } from './convert';
import { materializeHarness } from './harness-assets';
import { inspectXkt } from './inspect';
import { prepareGlb, readBytes } from './prepare';

const usage = `Usage:
  bun src/cli.ts prepare --standard <file.glb> --out-dir <directory>
  bun src/cli.ts convert --prepared-report <file.tex4.report.json> --out-dir <directory> [--timeout-ms <n>]
  bun src/cli.ts inspect --xkt <file.xkt>
  bun src/cli.ts harness-assets --out-dir <directory>`;
const [command, ...args] = process.argv.slice(2);
function required(value: string | undefined, name: string) {
	if (!value?.trim()) throw new Error(`Missing --${name}.\n${usage}`);
	return value;
}
try {
	if (command === 'prepare') {
		const { values } = parseArgs({ args, options: { standard: { type: 'string' }, 'out-dir': { type: 'string' } } });
		console.log(JSON.stringify(await prepareGlb(required(values.standard, 'standard'), required(values['out-dir'], 'out-dir')), null, 2));
	} else if (command === 'convert') {
		const { values } = parseArgs({ args, options: { 'prepared-report': { type: 'string' }, 'out-dir': { type: 'string' }, 'timeout-ms': { type: 'string' } } });
		const timeout = values['timeout-ms'];
		const receipt = await convertXkt(required(values['prepared-report'], 'prepared-report'), required(values['out-dir'], 'out-dir'),
			{ timeoutMs: timeout === undefined ? undefined : Number(timeout) });
		console.log(JSON.stringify(receipt, null, 2));
		if (receipt.status !== 'PASS') process.exitCode = 1;
	} else if (command === 'inspect') {
		const { values } = parseArgs({ args, options: { xkt: { type: 'string' } } });
		const result = inspectXkt(readBytes(required(values.xkt, 'xkt')));
		console.log(JSON.stringify(result, null, 2));
		if (result.invalidTextures) process.exitCode = 1;
	} else if (command === 'harness-assets') {
		const { values } = parseArgs({ args, options: { 'out-dir': { type: 'string' } } });
		console.log(JSON.stringify(materializeHarness(required(values['out-dir'], 'out-dir')), null, 2));
	} else {
		throw new Error(usage);
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
