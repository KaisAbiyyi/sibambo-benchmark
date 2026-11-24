#!/usr/bin/env bun
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { convertStandard, derivativeFragments, type ConversionReceipt, type Step } from './convert';
import { buildEvidence, evidenceCsv } from './evidence';
import { buildJsonSchema } from './json-schema';
import { blindingKeyCsv, makeBlindingPlan, makeTrialPlan, reviewSheetCsv, trialSheetCsv } from './plan';
import { measureSizes } from './sizes';
import { syntheticFamily, templateManifest } from './sample';
import { buildFixtureGlb } from './synthetic-fixture';
import { validateManifest, type Manifest } from './manifest';
import { verifyFiles } from './verify';

const USAGE = `sibambo glb-baselines

  validate <manifest.json> [--root <artifact dir>] [--measure] [--research]
  evidence <manifest.json> --out <dir> [--root <artifact dir>] [--measure] [--research]
  convert  --standard <file.glb> --out-dir <dir> [--steps copy,meshopt,meshopt-gt,draco]
           [--gltfpack <file> | --legacy-meshopt] [--timeout-ms <n>] [--force] [--manifest-prefix derived/]
           (meshopt requires pinned gltfpack through --gltfpack or SIB_GLTFPACK by default; legacy is explicit)
  plan     --families a,b --seed <int> --out <dir> [--trials 5] [--allow-fewer]
           (writes trial-plan.json, trial-sheet.csv, review-sheet.csv and the blinding-key.csv/json to keep from reviewers)
  sizes    <file...>          (raw, gzip level 9 and brotli quality 11 bytes, as JSON lines)
  sample   --out <dir> [--synthetic [--work <dir>]]
           (writes the all-NOT_RUN owner template; --synthetic also converts the public synthetic fixture with the pinned CLI)
  schema   [--out <file>]     (writes the generated structural JSON Schema)

Exit codes: 0 ok, 1 validation / conversion / file-check FAIL, 2 usage error.`;

function parse(argv: string[]) {
	const flags = new Map<string, string | true>();
	const positional: string[] = [];
	for (let i = 0; i < argv.length; i += 1) {
		const item = argv[i];
		if (item.startsWith('--')) {
			const next = argv[i + 1];
			if (next === undefined || next.startsWith('--')) flags.set(item.slice(2), true); else { flags.set(item.slice(2), next); i += 1; }
		} else positional.push(item);
	}
	return { flags, positional };
}

const str = (flags: Map<string, string | true>, name: string) => { const value = flags.get(name); return typeof value === 'string' ? value : undefined; };
function usage(message?: string): never { if (message) console.error(message + '\n'); console.error(USAGE); process.exit(2); }

function loadManifest(path: string | undefined, research: boolean): Manifest | null {
	if (!path) usage('Missing manifest path.');
	let input: unknown;
	try { input = JSON.parse(readFileSync(path, 'utf8')); }
	catch (error) { console.error(`Cannot read ${path} as JSON: ${(error as Error).message}`); return null; }
	const result = validateManifest(input, research);
	if (!result.ok) {
		console.error(`FAIL ${path}: ${result.errors.length} validation error(s)`);
		for (const error of result.errors) console.error(`  ${error.path}: ${error.message}`);
		return null;
	}
	return result.manifest;
}

const [command, ...rest] = process.argv.slice(2);
const { flags, positional } = parse(rest);

if (command === 'validate') {
	const root = str(flags, 'root');
	if (flags.has('research') && !root) usage('--research requires --root for artifact verification.');
	const manifest = loadManifest(positional[0], flags.has('research'));
	if (!manifest) process.exit(1);
	console.log(`PASS manifest schema and cross-field rules (${manifest.families.length} families)`);
	if (root) {
		const checks = await verifyFiles(manifest, root, flags.has('measure'));
		for (const check of checks) if (check.status !== 'NOT_RUN') console.log(`${check.status.padEnd(7)} ${check.familyId}/${check.condition}: ${check.reason}`);
		if (checks.some((check) => check.status === 'FAIL')) process.exit(1);
	} else console.log('NOT_RUN artifact files (no --root supplied)');
} else if (command === 'evidence') {
	const out = str(flags, 'out') ?? usage('Missing --out.');
	const root = str(flags, 'root');
	if (flags.has('research') && !root) usage('--research requires --root for artifact verification.');
	const manifest = loadManifest(positional[0], flags.has('research'));
	if (!manifest) process.exit(1);
	const checks = root ? await verifyFiles(manifest, root, flags.has('measure')) : [];
	const evidence = buildEvidence(manifest, checks);
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
	writeFileSync(join(out, 'evidence.csv'), evidenceCsv(evidence));
	console.log(`wrote ${join(out, 'evidence.json')} and evidence.csv; qualified five-way families: ${evidence.summary.qualifiedFiveWay}/${evidence.summary.families}`);
	if (checks.some((check) => check.status === 'FAIL')) process.exit(1);
} else if (command === 'convert') {
	const standard = str(flags, 'standard') ?? usage('Missing --standard.');
	const outDir = str(flags, 'out-dir') ?? usage('Missing --out-dir.');
	const steps = (str(flags, 'steps') ?? 'copy,meshopt,draco').split(',').filter(Boolean) as Step[];
	if (!steps.length) usage('At least one conversion step is required.');
	if (new Set(steps).size !== steps.length) usage('Each conversion step may be listed only once.');
	const gltfpack = str(flags, 'gltfpack');
	const legacy = flags.has('legacy-meshopt');
	if (legacy && flags.get('legacy-meshopt') !== true) usage('--legacy-meshopt does not take a value.');
	if (flags.has('gltfpack') && (!gltfpack?.trim() || legacy)) usage('--gltfpack requires a file and cannot be combined with --legacy-meshopt.');
	const timeout = str(flags, 'timeout-ms');
	if (flags.has('timeout-ms') && (timeout === undefined || !/^\d+$/.test(timeout))) usage('--timeout-ms requires a positive integer.');
	const prefix = str(flags, 'manifest-prefix') ?? '';
	let receipt: ConversionReceipt;
	try {
		receipt = await convertStandard({
			standardPath: standard, outDir, steps, force: flags.has('force'), researchMeshopt: !legacy, gltfpack,
			timeoutMs: timeout === undefined ? undefined : Number(timeout), manifestPrefix: prefix
		});
	} catch (error) {
		console.error((error as Error).message);
		process.exit(1);
	}
	for (const step of receipt.steps) {
		const detail = step.output ? `${step.output.bytes} B ratio=${step.ratioToStandard?.toFixed(3)} exactGeometry=${step.effects.geometryExactVsStandard} sha256=${step.output.sha256}` : step.reason;
		console.log(`${step.status.padEnd(15)} ${step.step.padEnd(8)} ${detail}`);
	}
	if (receipt.manifestFragments === undefined) {
		const fragments = derivativeFragments(receipt, prefix);
		writeFileSync(join(outDir, `${basename(standard).replace(/\.glb$/i, '')}.manifest-fragments.json`), JSON.stringify(fragments, null, 2) + '\n');
	}
	console.log(`overall ${receipt.overall}; parent (Standard GLB) sha256=${receipt.input.sha256}`);
	if (receipt.overall === 'FAIL') process.exit(1);
} else if (command === 'plan') {
	const out = str(flags, 'out') ?? usage('Missing --out.');
	const seed = Number(str(flags, 'seed'));
	if (!Number.isInteger(seed)) usage('--seed must be an integer.');
	const plan = makeTrialPlan({ familyIds: (str(flags, 'families') ?? usage('Missing --families.')).split(',').filter(Boolean), seed, trialsPerCondition: str(flags, 'trials') ? Number(str(flags, 'trials')) : undefined, allowFewer: flags.has('allow-fewer') });
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, 'trial-plan.json'), JSON.stringify(plan, null, 2) + '\n');
	writeFileSync(join(out, 'trial-sheet.csv'), trialSheetCsv(plan));
	const blinding = makeBlindingPlan({ familyIds: plan.entries.map((entry) => entry.familyId).filter((id, index, all) => all.indexOf(id) === index), seed });
	writeFileSync(join(out, 'review-sheet.csv'), reviewSheetCsv(blinding.review));
	writeFileSync(join(out, 'blinding-key.json'), JSON.stringify(blinding.key, null, 2) + '\n');
	writeFileSync(join(out, 'blinding-key.csv'), blindingKeyCsv(blinding.key));
	console.log(`wrote ${plan.entries.length} randomized trials (seed ${plan.seed}) and a blinded review sheet to ${out}; do not share blinding-key.* with reviewers`);
} else if (command === 'sizes') {
	if (!positional.length) usage('Provide at least one file.');
	for (const path of positional) console.log(JSON.stringify(measureSizes(path)));
} else if (command === 'sample') {
	const out = str(flags, 'out') ?? usage('Missing --out.');
	const manifest = templateManifest();
	const result = validateManifest(manifest);
	if (!result.ok) { console.error(result.errors); process.exit(1); }
	const evidence = buildEvidence(manifest);
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, 'family-template.not-run.manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
	writeFileSync(join(out, 'family-template.not-run.evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
	writeFileSync(join(out, 'family-template.not-run.evidence.csv'), evidenceCsv(evidence));
	console.log(`wrote the all-NOT_RUN template, evidence JSON and CSV to ${out}`);
	if (flags.has('synthetic')) {
		const work = str(flags, 'work') ?? join(out, '.work');
		mkdirSync(work, { recursive: true });
		const standardPath = join(work, 'synthetic-standard.glb');
		writeFileSync(standardPath, await buildFixtureGlb());
		const receipt = await convertStandard({ standardPath, outDir: join(work, 'derived'), steps: ['copy', 'meshopt', 'draco'], force: true });
		if (receipt.overall === 'FAIL') { console.error('Synthetic conversion failed.'); process.exit(1); }
		const { manifest: synthetic } = syntheticFamily(receipt);
		const checked = validateManifest(synthetic);
		if (!checked.ok) { console.error(checked.errors); process.exit(1); }
		const syntheticEvidence = buildEvidence(synthetic);
		writeFileSync(join(out, 'synthetic-fixture.manifest.json'), JSON.stringify(synthetic, null, 2) + '\n');
		writeFileSync(join(out, 'synthetic-fixture.evidence.json'), JSON.stringify(syntheticEvidence, null, 2) + '\n');
		writeFileSync(join(out, 'synthetic-fixture.evidence.csv'), evidenceCsv(syntheticEvidence));
		for (const step of receipt.steps) console.log(`${step.step.padEnd(8)} sha256=${step.output?.sha256} bytes=${step.output?.bytes}`);
		console.log(`wrote the synthetic fixture manifest and evidence; work files kept in ${work}`);
	}
} else if (command === 'schema') {
	const text = JSON.stringify(buildJsonSchema(), null, 2) + '\n';
	const out = str(flags, 'out');
	if (out) { writeFileSync(out, text); console.log(`wrote ${out}`); } else process.stdout.write(text);
} else usage(command ? `Unknown command: ${command}` : undefined);
