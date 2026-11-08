import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { ResearchProvenance } from '@sibambo/contracts';

const fixtureCommit = '3f9d26ff8ee45d87cb8e9dada2037ea559732e36';
const fixtureDir = 'apps/benchmark/unit/fixtures/evolution-profile-parity/';
const fixtureTree = '70109a21c142a84a80ac7395ccb7e419a28e214ee0baa8acceaa9afa0da0dc48';
type Engine = 'e2' | 'e3';
type Profile = 'exact' | 'visual' | 'research';
type Row = { engine: Engine; profile: Profile; file: string; bytes: number; sha256: string; sourceTreeSha256: string };

function readFixture(name: string) {
	try {
		return execFileSync('git', ['show', fixtureCommit + ':' + fixtureDir + name], { stdio: ['ignore', 'pipe', 'pipe'] });
	} catch (cause) {
		throw new Error('Pinned Evolution fixtures are missing. Fetch ' + fixtureCommit + ' from the Benchmark origin.', { cause });
	}
}

const digest = (buffer: Uint8Array) => createHash('sha256').update(buffer).digest('hex');

export function modernEvolutionFixture(engine: Engine, profile: Profile) {
	const manifest = JSON.parse(readFixture('manifest.json').toString('utf8')) as { synthetic: boolean; rows: Row[] };
	const row = manifest.rows.find((item) => item.engine === engine && item.profile === profile);
	if (!manifest.synthetic || !row || row.sourceTreeSha256 !== fixtureTree) throw new Error('Unexpected Ruby writer fixture manifest.');
	const artifact = readFixture(row.file);
	if (artifact.byteLength !== row.bytes || digest(artifact) !== row.sha256) throw new Error('Pinned Ruby writer fixture does not match its ledger.');
	// This source and its sidecar are test data for byte binding, not a native SketchUp capture.
	const original = Buffer.alloc(8192, 0x5a);
	const provenance: ResearchProvenance = {
		schema: 'sibambo-research-provenance-v1',
		engine,
		artifact: { sha256: row.sha256, bytes: row.bytes, format: engine === 'e2' ? 'canonical-v3' : 'cleanpkg', profile },
		producer: { label: 'Pinned Ruby Evolution writer fixture', sourceTreeSha256: row.sourceTreeSha256 },
		model: { id: 'ruby-writer-fixture', sourceSha256: digest(original), sourceBytes: original.length },
		capture: { id: engine + '-' + profile, exportedAt: '2026-10-15T00:00:00Z', method: 'operator-attested', evidence: 'Synthetic receipt for pinned Ruby writer bytes and a source-binding test payload.' }
	};
	return { name: row.file, artifact, original, provenance };
}
