<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import {
		CONDITION_IDS,
		blankBinding,
		bindingIssues,
		glbIssues,
		hash,
		csv,
		validateManifest,
		type ConditionId,
		type Binding,
		type Entry,
		type Trial
	} from '$lib/fiveway/model';
	import type { Viewer, Pose } from '$lib/fiveway/viewer';
	import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';

	const labels = ['GLB Standard', 'GLB Meshopt', 'GLB Draco', 'BOMC Exact', 'BOMC Visual'];
	const formatTypes: Record<ConditionId, string> = {
		'glb-standard': 'GLB · PBR',
		'glb-meshopt': 'GLB · Meshopt',
		'glb-draco': 'GLB · Draco',
		'bomc-exact': 'BOMC · Exact 1.2',
		'bomc-visual': 'BOMC · Visual 1.2'
	};

	let hydrated = $state(false);
	let files = $state.raw<Partial<Record<ConditionId, File>>>({});
	let bindings = $state<Record<ConditionId, Binding>>(
		Object.fromEntries(CONDITION_IDS.map((id) => [id, blankBinding()])) as Record<ConditionId, Binding>
	);
	let entries = $state<Partial<Record<ConditionId, Entry>>>({});
	let source = $state('');
	let sourceBytes = $state<number | null>(null);
	let family = $state('');
	let dataset = $state('');
	let synthetic = $state(false);
	let trials = $state<Trial[]>([]);
	let busy = $state(false);
	let error = $state('');
	let status = $state('Choose files or load the public demo.');
	let active = $state<ConditionId>('glb-standard');
	let host: HTMLDivElement;
	let viewer = $state.raw<Viewer | null>(null);
	let savedPose = $state.raw<Pose | null>(null);
	let controller: AbortController | null = null;
	let reviewer = $state('');
	let notes = $state('');
	let rating = $state<number | null>(null);
	let blinded = $state(false);
	let snapshot = $state('');
	let comparison = $state('');
	let matchedCamera = $state(false);
	let manifestEvidence = $state<unknown>(null);
	const storage = 'sibambo-five-way-v1';

	onMount(() => {
		hydrated = true;
		try {
			const data = JSON.parse(localStorage.getItem(storage) || '[]');
			if (Array.isArray(data)) trials = data;
		} catch {
			error = 'Stored history could not be read; export a backup before clearing browser storage.';
		}
	});

	onDestroy(() => {
		controller?.abort();
		viewer?.dispose();
	});

	function persist() {
		try {
			localStorage.setItem(storage, JSON.stringify(trials));
		} catch {
			error = 'History storage failed. Export JSON now to retain results.';
		}
	}

	function download(name: string, text: string, type = 'application/json') {
		const url = URL.createObjectURL(new Blob([text], { type }));
		const a = document.createElement('a');
		a.href = url;
		a.download = name;
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	function exportJson() {
		download(
			'five-way-evidence.json',
			JSON.stringify(
				{
					schema: 'sibambo-five-way-web-v1',
					family,
					dataset,
					source: { sha256: source, bytes: sourceBytes },
					synthetic,
					bindings,
					entries,
					manifestEvidence,
					trials,
					viewpointImages: { reference: snapshot, comparison, matchedCamera, pose: savedPose },
					definitions: definitions
				},
				null,
				2
			)
		);
	}

	const definitions = {
		start: 'Immediately before selected File.arrayBuffer / BOMC admission; excludes workspace hash validation and JS module import.',
		firstMeaningfulFrame:
			'GLB: first render submission after GLTFLoader resolves. BOMC: first viewport render submission reported by existing viewport. Neither establishes GPU completion or perceptual completeness.',
		fullyReady:
			'GLB: second render submission after loader dependencies resolve. BOMC: viewport initial fit and requested textures settled (including failures). Pipelines differ; timings are not codec-only comparisons.',
		reopen: 'New viewer/worker from selected file, browser/OS caches uncontrolled.',
		warm: 'Repeated file reopen within same document. JS, decoder and OS caches can remain warm.',
		native: 'NOT_RUN. No native pipeline timings generated.',
		fidelity: 'Structural/semantic fidelity to SKP NOT_RUN. Exact label does not independently establish source fidelity.'
	};

	async function selectSource(e: Event) {
		const f = (e.target as HTMLInputElement).files?.[0];
		if (!f) return;
		source = await hash(await f.arrayBuffer());
		sourceBytes = f.size;
		synthetic = false;
		manifestEvidence = null;
	}

	async function stage(id: ConditionId, e: Event) {
		const f = (e.target as HTMLInputElement).files?.[0];
		if (!f) return;
		synthetic = false;
		manifestEvidence = null;
		files = { ...files, [id]: f };
		entries = { ...entries, [id]: undefined };
		status = 'Artifact staged; enter or import producer provenance before validation.';
	}

	async function validate() {
		error = '';
		const next: Partial<Record<ConditionId, Entry>> = {};
		const standard = files['glb-standard'] ? await hash(await files['glb-standard']!.arrayBuffer()) : '';
		for (const id of CONDITION_IDS) {
			const f = files[id];
			if (!f) continue;
			const buffer = await f.arrayBuffer();
			const sha = await hash(buffer);
			const issues = bindingIssues(id, sha, bindings[id], source, standard);
			if (id.startsWith('glb')) issues.push(...glbIssues(buffer, id));
			if (synthetic) {
				const i = issues.indexOf('Source SHA missing or invalid');
				if (i >= 0) issues.splice(i, 1);
				if (!source && bindings[id].sourceSha256 === '') {
					const j = issues.indexOf('Source SHA mismatch');
					if (j >= 0) issues.splice(j, 1);
				}
			}
			next[id] = {
				id,
				name: f.name,
				bytes: f.size,
				sha256: sha,
				binding: structuredClone($state.snapshot(bindings[id])),
				issues
			};
		}
		entries = next;
		status = 'Validation complete. Source lineage is operator-attested; selected bytes are hashed locally.';
	}

	async function importManifest(e: Event) {
		try {
			const f = (e.target as HTMLInputElement).files?.[0];
			if (!f) return;
			if (f.size > 16 * 1024 * 1024) throw Error('Manifest exceeds 16 MiB');
			const input = JSON.parse(await f.text());
			const result = validateManifest(input);
			if (!result.ok) throw Error(result.errors.map((x) => `${x.path}: ${x.message}`).join('\n'));
			if (result.manifest.families.length !== 1) throw Error('Select a single-family manifest for this workspace');
			const row = result.manifest.families[0];
			family = row.familyId;
			dataset = result.manifest.corpus.id;
			source = row.source.skp?.sha256 || '';
			sourceBytes = row.source.skp?.bytes ?? null;
			synthetic = row.permission.status === 'public-synthetic';
			manifestEvidence = input;
			for (const id of CONDITION_IDS) {
				const c = row.conditions[id];
				bindings[id] = {
					sha256: c.artifact?.sha256 || '',
					sourceSha256: c.sourceSha256 || '',
					parentSha256: c.lineage?.parentSha256 || '',
					producer: c.producer?.name || '',
					version: c.producer?.version || '',
					options: JSON.stringify({
						producer: c.producer?.options,
						compression: c.compression,
						texture: c.texture
					})
				};
			}
			status = 'Manifest validated. Select matching artifact files, then validate selected bytes.';
		} catch (e) {
			error = String(e);
		}
	}

	async function demo() {
		busy = true;
		error = '';
		try {
			const response = await fetch('/five-way-demo/dataset.json');
			if (!response.ok) throw Error('Demo not generated');
			const data = await response.json();
			family = 'public-synthetic-demo';
			dataset = 'cloud-workflow-demo';
			source = '';
			sourceBytes = null;
			synthetic = true;
			manifestEvidence = data;
			const next: Partial<Record<ConditionId, File>> = {};
			for (const id of CONDITION_IDS) {
				const c = data[id];
				const r = await fetch('/five-way-demo/' + c.file);
				if (!r.ok) throw Error('Missing demo artifact');
				next[id] = new File([await r.arrayBuffer()], c.file);
				bindings[id] = {
					sha256: c.sha256,
					sourceSha256: '',
					parentSha256: c.parentSha256 || '',
					producer: c.producer,
					version: c.version,
					options: JSON.stringify(c.options)
				};
			}
			files = next;
			await validate();
		} catch (e) {
			error = String(e);
		} finally {
			busy = false;
		}
	}

	async function run(id: ConditionId, mode = 'reopen') {
		const record: Trial = {
			id: crypto.randomUUID(),
			family,
			dataset,
			variant: id,
			order: trials.length + 1,
			mode,
			status: 'NOT_RUN',
			reason: null,
			firstMeaningfulFrameMs: null,
			fullyReadyMs: null,
			pipeline: id.startsWith('glb') ? 'GLB PBR' : 'BOMC product',
			synthetic,
			createdAt: new Date().toISOString(),
			camera: null,
			runtime: {
				userAgent: navigator.userAgent,
				platform: navigator.platform,
				hardwareConcurrency: navigator.hardwareConcurrency,
				viewport: [host.clientWidth, host.clientHeight],
				devicePixelRatio: devicePixelRatio,
				build: __SIBAMBO_APP_BUILD__
			},
			artifact: entries[id] ? structuredClone($state.snapshot(entries[id]!)) : null,
			review: { reviewer, notes, rating },
			semantics: 'NOT_RUN'
		};
		active = id;
		status = 'Loading ' + id + '…';
		error = '';
		viewer?.dispose();
		viewer = null;
		controller = new AbortController();
		try {
			if (!family || !dataset) throw Error('Dataset and model family are required');
			const f = files[id];
			if (!f || !entries[id]) throw Error('Missing artifact or validation NOT_RUN');
			if (entries[id]!.issues.length) throw Error(entries[id]!.issues.join('; '));
			const { openViewer } = await import('$lib/fiveway/viewer');
			const start = performance.now();
			viewer = await openViewer(host, f, id, controller.signal, matchedCamera ? savedPose ?? undefined : undefined);
			record.inspection = structuredClone(viewer.inspection);
			record.firstMeaningfulFrameMs = viewer.first - start;
			record.fullyReadyMs = viewer.ready - start;
			record.pipeline = viewer.pipeline;
			record.camera = viewer.pose();
			record.status = 'PASS';
			status = 'Ready: ' + (blinded ? 'sample ' + (CONDITION_IDS.indexOf(id) + 1) : id);
		} catch (e) {
			record.status = 'FAIL';
			record.reason = String(e);
			error = record.reason;
		}
		if (record.status === 'FAIL') status = 'Failed: ' + id;
		trials = [...trials, record];
		persist();
	}

	async function sequence() {
		busy = true;
		try {
			await validate();
			const order = [...CONDITION_IDS];
			for (let i = order.length - 1; i > 0; i--) {
				const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
				[order[i], order[j]] = [order[j], order[i]];
			}
			for (const id of order) {
				await run(id, 'reopen');
				for (let n = 0; n < 5; n++) await run(id, 'warm');
			}
		} finally {
			busy = false;
		}
	}

	function saveReview() {
		trials = trials.map((t, i) => (i === trials.length - 1 ? { ...t, review: { reviewer, notes, rating } } : t));
		persist();
	}

	function formatBytes(bytes: number | null | undefined): string {
		if (bytes === null || bytes === undefined) return '—';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

	function formatMs(ms: number | null | undefined): string {
		if (ms === null || ms === undefined) return 'NOT_RUN';
		return `${ms.toFixed(1)} ms`;
	}
</script>

<svelte:head>
	<title>Five-way research workspace · Sibambo</title>
	<meta name="description" content="Comparative 3D loader and format benchmark workspace for GLB and BOMC representations." />
</svelte:head>

<div data-app="benchmark">
	<BenchmarkHeader current="five-way" />

	<main class="lab-shell">
		<!-- HERO & CONTEXT HEADER -->
		<header class="lab-header">
			<div class="lab-title-area">
				<div class="lab-badges">
					<span class="lab-protocol-pill">RESEARCH 01</span>
					<span class="lab-badge-family">{family || 'No family selected'}</span>
					<span class="lab-badge-dataset">{dataset || 'No dataset ID'}</span>
				</div>
				<h1>Five-way research workspace</h1>
				<p class="lab-subtitle">GLB Standard · Meshopt · Draco · BOMC Exact · BOMC Visual</p>
			</div>

			<div class="lab-header-actions">
				<a href="/benchmark" class="btn-subtle">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
					<span>One-form Benchmark</span>
				</a>
				<button class="btn-primary" onclick={demo} disabled={busy || !hydrated}>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>
					<span>Load public five-way demo</span>
				</button>
			</div>
		</header>

		<!-- SCIENTIFIC BOUNDARY NOTICE -->
		<div class="notice-card" class:synthetic>
			<div class="notice-icon" aria-hidden="true">
				{#if synthetic}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
				{:else}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
				{/if}
			</div>
			<div class="notice-content">
				<p class="notice">
					{synthetic
						? 'PUBLIC SYNTHETIC DEMONSTRATION — different GLB/BOMC scenes; no SKP source or native research evidence.'
						: 'Browser-local research workspace. Source/exporter declarations are operator-attested.'}
					Analytical fidelity and native pipeline measurements: NOT_RUN.
				</p>
			</div>
		</div>

		<!-- STATUS & ALERT BANNER -->
		<div class="status-hud">
			<div class="status-indicator">
				<span class="status-dot" class:busy class:has-error={!!error}></span>
				<p class="status-text" role="status">{status}</p>
			</div>
			{#if error}
				<pre class="alert-box" role="alert">{error}</pre>
			{/if}
		</div>

		<!-- WORKSTATION 2-COLUMN GRID -->
		<div class="lab-grid">
			<!-- LEFT COLUMN: CONTROLS & LINEAGE MATRIX -->
			<div class="lab-col-setup">
				<!-- 1. SOURCE & ARTIFACTS FIELDSET -->
				<fieldset class="lab-card" disabled={busy || !hydrated}>
					<legend class="card-legend">
						<span class="legend-step">1</span>
						<span>Source and artifacts</span>
					</legend>

					<!-- DATASET PARAMETERS -->
					<div class="form-section">
						<div class="field-row-2">
							<label class="form-field">
								<span class="field-label">Dataset ID</span>
								<input bind:value={dataset} placeholder="e.g. cloud-workflow-demo" />
							</label>
							<label class="form-field">
								<span class="field-label">Model family</span>
								<input bind:value={family} placeholder="e.g. public-synthetic-demo" />
							</label>
						</div>

						<!-- SOURCE SKP -->
						<div class="source-box">
							<div class="source-header">
								<div class="source-title-group">
									<span class="source-icon" aria-hidden="true">
										<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
									</span>
									<div>
										<strong>Source SKP (hashed locally)</strong>
										<span class="source-meta">{sourceBytes !== null ? `${formatBytes(sourceBytes)} · Verified` : 'No file loaded'}</span>
									</div>
								</div>
								<label class="file-btn">
									<span>Choose SKP</span>
									<input type="file" accept=".skp" onchange={selectSource} />
								</label>
							</div>
							<label class="form-field full-width">
								<span class="field-label">Source SHA-256</span>
								<input class="font-mono text-xs" bind:value={source} placeholder="64-character SHA-256 hex string" />
							</label>
						</div>

						<!-- MANIFEST IMPORT -->
						<div class="manifest-toolbar">
							<label class="file-btn full-width">
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
								<span>Import existing five-way manifest</span>
								<input type="file" accept=".json" onchange={importManifest} />
							</label>
						</div>
					</div>

					<!-- FIVE ARTIFACT CONDITIONS MATRIX -->
					<div class="conditions-stack">
						<div class="conditions-header">
							<h3>Five-Condition Artifact Matrix</h3>
							<span class="conditions-count">5 Representations</span>
						</div>

						{#each CONDITION_IDS as id, i}
							{@const entry = entries[id]}
							{@const statusLabel = entry ? (entry.issues.length ? 'MISMATCH' : 'HASH VERIFIED') : 'NOT_RUN'}
							<details class="condition-card" open>
								<summary class="condition-summary">
									<div class="condition-title-group">
										<span class="condition-badge">{formatTypes[id]}</span>
										<strong>{labels[i]}</strong>
									</div>
									<span class="badge" class:badge-pass={statusLabel === 'HASH VERIFIED'} class:badge-fail={statusLabel === 'MISMATCH'} class:badge-notrun={statusLabel === 'NOT_RUN'}>
										{labels[i]} — {statusLabel}
									</span>
								</summary>

								<div class="condition-body">
									<div class="condition-file-row">
										<label class="file-btn condition-file-btn">
											<span>Select {id.startsWith('glb') ? '.glb' : '.bomc'}</span>
											<input aria-label={id + ' artifact'} type="file" accept={id.startsWith('glb') ? '.glb' : '.bomc'} onchange={(e) => stage(id, e)} />
										</label>
										<span class="file-name-display">{files[id]?.name || 'No file staged'}</span>
									</div>

									<div class="field-grid-compact">
										<label class="form-field">
											<span class="field-label">Expected artifact SHA</span>
											<input class="font-mono" bind:value={bindings[id].sha256} />
										</label>
										<label class="form-field">
											<span class="field-label">Declared source SHA</span>
											<input class="font-mono" bind:value={bindings[id].sourceSha256} />
										</label>
										{#if id === 'glb-meshopt' || id === 'glb-draco'}
											<label class="form-field full-width">
												<span class="field-label">Declared Standard parent SHA</span>
												<input class="font-mono" bind:value={bindings[id].parentSha256} />
											</label>
										{/if}
										<label class="form-field">
											<span class="field-label">Producer/exporter</span>
											<input bind:value={bindings[id].producer} />
										</label>
										<label class="form-field">
											<span class="field-label">Version</span>
											<input bind:value={bindings[id].version} />
										</label>
										<label class="form-field full-width">
											<span class="field-label">Options / compression recipe (JSON)</span>
											<textarea rows="2" class="font-mono text-xs" bind:value={bindings[id].options}></textarea>
										</label>
									</div>

									{#if entry}
										<div class="entry-receipt" class:has-issues={entry.issues.length > 0}>
											<div class="receipt-row">
												<span class="receipt-bytes">{formatBytes(entry.bytes)} ({entry.bytes} bytes)</span>
												<code class="receipt-sha">{entry.sha256}</code>
											</div>
											{#each entry.issues as issue}
												<p class="error">{issue}</p>
											{/each}
										</div>
									{/if}
								</div>
							</details>
						{/each}
					</div>

					<button
						type="button"
						class="btn-validate"
						onclick={async () => {
							busy = true;
							try {
								await validate();
							} catch (e) {
								error = String(e);
							} finally {
								busy = false;
							}
						}}
					>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
						<span>Validate all selected artifacts</span>
					</button>
				</fieldset>
			</div>

			<!-- RIGHT COLUMN: 3D VIEWPORT, CONTROLS & TELEMETRY -->
			<div class="lab-col-viewport">
				<section class="lab-card viewport-card">
					<div class="viewport-header">
						<div>
							<h2>2. Inspect and measure</h2>
							<p class="section-desc">
								GLB uses Three GLTFLoader PBR; BOMC uses its existing worker and PreparedSceneViewport.
								These product pipelines differ. Common-renderer comparison: NOT_RUN.
							</p>
						</div>
					</div>

					<!-- HUD CONTROLS BAR -->
					<div class="hud-bar">
						<div class="representation-row">
							<span class="hud-label">REPRESENTATION:</span>
							<div class="pill-group" role="group" aria-label="Load representation">
								{#each CONDITION_IDS as id, i}
									<button
										type="button"
										class="rep-btn"
										class:active={active === id}
										onclick={async () => {
											busy = true;
											try {
												await validate();
												await run(id);
											} finally {
												busy = false;
											}
										}}
									>
										<span class="rep-indicator"></span>
										<span>{blinded ? 'Sample ' + (i + 1) : labels[i]}</span>
									</button>
								{/each}
							</div>
						</div>

						<div class="hud-actions-row">
							<label class="toggle-control">
								<input type="checkbox" bind:checked={blinded} />
								<span>Reviewer mode (sample labels; operator retains mapping)</span>
							</label>

							<button type="button" class="btn-subtle btn-sequence" onclick={sequence} disabled={busy || !hydrated}>
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/></svg>
								<span>Run randomized five-way sequence (1 reopen + 5 warm each)</span>
							</button>
						</div>

						<!-- CAMERA & VIEWPOINT TOOLS -->
						<div class="camera-tools-panel">
							<div class="camera-btn-group">
								<button type="button" class="btn-tool" onclick={() => { savedPose = viewer?.pose() ?? null; }}>
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19 4h-3.5L14 2H10L8.5 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/></svg>
									<span>Remember camera</span>
								</button>
								<button type="button" class="btn-tool" onclick={() => { if (viewer && savedPose) viewer.apply(savedPose); }} disabled={!savedPose}>
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 4v6h6M23 20v-6h-6"/><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15"/></svg>
									<span>Apply remembered camera</span>
								</button>
								<button type="button" class="btn-tool" onclick={() => { if (!snapshot) snapshot = viewer?.screenshot() ?? ''; else comparison = viewer?.screenshot() ?? ''; }}>
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
									<span>Capture matched-view reference</span>
								</button>
							</div>
							<label class="toggle-control text-xs">
								<input type="checkbox" bind:checked={matchedCamera} />
								<span>Use remembered camera before rendering (position/target only; projection, units and scene compatibility require review)</span>
							</label>
						</div>
					</div>

					<!-- 3D VIEWPORT CANVAS -->
					<div class="viewport-wrapper">
						<div class="viewport" bind:this={host}></div>
						<div class="viewport-hud-overlay">
							<span class="hud-chip active-chip">{active}</span>
							<span class="hud-chip status-chip">{viewer ? 'Active Renderer' : 'Awaiting Input'}</span>
						</div>
					</div>

					<!-- MATCHED VIEWPOINT GALLERY -->
					{#if snapshot || comparison}
						<div class="viewpoint-gallery">
							<div class="gallery-header">
								<h3>Matched Viewpoint Comparison</h3>
								<button type="button" class="btn-clear-images" onclick={() => { snapshot = ''; comparison = ''; }}>Clear captures</button>
							</div>
							<div class="gallery-grid">
								{#if snapshot}
									<figure class="gallery-item">
										<img src={snapshot} alt="Saved viewpoint reference" />
										<figcaption>Saved viewpoint reference</figcaption>
									</figure>
								{/if}
								{#if comparison}
									<figure class="gallery-item">
										<img src={comparison} alt="Comparison viewpoint" />
										<figcaption>Comparison viewpoint</figcaption>
									</figure>
								{/if}
							</div>
						</div>
					{/if}

					<!-- SCIENTIFIC LIMITATIONS ACCORDION -->
					<details class="definitions-accordion">
						<summary>Measurement definitions and limits</summary>
						<div class="definitions-content">
							<div class="definitions-grid">
								{#each Object.entries(definitions) as [key, value]}
									<div class="definition-row">
										<strong class="def-key">{key}</strong>
										<span class="def-val">{value}</span>
									</div>
								{/each}
							</div>
							<p class="def-footer-note">
								Cold browser/OS-cache trials require an external controlled restart and environment protocol.
								This button does not perform that operation. Use remembered camera before rendering to record
								the requested position/target in new trials; projection, unit scale and scene equivalence still require review.
							</p>
						</div>
					</details>
				</section>
			</div>
		</div>

		<!-- SECTION 3: ARCHITECT NOTES, EXPORTS & TRIALS HISTORY -->
		<section class="lab-card history-card">
			<div class="history-card-header">
				<div>
					<h2>3. Architect notes and history</h2>
					<p class="section-desc">Record qualitative evaluations, inspect scene telemetry, and export research-grade evidence.</p>
				</div>
				<div class="export-actions">
					<button class="btn-tool" onclick={exportJson}>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
						<span>Export JSON + provenance</span>
					</button>
					<button class="btn-tool" onclick={() => download('five-way-trials.csv', csv(trials), 'text/csv')}>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg>
						<span>Export raw CSV</span>
					</button>
				</div>
			</div>

			<!-- REVIEW FORM -->
			<div class="review-grid">
				<div class="review-inputs">
					<div class="field-row-2">
						<label class="form-field">
							<span class="field-label">Pseudonymous reviewer</span>
							<input bind:value={reviewer} placeholder="e.g. arch-eval-01" />
						</label>
						<label class="form-field">
							<span class="field-label">Visual rating (optional 1–5)</span>
							<input type="number" min="1" max="5" bind:value={rating} placeholder="1 to 5" />
						</label>
					</div>
					<label class="form-field full-width">
						<span class="field-label">Architect notes</span>
						<textarea rows="3" bind:value={notes} placeholder="Record qualitative architectural fidelity, texture fidelity, edge sharpness, or lighting remarks..."></textarea>
					</label>
					<button type="button" class="btn-primary btn-save-review" disabled={!trials.length} onclick={saveReview}>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
						<span>Save review on latest trial</span>
					</button>
				</div>

				<!-- TELEMETRY OBSERVATIONS VIEWER -->
				<div class="telemetry-box">
					{#if trials.length}
						<details class="observations-accordion" open>
							<summary>Latest structural observations (not source fidelity)</summary>
							<pre class="telemetry-pre">{JSON.stringify(trials[trials.length - 1].inspection ?? { status: 'NOT_RUN' }, null, 2)}</pre>
						</details>
					{:else}
						<div class="empty-telemetry">
							<span class="empty-telemetry-icon" aria-hidden="true">
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>
							</span>
							<p>Execute a trial to inspect live structural observations and GPU memory metrics.</p>
						</div>
					{/if}
				</div>
			</div>

			<!-- RETAINED TRIALS TABLE -->
			<div class="trials-ledger-container">
				<div class="ledger-header">
					<div class="ledger-title-group">
						<h3>Retained Trial Evidence Ledger</h3>
						<span class="trials-counter">{trials.length} trial{trials.length === 1 ? '' : 's'} recorded</span>
					</div>
					<p class="ledger-note">
						{trials.length} trials retained, including failures. Files stay in memory; history stores measurements only. Export JSON to back up history.
					</p>
				</div>

				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="scroll table-container" role="region" aria-label="Trials history table" tabindex="0">
					<table class="scientific-table">
						<thead>
							<tr>
								<th scope="col" class="th-num">Order</th>
								<th scope="col">Family</th>
								<th scope="col">Variant</th>
								<th scope="col">Mode</th>
								<th scope="col">Status</th>
								<th scope="col" class="th-num">First frame ms</th>
								<th scope="col" class="th-num">Ready ms</th>
								<th scope="col">Reason</th>
							</tr>
						</thead>
						<tbody>
							{#if trials.length === 0}
								<tr>
									<td colspan="8" class="empty-table-cell">No trials recorded yet. Load a representation to begin measuring.</td>
								</tr>
							{:else}
								{#each trials as t}
									<tr class:row-fail={t.status === 'FAIL'} class:row-pass={t.status === 'PASS'}>
										<td class="font-mono text-center font-bold">{t.order}</td>
										<td>{t.family}</td>
										<td>
											<span class="variant-pill">{blinded ? 'Sample ' + (CONDITION_IDS.indexOf(t.variant) + 1) : t.variant}</span>
										</td>
										<td><span class="mode-tag">{t.mode}</span></td>
										<td>
											<span class="status-pill" class:pill-pass={t.status === 'PASS'} class:pill-fail={t.status === 'FAIL'}>
												{t.status}
											</span>
										</td>
										<td class="font-mono text-right">{formatMs(t.firstMeaningfulFrameMs)}</td>
										<td class="font-mono text-right">{formatMs(t.fullyReadyMs)}</td>
										<td class="reason-cell">{t.reason ?? ''}</td>
									</tr>
								{/each}
							{/if}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	</main>
</div>

<style>
	/* ==========================================================================
	   FIVE-WAY WORKSPACE — SCIENTIFIC RESEARCH DESIGN SYSTEM
	   ========================================================================== */

	.lab-shell {
		width: min(1440px, 100%);
		margin: 0 auto;
		padding: 20px 24px 60px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	/* HEADER & TITLE */
	.lab-header {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 20px;
		padding-bottom: 16px;
		border-bottom: 1px solid var(--color-border);
	}

	.lab-badges {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 8px;
		flex-wrap: wrap;
	}

	.lab-protocol-pill {
		padding: 3px 8px;
		border-radius: 4px;
		background: var(--color-primary-soft);
		color: var(--color-primary-strong);
		font-size: 10px;
		font-weight: 800;
		letter-spacing: 0.1em;
	}

	.lab-badge-family,
	.lab-badge-dataset {
		padding: 3px 8px;
		border-radius: 4px;
		background: var(--color-surface-muted);
		color: var(--color-text-secondary);
		font-family: ui-monospace, monospace;
		font-size: 11px;
		border: 1px solid var(--color-border);
	}

	.lab-title-area h1 {
		margin: 0;
		font-size: clamp(22px, 2.4vw, 30px);
		font-weight: 800;
		letter-spacing: -0.03em;
		color: var(--color-text);
		line-height: 1.15;
	}

	.lab-subtitle {
		margin: 4px 0 0;
		color: var(--color-text-secondary);
		font-size: 13px;
		font-weight: 500;
	}

	.lab-header-actions {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-shrink: 0;
	}

	/* CARDS & PANELS */
	.lab-card {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: 10px;
		padding: 20px;
		box-shadow: var(--shadow-soft);
	}

	fieldset.lab-card {
		margin: 0;
	}

	.card-legend {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 14px;
		font-weight: 700;
		color: var(--color-text);
		padding: 0 6px;
	}

	.legend-step {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--color-primary-soft);
		color: var(--color-primary-strong);
		font-size: 11px;
		font-weight: 800;
	}

	/* SCIENTIFIC NOTICE CARD */
	.notice-card {
		display: flex;
		align-items: flex-start;
		gap: 14px;
		padding: 12px 16px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--color-info) 8%, var(--color-surface));
		border: 1px solid color-mix(in srgb, var(--color-info) 30%, var(--color-border));
		color: var(--color-text);
	}

	.notice-card.synthetic {
		background: color-mix(in srgb, var(--color-warning) 8%, var(--color-surface));
		border-color: color-mix(in srgb, var(--color-warning) 35%, var(--color-border));
	}

	.notice-icon {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		flex-shrink: 0;
		color: var(--color-info);
	}

	.notice-card.synthetic .notice-icon {
		color: var(--color-warning);
	}

	.notice-content p.notice {
		margin: 0;
		font-size: 12px;
		line-height: 1.5;
		color: var(--color-text);
	}

	/* STATUS HUD */
	.status-hud {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.status-indicator {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 14px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: 8px;
	}

	.status-dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--color-success);
		flex-shrink: 0;
	}

	.status-dot.busy {
		background: var(--color-warning);
		animation: pulse 1.2s infinite ease-in-out;
	}

	.status-dot.has-error {
		background: var(--color-danger);
	}

	@keyframes pulse {
		0%, 100% { opacity: 1; transform: scale(1); }
		50% { opacity: 0.4; transform: scale(0.85); }
	}

	.status-text {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--color-text);
	}

	.alert-box {
		margin: 0;
		padding: 10px 14px;
		background: color-mix(in srgb, var(--color-danger) 10%, var(--color-surface));
		border: 1px solid color-mix(in srgb, var(--color-danger) 30%, var(--color-border));
		border-radius: 8px;
		color: var(--color-danger);
		font-family: ui-monospace, monospace;
		font-size: 11px;
		white-space: pre-wrap;
	}

	/* LAB 2-COLUMN GRID */
	.lab-grid {
		display: grid;
		grid-template-columns: minmax(380px, 460px) minmax(0, 1fr);
		gap: 20px;
		align-items: start;
	}

	/* FORM CONTROLS */
	.form-section {
		display: flex;
		flex-direction: column;
		gap: 14px;
		margin-top: 14px;
	}

	.field-row-2 {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
	}

	.form-field {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.form-field.full-width {
		grid-column: 1 / -1;
	}

	.field-label {
		font-size: 11px;
		font-weight: 700;
		color: var(--color-text-secondary);
		letter-spacing: 0.02em;
	}

	input:not([type="file"]):not([type="checkbox"]),
	textarea {
		width: 100%;
		padding: 8px 10px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		border-radius: 6px;
		color: var(--color-text);
		font-size: 12px;
		transition: border-color 0.15s ease;
	}

	input:focus,
	textarea:focus {
		border-color: var(--color-primary);
		outline: none;
	}

	/* SOURCE BOX */
	.source-box {
		padding: 14px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		border-radius: 8px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.source-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.source-title-group {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.source-icon {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 6px;
		background: var(--color-primary-soft);
		color: var(--color-primary-strong);
	}

	.source-icon svg {
		width: 18px;
		height: 18px;
	}

	.source-title-group strong {
		display: block;
		font-size: 12px;
		color: var(--color-text);
	}

	.source-meta {
		font-size: 10px;
		color: var(--color-text-muted);
	}

	/* FILE BUTTON STYLING */
	.file-btn {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 6px 12px;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		background: var(--color-surface);
		color: var(--color-text);
		font-size: 11px;
		font-weight: 600;
		cursor: pointer;
		overflow: hidden;
		transition: border-color 0.15s ease, background 0.15s ease;
	}

	.file-btn:hover {
		border-color: var(--color-primary-border);
		background: var(--color-primary-soft);
		color: var(--color-primary-strong);
	}

	.file-btn input[type="file"] {
		position: absolute;
		top: 0;
		left: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}

	.file-btn.full-width {
		width: 100%;
	}

	/* CONDITIONS MATRIX STACK */
	.conditions-stack {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-top: 18px;
	}

	.conditions-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 4px;
	}

	.conditions-header h3 {
		margin: 0;
		font-size: 12px;
		font-weight: 800;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--color-text-muted);
	}

	.conditions-count {
		font-size: 11px;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.condition-card {
		border: 1px solid var(--color-border);
		border-radius: 8px;
		background: var(--color-surface);
		overflow: hidden;
		transition: border-color 0.15s ease;
	}

	.condition-card[open] {
		border-color: color-mix(in srgb, var(--color-primary) 35%, var(--color-border));
	}

	.condition-summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 14px;
		background: var(--color-surface-muted);
		cursor: pointer;
		user-select: none;
		list-style: none;
	}

	.condition-summary::-webkit-details-marker {
		display: none;
	}

	.condition-title-group {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.condition-badge {
		font-size: 10px;
		font-weight: 700;
		padding: 2px 6px;
		border-radius: 4px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		color: var(--color-text-secondary);
	}

	.condition-summary strong {
		font-size: 13px;
		color: var(--color-text);
	}

	.condition-body {
		padding: 14px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		border-top: 1px solid var(--color-border);
	}

	.condition-file-row {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.file-name-display {
		font-size: 11px;
		color: var(--color-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.field-grid-compact {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}

	.entry-receipt {
		padding: 10px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		border-radius: 6px;
		font-size: 11px;
	}

	.entry-receipt.has-issues {
		border-color: var(--color-danger);
		background: color-mix(in srgb, var(--color-danger) 8%, var(--color-surface));
	}

	.receipt-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		font-family: ui-monospace, monospace;
	}

	.receipt-bytes {
		font-weight: 700;
		color: var(--color-text);
	}

	.receipt-sha {
		font-size: 10px;
		color: var(--color-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.btn-validate {
		margin-top: 16px;
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 10px 16px;
		background: var(--color-primary);
		color: #fff;
		border: 1px solid var(--color-primary-strong);
		border-radius: 8px;
		font-size: 12px;
		font-weight: 700;
		cursor: pointer;
		transition: background 0.15s ease;
	}

	.btn-validate:hover:not(:disabled) {
		background: var(--color-primary-hover);
	}

	/* VIEWPORT CARD (RIGHT COLUMN) */
	.viewport-card {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.viewport-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 14px;
	}

	.viewport-header h2,
	.history-card-header h2 {
		margin: 0 0 4px;
		font-size: 18px;
		font-weight: 800;
		letter-spacing: -0.02em;
		color: var(--color-text);
	}

	.section-desc {
		margin: 0;
		font-size: 12px;
		color: var(--color-text-secondary);
		line-height: 1.5;
	}

	/* HUD BAR */
	.hud-bar {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		border-radius: 8px;
	}

	.representation-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.hud-label {
		font-size: 10px;
		font-weight: 800;
		letter-spacing: 0.08em;
		color: var(--color-text-muted);
	}

	.pill-group {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}

	.rep-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		background: var(--color-surface);
		color: var(--color-text);
		font-size: 11px;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.rep-btn:hover {
		border-color: var(--color-primary-border);
		background: var(--color-primary-soft);
	}

	.rep-btn.active {
		border-color: var(--color-primary);
		background: var(--color-primary);
		color: #fff;
	}

	.rep-indicator {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--color-text-muted);
	}

	.rep-btn.active .rep-indicator {
		background: #fff;
	}

	.hud-actions-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	.toggle-control {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		font-size: 12px;
		color: var(--color-text-secondary);
		cursor: pointer;
		user-select: none;
	}

	.toggle-control input[type="checkbox"] {
		width: 15px;
		height: 15px;
		accent-color: var(--color-primary);
		cursor: pointer;
	}

	.camera-tools-panel {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--color-border);
	}

	.camera-btn-group {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	/* VIEWPORT WRAPPER */
	.viewport-wrapper {
		position: relative;
		width: 100%;
		height: 520px;
		border-radius: 8px;
		overflow: hidden;
		border: 1px solid var(--color-border);
		background-color: var(--color-canvas);
		box-shadow: inset 0 2px 8px rgba(0, 0, 0, 0.08);
	}

	.viewport {
		width: 100%;
		height: 100%;
		display: block;
	}

	.viewport :global(canvas) {
		width: 100% !important;
		height: 100% !important;
		display: block;
		outline: none;
	}

	.viewport-hud-overlay {
		position: absolute;
		top: 12px;
		left: 12px;
		display: flex;
		align-items: center;
		gap: 6px;
		pointer-events: none;
	}

	.hud-chip {
		padding: 3px 8px;
		border-radius: 4px;
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		background: rgba(15, 23, 42, 0.75);
		color: #f8fafc;
		backdrop-filter: blur(8px);
		border: 1px solid rgba(255, 255, 255, 0.15);
	}

	.hud-chip.active-chip {
		background: var(--color-primary);
		color: #fff;
		border-color: var(--color-primary-strong);
	}

	/* VIEWPOINT GALLERY */
	.viewpoint-gallery {
		padding: 14px;
		border: 1px solid var(--color-border);
		border-radius: 8px;
		background: var(--color-surface-muted);
	}

	.gallery-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 10px;
	}

	.gallery-header h3 {
		margin: 0;
		font-size: 12px;
		font-weight: 700;
		color: var(--color-text);
	}

	.btn-clear-images {
		background: transparent;
		border: 0;
		color: var(--color-danger);
		font-size: 11px;
		cursor: pointer;
	}

	.gallery-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}

	.gallery-item {
		margin: 0;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		overflow: hidden;
		background: var(--color-surface);
	}

	.gallery-item img {
		display: block;
		width: 100%;
		height: 180px;
		object-fit: contain;
		background: var(--color-canvas);
	}

	.gallery-item figcaption {
		padding: 6px 10px;
		font-size: 10px;
		font-weight: 600;
		color: var(--color-text-secondary);
		border-top: 1px solid var(--color-border);
	}

	/* DEFINITIONS ACCORDION */
	.definitions-accordion {
		border: 1px solid var(--color-border);
		border-radius: 8px;
		padding: 10px 14px;
		background: var(--color-surface);
	}

	.definitions-accordion summary {
		cursor: pointer;
		font-size: 12px;
		font-weight: 700;
		color: var(--color-text-secondary);
	}

	.definitions-content {
		margin-top: 12px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.definitions-grid {
		display: grid;
		grid-template-columns: 1fr;
		gap: 8px;
	}

	.definition-row {
		display: grid;
		grid-template-columns: 140px minmax(0, 1fr);
		gap: 10px;
		font-size: 11px;
		padding: 6px 0;
		border-bottom: 1px solid var(--color-border);
	}

	.def-key {
		font-family: ui-monospace, monospace;
		color: var(--color-text);
	}

	.def-val {
		color: var(--color-text-secondary);
		line-height: 1.5;
	}

	.def-footer-note {
		margin: 6px 0 0;
		font-size: 11px;
		color: var(--color-text-muted);
		line-height: 1.5;
	}

	/* SECTION 3: ARCHITECT REVIEW & TRIALS */
	.history-card {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.history-card-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
	}

	.export-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.review-grid {
		display: grid;
		grid-template-columns: minmax(360px, 480px) minmax(0, 1fr);
		gap: 20px;
		align-items: start;
	}

	.review-inputs {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.btn-save-review {
		align-self: flex-start;
	}

	.telemetry-box {
		min-width: 0;
	}

	.observations-accordion {
		border: 1px solid var(--color-border);
		border-radius: 8px;
		padding: 10px 14px;
		background: var(--color-surface-muted);
	}

	.observations-accordion summary {
		font-size: 12px;
		font-weight: 700;
		color: var(--color-text);
		cursor: pointer;
	}

	.telemetry-pre {
		max-height: 220px;
		overflow: auto;
		margin: 10px 0 0;
		padding: 10px;
		border-radius: 6px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		font-family: ui-monospace, monospace;
		font-size: 11px;
		color: var(--color-text-secondary);
	}

	.empty-telemetry {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 30px 20px;
		border: 1px dashed var(--color-border);
		border-radius: 8px;
		color: var(--color-text-muted);
		text-align: center;
		font-size: 12px;
	}

	.empty-telemetry-icon svg {
		width: 32px;
		height: 32px;
		margin-bottom: 8px;
		opacity: 0.5;
	}

	/* TRIALS LEDGER TABLE */
	.trials-ledger-container {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.ledger-header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 14px;
		flex-wrap: wrap;
	}

	.ledger-title-group {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.ledger-title-group h3 {
		margin: 0;
		font-size: 14px;
		font-weight: 800;
		color: var(--color-text);
	}

	.trials-counter {
		padding: 2px 7px;
		border-radius: 4px;
		background: var(--color-primary-soft);
		color: var(--color-primary-strong);
		font-size: 10px;
		font-weight: 800;
	}

	.ledger-note {
		margin: 0;
		font-size: 11px;
		color: var(--color-text-muted);
	}

	.table-container {
		border: 1px solid var(--color-border);
		border-radius: 8px;
		overflow-x: auto;
		background: var(--color-surface);
	}

	.scientific-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 12px;
		text-align: left;
	}

	.scientific-table th {
		padding: 10px 14px;
		background: var(--color-surface-muted);
		border-bottom: 1px solid var(--color-border);
		color: var(--color-text-secondary);
		font-size: 10px;
		font-weight: 800;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		white-space: nowrap;
	}

	.scientific-table td {
		padding: 9px 14px;
		border-bottom: 1px solid var(--color-border);
		color: var(--color-text);
		vertical-align: middle;
	}

	.scientific-table tbody tr:last-child td {
		border-bottom: 0;
	}

	.scientific-table tbody tr:hover {
		background: var(--color-surface-muted);
	}

	.th-num {
		text-align: right;
	}

	.empty-table-cell {
		text-align: center;
		padding: 30px !important;
		color: var(--color-text-muted);
		font-style: italic;
	}

	.variant-pill {
		font-family: ui-monospace, monospace;
		font-size: 11px;
		font-weight: 600;
	}

	.mode-tag {
		padding: 2px 6px;
		border-radius: 4px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		font-size: 10px;
		font-weight: 600;
		color: var(--color-text-secondary);
	}

	.status-pill {
		display: inline-flex;
		align-items: center;
		padding: 2px 8px;
		border-radius: 999px;
		font-size: 10px;
		font-weight: 800;
		letter-spacing: 0.05em;
		background: var(--color-surface-muted);
		color: var(--color-text-muted);
	}

	.status-pill.pill-pass {
		background: color-mix(in srgb, var(--color-success) 14%, var(--color-surface));
		color: var(--color-success);
	}

	.status-pill.pill-fail {
		background: color-mix(in srgb, var(--color-danger) 14%, var(--color-surface));
		color: var(--color-danger);
	}

	.reason-cell {
		color: var(--color-danger);
		font-size: 11px;
		max-width: 200px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* GENERAL BUTTONS */
	.btn-primary {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 8px 14px;
		background: var(--color-primary);
		color: #fff;
		border: 1px solid var(--color-primary-strong);
		border-radius: 6px;
		font-size: 12px;
		font-weight: 700;
		cursor: pointer;
		transition: background 0.15s ease;
		white-space: nowrap;
	}

	.btn-primary:hover:not(:disabled) {
		background: var(--color-primary-hover);
	}

	.btn-primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.btn-subtle {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 12px;
		background: var(--color-surface);
		color: var(--color-text-secondary);
		border: 1px solid var(--color-border);
		border-radius: 6px;
		font-size: 12px;
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
		transition: all 0.15s ease;
		white-space: nowrap;
	}

	.btn-subtle:hover:not(:disabled) {
		border-color: var(--color-primary-border);
		color: var(--color-primary);
		background: var(--color-primary-soft);
	}

	.btn-tool {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		background: var(--color-surface);
		color: var(--color-text);
		border: 1px solid var(--color-border);
		border-radius: 6px;
		font-size: 11px;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.btn-tool:hover:not(:disabled) {
		border-color: var(--color-primary-border);
		color: var(--color-primary);
	}

	.btn-tool:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.btn-tool svg,
	.btn-primary svg,
	.btn-subtle svg {
		width: 14px;
		height: 14px;
	}

	/* BADGES */
	.badge {
		padding: 3px 8px;
		border-radius: 999px;
		font-size: 10px;
		font-weight: 800;
		letter-spacing: 0.05em;
		background: var(--color-surface-muted);
		color: var(--color-text-muted);
		border: 1px solid var(--color-border);
	}

	.badge-pass {
		background: color-mix(in srgb, var(--color-success) 14%, var(--color-surface));
		border-color: color-mix(in srgb, var(--color-success) 30%, var(--color-border));
		color: var(--color-success);
	}

	.badge-fail {
		background: color-mix(in srgb, var(--color-danger) 14%, var(--color-surface));
		border-color: color-mix(in srgb, var(--color-danger) 30%, var(--color-border));
		color: var(--color-danger);
	}

	.badge-notrun {
		background: var(--color-surface-muted);
		color: var(--color-text-muted);
	}

	.error {
		margin: 4px 0 0;
		color: var(--color-danger);
		font-size: 11px;
	}

	.font-mono {
		font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
	}

	/* RESPONSIVE DESIGN */
	@media (max-width: 1100px) {
		.lab-grid {
			grid-template-columns: 1fr;
		}

		.review-grid {
			grid-template-columns: 1fr;
		}

		.viewport-wrapper {
			height: 420px;
		}
	}

	@media (max-width: 768px) {
		.lab-shell {
			padding: 12px 14px 40px;
		}

		.lab-header {
			flex-direction: column;
			align-items: flex-start;
			gap: 14px;
		}

		.lab-header-actions {
			width: 100%;
			justify-content: flex-start;
			flex-wrap: wrap;
		}

		.lab-header-actions button,
		.lab-header-actions a {
			flex: 1 1 auto;
			justify-content: center;
		}

		.viewport-wrapper {
			height: 340px;
		}

		.field-row-2,
		.field-grid-compact,
		.gallery-grid {
			grid-template-columns: 1fr;
		}

		.hud-actions-row {
			flex-direction: column;
			align-items: flex-start;
		}

		.camera-btn-group {
			width: 100%;
		}

		.camera-btn-group button {
			flex: 1 1 auto;
			justify-content: center;
		}

		.export-actions {
			width: 100%;
		}

		.export-actions button {
			flex: 1 1 auto;
			justify-content: center;
		}
	}
</style>
