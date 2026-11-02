import { strToU8, zipSync } from 'fflate';
import { BomcContainer, isBomcBuffer } from '@sibambo/e4-import/container';
import { sha256 } from '@sibambo/provenance';
import type { BenchmarkRun } from './types';

export const MAX_RESEARCH_PACKAGE_ARTIFACT_BYTES = 128 * 1024 * 1024;
export const MAX_RESEARCH_PACKAGE_TOTAL_BYTES = 256 * 1024 * 1024;
export const MAX_RESEARCH_PACKAGE_RECEIPTS = 20;
export const MAX_RESEARCH_PACKAGE_RECEIPT_BYTES = 4 * 1024 * 1024;
const MAX_BENCHMARK_RUN_SNAPSHOT_BYTES = 16 * 1024 * 1024;

const HASH_64 = /^[a-f0-9]{64}$/i;
const HASH_40 = /^[a-f0-9]{40}$/i;
const RECEIPT_EXTENSION = /\.(json|csv|txt|md|log)$/i;

type ProvenanceRecord = {
  schema: string;
  engine: string;
  artifact: { sha256: string; bytes: number; format: string; profile: string };
  producer: { label: string; sourceTreeSha256?: string; commitSha?: string };
  model: { id: string; sourceSha256?: string; sourceBytes?: number };
  capture: { id: string; exportedAt: string; evidence: string; method: string };
};

export type ResearchPackageInput = {
  sourceFile: File;
  bomcFile: File;
  modelId: string;
  producerSourceTreeSha256?: string;
  producerCommitSha?: string;
  packageSha256?: string;
  loadedRuntimeIdentity?: string;
  hostEnvironment?: string;
  captureMethod?: string;
  capturedAt?: string;
  provenanceFile?: File | null;
  receiptFiles?: readonly File[];
  benchmarkRuns?: readonly BenchmarkRun[];
};

export type ResearchPackageManifest = {
  schema: 'sibambo-research-evidence-package-v1';
  createdAt: string;
  researchTaskId: 'SIB-R1-PAPER-READY-01';
  model: { id: string; sourceFileName: string; sourceBytes: number; sourceSha256: string };
  artifact: { fileName: string; bytes: number; sha256: string; engine: 'e4'; format: 'bomc-1.2'; profile: 'exact' };
  comparison: { savedBytes: number; reductionPercent: number; smallerThanSource: boolean };
  benchmarkRun: { status: 'MATCHED' | 'NOT_LINKED'; id: string | null; createdAt: string | null; consumerCommitSha: string | null; consumerSourceTreeSha256: string | null; consumerVersion: string | null; screenshotIncluded: boolean };
  producer: {
    sourceTreeSha256: string | null;
    commitSha: string | null;
    packageSha256: string | null;
    loadedRuntimeIdentity: string | null;
    hostEnvironment: string | null;
    captureMethod: string | null;
    capturedAt: string;
    metadataEvidence: 'OPERATOR_ATTESTED' | 'PARTIAL' | 'NOT_PROVIDED';
  };
  provenance: { status: 'MATCHED' | 'PARTIAL_SOURCE_BINDING' | 'NOT_PROVIDED'; fileName: string | null };
  receipts: Array<{ fileName: string; archivePath: string; bytes: number; sha256: string; status: 'OPERATOR_SUPPLIED_UNVERIFIED' }>;
  fidelity: {
    overall: 'NOT_RUN';
    certified: false;
    checks: Record<'geometry' | 'uv' | 'materials' | 'textures' | 'hierarchy' | 'consumerReadback', 'NOT_RUN'>;
    note: string;
  };
  limitations: string[];
};

export type ResearchPackageResult = {
  archive: Uint8Array;
  filename: string;
  manifest: ResearchPackageManifest;
};

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' must be a JSON object.');
  return value as Record<string, unknown>;
}

function safeFilename(value: string, fallback: string) {
  const leaf = value.split(/[\\/]/).pop() ?? fallback;
  const cleaned = leaf.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 96);
  return cleaned || fallback;
}

function validateOptionalHash(value: string | undefined, label: string, length: 40 | 64) {
  if (value === undefined || value.trim() === '') return null;
  const normalized = value.trim().toLowerCase();
  const valid = length === 64 ? HASH_64.test(normalized) : HASH_40.test(normalized);
  if (!valid) throw new Error(label + ' must be a ' + length + '-character hexadecimal digest.');
  return normalized;
}

async function readArtifact(file: File, label: string) {
  if (!Number.isSafeInteger(file.size) || file.size <= 0) throw new Error(label + ' is empty or has an invalid byte count.');
  if (file.size > MAX_RESEARCH_PACKAGE_ARTIFACT_BYTES) {
    throw new Error(label + ' exceeds the 128 MiB browser-package limit. Split the corpus into separate packages.');
  }
  return new Uint8Array(await file.arrayBuffer());
}

async function readReceipt(file: File, label: string) {
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_RESEARCH_PACKAGE_RECEIPT_BYTES) {
    throw new Error(label + ' is empty or exceeds the 4 MiB receipt limit.');
  }
  if (!RECEIPT_EXTENSION.test(file.name)) throw new Error(label + ' must be JSON, CSV, TXT, Markdown, or LOG.');
  return new Uint8Array(await file.arrayBuffer());
}

function parseProvenance(value: unknown, modelId: string, sourceBytes: number, sourceSha256: string, artifactBytes: number, artifactSha256: string) {
  const root = asRecord(value, 'Provenance');
  if (root.schema !== 'sibambo-research-provenance-v1' || root.engine !== 'e4') {
    throw new Error('Provenance must use sibambo-research-provenance-v1 and declare engine e4.');
  }
  const artifact = asRecord(root.artifact, 'Provenance artifact');
  const producer = asRecord(root.producer, 'Provenance producer');
  const model = asRecord(root.model, 'Provenance model');
  const capture = asRecord(root.capture, 'Provenance capture');
  if (artifact.format !== 'bomc-1.2' || String(artifact.profile).toLowerCase() !== 'exact') {
    throw new Error('Research size evidence requires BOMC 1.2 with the Exact profile.');
  }
  if (artifact.bytes !== artifactBytes || String(artifact.sha256).toLowerCase() !== artifactSha256) {
    throw new Error('BOMC provenance byte count or SHA-256 does not match the selected artifact.');
  }
  if (model.id !== modelId) throw new Error('Provenance model ID does not match the selected source model.');
  if (model.sourceSha256 !== undefined && String(model.sourceSha256).toLowerCase() !== sourceSha256) {
    throw new Error('Provenance source-model SHA-256 does not match the selected SKP.');
  }
  if (model.sourceBytes !== undefined && model.sourceBytes !== sourceBytes) {
    throw new Error('Provenance source-model byte count does not match the selected SKP.');
  }
  if (typeof producer.label !== 'string' || !producer.label.trim()) throw new Error('Provenance producer label is required.');
  if (typeof capture.id !== 'string' || !capture.id.trim() || typeof capture.evidence !== 'string' || !capture.evidence.trim()) {
    throw new Error('Provenance capture ID and evidence description are required.');
  }
  if (typeof capture.exportedAt !== 'string' || !Number.isFinite(Date.parse(capture.exportedAt))) {
    throw new Error('Provenance capture timestamp is invalid.');
  }
  if (!['operator-attested', 'exporter-capture'].includes(String(capture.method))) {
    throw new Error('Provenance capture method is invalid.');
  }
  if (producer.sourceTreeSha256 !== undefined && !HASH_64.test(String(producer.sourceTreeSha256))) {
    throw new Error('Provenance producer source-tree SHA-256 is invalid.');
  }
  if (producer.commitSha !== undefined && !HASH_40.test(String(producer.commitSha))) {
    throw new Error('Provenance producer commit SHA is invalid.');
  }
  return {
    record: root as unknown as ProvenanceRecord,
    sourceBindingComplete: model.sourceSha256 !== undefined && model.sourceBytes !== undefined
  };
}

function csvCell(value: unknown) {
  let text = value === null || value === undefined || value === '' ? 'N/A' : String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export async function buildResearchEvidencePackage(input: ResearchPackageInput, now = new Date()): Promise<ResearchPackageResult> {
  const modelId = input.modelId.trim();
  if (!modelId || modelId.length > 160) throw new Error('Model ID is required and must be at most 160 characters.');
  if (!/\.skp$/i.test(input.sourceFile.name)) throw new Error('Choose the immutable original SketchUp source file (.skp).');
  if (!/\.bomc$/i.test(input.bomcFile.name)) throw new Error('Choose the BOMC Exact output file (.bomc).');
  if (!Number.isFinite(now.getTime())) throw new Error('Package timestamp is invalid.');

  const sourceBytes = await readArtifact(input.sourceFile, 'Original SKP');
  const artifactBytes = await readArtifact(input.bomcFile, 'BOMC Exact artifact');
  if (sourceBytes.byteLength + artifactBytes.byteLength > MAX_RESEARCH_PACKAGE_TOTAL_BYTES) {
    throw new Error('The selected SKP and BOMC artifacts exceed the 256 MiB package limit.');
  }
  if (!isBomcBuffer(artifactBytes) || artifactBytes.byteLength < 32) throw new Error('Selected output is not a BOMC container.');
  const artifactBuffer = artifactBytes.buffer.slice(artifactBytes.byteOffset, artifactBytes.byteOffset + artifactBytes.byteLength) as ArrayBuffer;
  const container = new BomcContainer(artifactBuffer);
  if (container.header.major !== 1 || container.header.minor !== 2) {
    throw new Error('Research size evidence accepts BOMC 1.2 only.');
  }
  if (container.header.sectionCount < 1) throw new Error('BOMC container has no sections.');

  const sourceSha256 = await sha256(sourceBytes.buffer.slice(sourceBytes.byteOffset, sourceBytes.byteOffset + sourceBytes.byteLength) as ArrayBuffer);
  const artifactSha256 = await sha256(artifactBytes.buffer.slice(artifactBytes.byteOffset, artifactBytes.byteOffset + artifactBytes.byteLength) as ArrayBuffer);
  const matchingRun = [...(input.benchmarkRuns ?? [])]
    .filter((run) =>
      run.engine === 'e4' &&
      run.profile.toLowerCase() === 'exact' &&
      run.modelId === modelId &&
      run.status === 'ready' &&
      run.renderer?.ready === true &&
      typeof run.artifactSha256 === 'string' &&
      run.artifactSha256.toLowerCase() === artifactSha256 &&
      run.provenance?.engine === 'e4' &&
      run.provenance.artifact.format === 'bomc-1.2' &&
      run.provenance.artifact.profile.toLowerCase() === 'exact' &&
      run.provenance.artifact.bytes === artifactBytes.byteLength &&
      run.provenance.artifact.sha256.toLowerCase() === artifactSha256 &&
      run.provenance.model.id === modelId &&
      run.provenance.model.sourceBytes === sourceBytes.byteLength &&
      run.provenance.model.sourceSha256?.toLowerCase() === sourceSha256
    )
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))[0] ?? null;

  let provenance: ProvenanceRecord | null = null;
  let provenanceStatus: ResearchPackageManifest['provenance']['status'] = 'NOT_PROVIDED';
  let provenanceSource: unknown = matchingRun?.provenance;
  if (input.provenanceFile) {
    if (input.provenanceFile.size > MAX_RESEARCH_PACKAGE_RECEIPT_BYTES) throw new Error('Provenance JSON exceeds the 4 MiB receipt limit.');
    try { provenanceSource = JSON.parse(await input.provenanceFile.text()); }
    catch (cause) { throw new Error('Provenance file is not valid JSON.', { cause }); }
  }
  if (provenanceSource) {
    const result = parseProvenance(provenanceSource, modelId, sourceBytes.byteLength, sourceSha256, artifactBytes.byteLength, artifactSha256);
    provenance = result.record;
    provenanceStatus = result.sourceBindingComplete ? 'MATCHED' : 'PARTIAL_SOURCE_BINDING';
  }

  const sidecarSourceTree = provenance?.producer.sourceTreeSha256;
  const sidecarCommit = provenance?.producer.commitSha;
  const producerSourceTreeSha256 = validateOptionalHash(input.producerSourceTreeSha256?.trim() || sidecarSourceTree, 'Producer source-tree SHA-256', 64);
  const producerCommitSha = validateOptionalHash(input.producerCommitSha?.trim() || sidecarCommit, 'Producer commit SHA', 40);
  const packageSha256 = validateOptionalHash(input.packageSha256, 'Installed package/RBZ SHA-256', 64);
  if (sidecarSourceTree && producerSourceTreeSha256 && sidecarSourceTree.toLowerCase() !== producerSourceTreeSha256) {
    throw new Error('Entered producer source-tree SHA-256 conflicts with the provenance sidecar.');
  }
  if (sidecarCommit && producerCommitSha && sidecarCommit.toLowerCase() !== producerCommitSha) {
    throw new Error('Entered producer commit SHA conflicts with the provenance sidecar.');
  }

  const loadedRuntimeIdentity = input.loadedRuntimeIdentity?.trim().slice(0, 256) || null;
  const hostEnvironment = input.hostEnvironment?.trim().slice(0, 512) || null;
  const captureMethod = input.captureMethod?.trim().slice(0, 160) || provenance?.capture.method || null;
  const capturedAt = input.capturedAt?.trim() || provenance?.capture.exportedAt || now.toISOString();
  if (!Number.isFinite(Date.parse(capturedAt))) throw new Error('Capture timestamp must be a valid date/time.');
  const producerFieldsPresent = Boolean(producerSourceTreeSha256 && packageSha256 && loadedRuntimeIdentity && hostEnvironment && captureMethod);
  const producerMetadataEvidence = producerFieldsPresent ? 'OPERATOR_ATTESTED' : (producerSourceTreeSha256 || producerCommitSha || packageSha256 || loadedRuntimeIdentity || hostEnvironment ? 'PARTIAL' : 'NOT_PROVIDED');

  const receiptFiles = [...(input.receiptFiles ?? [])];
  if (receiptFiles.length > MAX_RESEARCH_PACKAGE_RECEIPTS) throw new Error('At most 20 additional raw receipt files can be included.');
  const receiptTotal = receiptFiles.reduce((sum, file) => sum + file.size, 0) + (input.provenanceFile?.size ?? 0);
  if (receiptTotal + sourceBytes.byteLength + artifactBytes.byteLength > MAX_RESEARCH_PACKAGE_TOTAL_BYTES) {
    throw new Error('Selected artifacts and receipts exceed the 256 MiB package limit.');
  }

  const sourceName = safeFilename(input.sourceFile.name, 'original.skp');
  const artifactName = safeFilename(input.bomcFile.name, 'bomc-exact.bomc');
  const sourcePath = 'artifacts/source/' + sourceName;
  const artifactPath = 'artifacts/bomc-exact/' + artifactName;
  const receipts: ResearchPackageManifest['receipts'] = [];
  const zipFiles: Record<string, Uint8Array> = {
    [sourcePath]: sourceBytes,
    [artifactPath]: artifactBytes
  };
  let benchmarkScreenshotIncluded = false;
  if (matchingRun) {
    const snapshot: Record<string, unknown> = {
      schema: 'sibambo-benchmark-exact-run-snapshot-v1',
      id: matchingRun.id,
      engine: matchingRun.engine,
      profile: matchingRun.profile,
      modelId: matchingRun.modelId,
      fileName: matchingRun.fileName,
      artifactSha256: matchingRun.artifactSha256,
      createdAt: matchingRun.createdAt,
      status: matchingRun.status,
      provenance: matchingRun.provenance,
      consumer: matchingRun.consumer,
      environment: matchingRun.environment,
      sceneId: matchingRun.diagnostics.sceneId,
      renderer: matchingRun.renderer ? {
        capturedAt: matchingRun.renderer.capturedAt,
        ready: matchingRun.renderer.ready,
        backend: matchingRun.renderer.backend,
        camera: matchingRun.renderer.camera,
        viewport: matchingRun.renderer.viewport,
        appearance: matchingRun.renderer.appearance
      } : null,
      screenshot: matchingRun.screenshot ?? null
    };
    let serialized = JSON.stringify(snapshot, null, 2);
    benchmarkScreenshotIncluded = Boolean(matchingRun.screenshot);
    if (new TextEncoder().encode(serialized).byteLength > MAX_BENCHMARK_RUN_SNAPSHOT_BYTES && benchmarkScreenshotIncluded) {
      snapshot.screenshot = null;
      snapshot.screenshotOmittedReason = 'Saved screenshot exceeded the 16 MiB run-snapshot limit.';
      benchmarkScreenshotIncluded = false;
      serialized = JSON.stringify(snapshot, null, 2);
    }
    const snapshotBytes = strToU8(serialized);
    if (snapshotBytes.byteLength > MAX_BENCHMARK_RUN_SNAPSHOT_BYTES) throw new Error('Matched Benchmark run metadata exceeds the 16 MiB snapshot limit.');
    zipFiles['benchmark/exact-run.json'] = snapshotBytes;
  }

  if (input.provenanceFile) {
    const bytes = new Uint8Array(await input.provenanceFile.arrayBuffer());
    const digest = await sha256(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    zipFiles['receipts/provenance.json'] = bytes;
    receipts.push({
      fileName: safeFilename(input.provenanceFile.name, 'provenance.json'),
      archivePath: 'receipts/provenance.json',
      bytes: bytes.byteLength,
      sha256: digest,
      status: 'OPERATOR_SUPPLIED_UNVERIFIED'
    });
  }

  for (let index = 0; index < receiptFiles.length; index += 1) {
    const file = receiptFiles[index];
    const bytes = await readReceipt(file, 'Receipt ' + (index + 1));
    const archivePath = 'receipts/extra-' + String(index + 1).padStart(2, '0') + '-' + safeFilename(file.name, 'receipt.txt');
    const digest = await sha256(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    zipFiles[archivePath] = bytes;
    receipts.push({
      fileName: safeFilename(file.name, 'receipt.txt'),
      archivePath,
      bytes: bytes.byteLength,
      sha256: digest,
      status: 'OPERATOR_SUPPLIED_UNVERIFIED'
    });
  }

  const savedBytes = sourceBytes.byteLength - artifactBytes.byteLength;
  const reductionPercent = (savedBytes / sourceBytes.byteLength) * 100;
  const checks = {
    geometry: 'NOT_RUN' as const,
    uv: 'NOT_RUN' as const,
    materials: 'NOT_RUN' as const,
    textures: 'NOT_RUN' as const,
    hierarchy: 'NOT_RUN' as const,
    consumerReadback: 'NOT_RUN' as const
  };
  const manifest: ResearchPackageManifest = {
    schema: 'sibambo-research-evidence-package-v1',
    createdAt: now.toISOString(),
    researchTaskId: 'SIB-R1-PAPER-READY-01',
    model: { id: modelId, sourceFileName: input.sourceFile.name, sourceBytes: sourceBytes.byteLength, sourceSha256 },
    artifact: { fileName: input.bomcFile.name, bytes: artifactBytes.byteLength, sha256: artifactSha256, engine: 'e4', format: 'bomc-1.2', profile: 'exact' },
    comparison: { savedBytes, reductionPercent: Number(reductionPercent.toFixed(6)), smallerThanSource: savedBytes > 0 },
    benchmarkRun: matchingRun ? { status: 'MATCHED', id: matchingRun.id, createdAt: matchingRun.createdAt, consumerCommitSha: matchingRun.consumer.commitSha, consumerSourceTreeSha256: matchingRun.consumer.sourceTreeSha256, consumerVersion: matchingRun.consumer.version, screenshotIncluded: benchmarkScreenshotIncluded } : { status: 'NOT_LINKED', id: null, createdAt: null, consumerCommitSha: null, consumerSourceTreeSha256: null, consumerVersion: null, screenshotIncluded: false },
    producer: {
      sourceTreeSha256: producerSourceTreeSha256,
      commitSha: producerCommitSha,
      packageSha256,
      loadedRuntimeIdentity,
      hostEnvironment,
      captureMethod,
      capturedAt,
      metadataEvidence: producerMetadataEvidence
    },
    provenance: { status: provenanceStatus, fileName: input.provenanceFile ? safeFilename(input.provenanceFile.name, 'provenance.json') : (matchingRun ? 'benchmark/exact-run.json#provenance' : null) },
    receipts,
    fidelity: {
      overall: 'NOT_RUN',
      certified: false,
      checks,
      note: 'Cloud packaging verifies selected bytes and matching sidecar fields only. Native source parity, UV/material/texture fidelity, hierarchy and consumer readback require separate owner/Windows evidence.'
    },
    limitations: [
      'Source and BOMC byte counts and SHA-256 values are computed from the exact browser-selected files.',
      'Producer source, package and loaded-runtime fields are operator-attested metadata, not a cryptographic producer signature.',
      'A matching sidecar does not authenticate the producer or establish model fidelity.',
      'Fidelity checks remain NOT_RUN until separately qualified by the owner/Windows gate.',
      'This package is sample-specific and does not establish universal BOMC superiority.',
      'Loading response time is excluded unless a separate controlled BOMC-consumer versus SketchUp-for-Web study is justified after size and fidelity pass.',
      'Export time and exporter responsiveness are outside the current Research 01 acceptance scope.'
    ]
  };
  if (!matchingRun) manifest.limitations.push('No saved ready E4 Exact consumer run matched the selected source and BOMC SHA-256 values; consumer run linkage is NOT_LINKED.');

  const measurements = [
    ['researchTaskId', 'modelId', 'sourceBytes', 'sourceSha256', 'engine', 'format', 'profile', 'artifactBytes', 'artifactSha256', 'savedBytes', 'reductionPercent', 'smallerThanSource', 'benchmarkRunId', 'benchmarkRunStatus', 'consumerCommitSha', 'consumerSourceTreeSha256', 'consumerVersion', 'producerSourceTreeSha256', 'producerCommitSha', 'packageSha256', 'loadedRuntimeIdentity', 'hostEnvironment', 'capturedAt', 'provenanceStatus'],
    ['SIB-R1-PAPER-READY-01', modelId, sourceBytes.byteLength, sourceSha256, 'e4', 'bomc-1.2', 'exact', artifactBytes.byteLength, artifactSha256, savedBytes, reductionPercent.toFixed(6), savedBytes > 0, matchingRun?.id, matchingRun ? 'MATCHED' : 'NOT_LINKED', matchingRun?.consumer.commitSha, matchingRun?.consumer.sourceTreeSha256, matchingRun?.consumer.version, producerSourceTreeSha256, producerCommitSha, packageSha256, loadedRuntimeIdentity, hostEnvironment, capturedAt, provenanceStatus]
  ].map((row) => row.map(csvCell).join(',')).join('\r\n');

  const fidelityStatus = {
    schema: 'sibambo-exact-fidelity-status-v1',
    overall: 'NOT_RUN',
    certified: false,
    checks: Object.fromEntries(Object.keys(checks).map((key) => [key, { status: 'NOT_RUN', evidence: null }])),
    ownerGateRequired: true,
    note: manifest.fidelity.note
  };
  const readme = [
    '# Sibambo Research 01 evidence package',
    '',
    'This ZIP was assembled locally in the browser from owner-selected files. The source SKP and BOMC Exact artifact were not uploaded to a server.',
    '',
    '## Contents',
    '- manifest.json: exact source/output byte counts, SHA-256 digests, metadata and provenance classification.',
    '- measurements.csv: one-row reproducible byte-size comparison.',
    '- fidelity-status.json: explicit native/consumer fidelity slots; all begin as NOT_RUN.',
    '- artifacts/: original SKP and BOMC Exact bytes.',
    '- receipts/: supplied provenance and additional raw receipts with computed hashes.',
    '',
    '## Evidence limits',
    'A byte-size reduction is not a valid fidelity result. Do not mark geometry, UV, materials, textures, hierarchy or consumer readback PASS based on this ZIP or on a smaller file. Complete the separate owner/Windows gate and preserve its original receipts.',
    'Operator-entered producer/runtime metadata is attested metadata, not a cryptographic signature. Supplied raw receipts are inventoried but not independently authenticated by this browser package builder.',
    'The package is a model-specific observation, not a universal BOMC-versus-SKP claim. Loading response time is conditional; export-time optimization is deferred.',
    ''
  ].join('\n');

  zipFiles['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  zipFiles['measurements.csv'] = strToU8(measurements);
  zipFiles['fidelity-status.json'] = strToU8(JSON.stringify(fidelityStatus, null, 2));
  zipFiles['README.md'] = strToU8(readme);
  const uncompressedBytes = Object.values(zipFiles).reduce((sum, value) => sum + value.byteLength, 0);
  if (uncompressedBytes > MAX_RESEARCH_PACKAGE_TOTAL_BYTES) throw new Error('The completed research ZIP would exceed the 256 MiB package limit.');
  const archive = zipSync(zipFiles, { level: 0 });
  const timestamp = now.toISOString().replace(/[:.]/g, '-');
  const safeModel = safeFilename(modelId, 'model').replace(/\.skp$/i, '');
  return { archive, filename: 'sibambo-research-01-' + safeModel + '-' + timestamp + '.zip', manifest };
}
