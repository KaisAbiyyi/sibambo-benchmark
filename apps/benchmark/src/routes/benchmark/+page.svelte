<script lang="ts">
	import { onMount } from 'svelte';
	import type { SceneProfile } from '@sibambo/contracts';
	import type { PreparedSceneViewport } from '@sibambo/viewport';
	import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
	import { exportDatasetJson, exportRunsCsv, importDataset, loadDataset, MAX_RESEARCH_DATASET_JSON_BYTES, saveRun } from '$lib/research/dataset';
	import { benchmarkFormats, finishBenchmark, loadBenchmark, observeBenchmark, relatedSource, simpleEvidence, type BenchmarkEngine } from '$lib/research/simple-benchmark';
	import { producerProfileForRun } from '$lib/research/producer-profile';
	import type { BenchmarkRun, ResearchDataset } from '$lib/research/types';

	let engine = $state<BenchmarkEngine>('e4');
	let profile = $state('exact');
	let artifact = $state<File | null>(null);
	let sidecar = $state<File | null>(null);
	let original = $state<File | null>(null);
	let performanceFile = $state<File | null>(null);
	let notes = $state('');
	let role = $state('');
	let experience = $state('');
	let consent = $state('');
	let includeImage = $state(false);
	let evidenceRevision = $state(0);
	let clientReady = $state(false);
	let busy = $state(false);
	let saving = $state(false);
	let saved = $state(false);
	let status = $state('');
	let error = $state('');
	let historyError = $state('');
	let host: HTMLDivElement;
	let viewport: PreparedSceneViewport | null = null;
	let controller: AbortController | null = null;
	let disposed = false;
	let loadStart = 0;
	let buildStart = 0;
	let run = $state.raw<BenchmarkRun | null>(null);
	let scenes = $state.raw<SceneProfile[]>([]);
	let sceneId = $state<string | null>(null);
	let dataset = $state.raw<ResearchDataset | null>(null);
	let query = $state('');
	let filterEngine = $state('');
	let filterProfile = $state('');
	let opened = $state('');

	let selected = $derived(dataset?.runs.find((item) => item.id === opened) ?? null);
	let history = $derived([...(dataset?.runs ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
	let profiles = $derived([...new Set(history.filter((item) => !filterEngine || item.engine === filterEngine).map(producerProfileForRun))].sort());
	let visible = $derived(
		history.filter(
			(item) =>
				(!filterEngine || item.engine === filterEngine) &&
				(!filterProfile || producerProfileForRun(item) === filterProfile) &&
				(item.modelId + ' ' + item.fileName).toLowerCase().includes(query.trim().toLowerCase())
		)
	);
	let source = $derived(selected ? relatedSource(selected) : null);
	let related = $derived(
		selected && source && selected.engine === 'e4' && ['exact', 'visual'].includes(selected.profile)
			? history.filter(
					(item) =>
						item.id !== selected?.id &&
						item.engine === 'e4' &&
						item.profile === (selected?.profile === 'exact' ? 'visual' : 'exact') &&
						relatedSource(item) === source
				)
			: []
	);
	let cameraReference = $derived(
		selected &&
			run &&
			selected.engine === 'e4' &&
			run.engine === 'e4' &&
			((selected.profile === 'exact' && run.profile === 'visual') ||
				(selected.profile === 'visual' && run.profile === 'exact')) &&
			source &&
			source === relatedSource(run) &&
			selected.diagnostics.activeSceneId === sceneId
			? selected.renderer?.camera
			: null
	);

	const message = (cause: unknown) => (cause instanceof Error ? cause.message : 'The operation could not be completed.');
	const fileFrom = (event: Event) => (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
	const show = (value: unknown) =>
		typeof value === 'number'
			? value.toLocaleString('en-US', { maximumFractionDigits: 2 })
			: typeof value === 'string'
				? value
				: 'NOT_RUN';

	onMount(() => {
		refreshHistory();
		clientReady = true;
		window.addEventListener('storage', refreshHistory);
		return () => {
			disposed = true;
			resetViewport();
			window.removeEventListener('storage', refreshHistory);
		};
	});

	function refreshHistory() {
		try {
			dataset = loadDataset();
			historyError = '';
		} catch (cause) {
			historyError = message(cause);
		}
	}

	function resetViewport() {
		controller?.abort();
		controller = null;
		viewport?.dispose();
		viewport = null;
		run = null;
		scenes = [];
		sceneId = null;
		saved = false;
		status = '';
		error = '';
	}

	function changeEngine(event: Event) {
		engine = (event.currentTarget as HTMLSelectElement).value as BenchmarkEngine;
		profile = benchmarkFormats[engine].profiles[0];
		artifact = null;
		clearModelEvidence();
		resetViewport();
	}

	function changeArtifact(event: Event) {
		if (artifact) clearModelEvidence();
		artifact = fileFrom(event);
		resetViewport();
	}

	function clearModelEvidence() {
		sidecar = null;
		original = null;
		performanceFile = null;
		notes = '';
		role = '';
		experience = '';
		consent = '';
		includeImage = false;
		evidenceRevision += 1;
	}

	async function load() {
		if (!artifact || busy || saving) return;
		resetViewport();
		const request = new AbortController();
		controller = request;
		busy = true;
		status = 'Reading the selected artifact…';
		try {
			const loaded = await loadBenchmark(engine, profile, artifact, sidecar, request.signal, (progress) => {
				if (!request.signal.aborted) status = progress;
			});
			const { PreparedSceneViewport: Viewport } = await import('@sibambo/viewport');
			request.signal.throwIfAborted();
			scenes = loaded.model.scenes;
			sceneId = (scenes.find((scene) => scene.id === loaded.model.activeSceneId) ?? scenes[0])?.id ?? null;
			loadStart = loaded.loadStart;
			buildStart = performance.now();
			const target = await Viewport.mount(host, {
				scene: loaded.model.preparedRuntimeScene,
				appearance: loaded.model.appearance,
				scenes,
				activeSceneId: sceneId ?? undefined,
				clipPlanes: loaded.model.clipPlanes,
				encodingProfile: 'bounds' in loaded.model ? loaded.model.encodingContract?.profile : undefined
			});
			if (request.signal.aborted) {
				target.dispose();
				return;
			}
			viewport = target;
			run = loaded.run;
			status = 'Waiting for the first settled renderer frame…';
			target.setOnReady((observation) => {
				if (viewport !== target || !run || request.signal.aborted) return;
				run = observeBenchmark(run, observation, loadStart, buildStart, sceneId);
				status = 'Renderer ready';
			});
		} catch (cause) {
			if (!request.signal.aborted) {
				error = message(cause);
				status = '';
			}
		} finally {
			if (controller === request) busy = false;
		}
	}

	function changeScene(event: Event) {
		const next = scenes.find((scene) => scene.id === (event.currentTarget as HTMLSelectElement).value);
		if (!viewport || !next) return;
		sceneId = next.id;
		viewport.setScene(next);
	}

	function applySavedCamera() {
		const camera = cameraReference as { position?: { x: number; y: number; z: number }; target?: { x: number; y: number; z: number } } | null;
		if (!viewport || !camera?.position || !camera.target) return;
		const { position, target } = camera;
		if (![position.x, position.y, position.z, target.x, target.y, target.z].every(Number.isFinite)) return;
		const pose = viewport.getCameraPose();
		pose.position.set(position.x, position.y, position.z);
		pose.target.set(target.x, target.y, target.z);
		viewport.setCameraPose(pose);
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!run || run.status !== 'ready' || !viewport || saved || saving || busy) return;
		saving = true;
		error = '';
		try {
			const capture = includeImage ? viewport.captureWithObservation() : null;
			const observation = capture?.observation ?? viewport.observe();
			const measured = observeBenchmark(run, observation, loadStart, buildStart, sceneId);
			const screenshot = capture && capture.screenshot.length <= 400_000 ? capture.screenshot : null;
			const record = await finishBenchmark(
				{
					...measured,
					screenshot,
					warnings: [
						...measured.warnings,
						...(capture && !screenshot ? ['Viewport image exceeded the local evidence limit and was omitted.'] : [])
					]
				},
				original,
				performanceFile,
				{
					notes: notes.trim(),
					role: role.trim() || null,
					experience: experience.trim() || null,
					consentRecorded: consent === '' ? null : consent === 'yes'
				}
			);
			if (disposed) return;
			dataset = saveRun(record);
			run = record;
			opened = record.id;
			saved = true;
			status = 'Benchmark saved on this browser.';
		} catch (cause) {
			if (!disposed) error = message(cause);
		} finally {
			saving = false;
		}
	}

	function download(format: 'json' | 'csv') {
		if (!dataset) return;
		historyError = '';
		try {
			const filtered = {
				...dataset,
				runs: visible,
				evaluations: dataset.evaluations.filter((evaluation) => visible.some((item) => item.id === evaluation.runId))
			};
			const data =
				format === 'json'
					? exportDatasetJson(filtered)
					: exportRunsCsv(filtered, [
							['artifactFormat', (item) => item.diagnostics.artifactFormat ?? item.provenance?.artifact.format],
							['activeSceneId', (item) => item.diagnostics.activeSceneId],
							['camera', (item) => (item.renderer?.camera ? JSON.stringify(item.renderer.camera) : null)],
							['sourceBinding', (item) => simpleEvidence(item)?.sourceBinding],
							['selectedOriginalSha256', (item) => simpleEvidence(item)?.original?.sha256],
							['sizeReductionBytes', (item) => item.measurements.sizeReductionBytes],
							['sizeReductionPercent', (item) => item.measurements.sizeReductionPercent],
							['performanceReceiptSha256', (item) => simpleEvidence(item)?.performance?.sha256],
							['producerWallClockMs', (item) => item.measurements.producerWallClockMs],
							[
								'producerStageMs',
								(item) => {
									const stages = simpleEvidence(item)?.performance?.producerStageMs;
									return stages ? JSON.stringify(stages) : null;
								}
							],
							['visualNotes', (item) => simpleEvidence(item)?.review.notes],
							['reviewerRole', (item) => simpleEvidence(item)?.review.role],
							['reviewerExperience', (item) => simpleEvidence(item)?.review.experience],
							['consentRecorded', (item) => simpleEvidence(item)?.review.consentRecorded]
						]);
			const url = URL.createObjectURL(
				new Blob([data], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' })
			);
			const link = document.createElement('a');
			link.href = url;
			link.download = 'sibambo-benchmarks.' + format;
			link.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch (cause) {
			historyError = message(cause);
		}
	}

	async function importHistory(event: Event) {
		const file = fileFrom(event);
		(event.currentTarget as HTMLInputElement).value = '';
		if (!file) return;
		historyError = '';
		try {
			if (file.size > MAX_RESEARCH_DATASET_JSON_BYTES) throw new Error('Dataset JSON exceeds 16 MiB.');
			const raw = await file.text();
			if (!disposed) dataset = importDataset(raw);
		} catch (cause) {
			if (!disposed) historyError = message(cause);
		}
	}
</script>

<svelte:head>
	<title>New benchmark · Sibambo</title>
	<meta name="description" content="Capture, observe, evaluate and save model benchmarks in your browser." />
</svelte:head>

<div data-app="benchmark">
	<BenchmarkHeader current="benchmark" />

	<main class="benchmark-shell">
		<!-- HEADER -->
		<header class="benchmark-header">
			<div class="benchmark-title-group">
				<div class="engine-badge-stack">
					<span class="protocol-pill">BENCHMARK STUDIO</span>
					<span class="engine-pill active-engine">{engine.toUpperCase()}</span>
					<span class="format-pill">{benchmarkFormats[engine].label}</span>
				</div>
				<h1>New benchmark</h1>
				<p class="benchmark-subtitle">Load a model, review its appearance, and record verified rendering observations locally.</p>
			</div>
		</header>

		<!-- WORKSTATION FORM -->
		<form onsubmit={save} class="benchmark-form">
			<div class="studio-grid">
				<!-- LEFT COLUMN: MODEL SETUP & REVIEW -->
				<div class="studio-col-left">
					<!-- STEP 1: MODEL & EVIDENCE -->
					<fieldset class="studio-card" disabled={!clientReady || busy || saving}>
						<legend class="card-legend">
							<span class="legend-num">1</span>
							<span>Model and evidence</span>
						</legend>

						<div class="fields-grid-2">
							<label class="form-field">
								<span class="field-label">Evolution</span>
								<select value={engine} onchange={changeEngine}>
									<option value="e2">E2</option>
									<option value="e3">E3</option>
									<option value="e4">E4</option>
								</select>
							</label>

							<label class="form-field">
								<span class="field-label">Fidelity profile</span>
								<select bind:value={profile} onchange={resetViewport}>
									{#each benchmarkFormats[engine].profiles as option}
										<option value={option}>{option === 'auto' ? 'Auto-detect' : option}</option>
									{/each}
								</select>
							</label>
						</div>

						<p class="format-note">Artifact format: <strong>{benchmarkFormats[engine].label}</strong></p>

						<!-- MODEL ARTIFACT PICKER -->
						<div class="artifact-dropzone">
							{#key engine}
								<label class="file-picker-label">
									<span class="field-label">Model artifact</span>
									<div class="dropzone-box">
										<span class="dropzone-icon" aria-hidden="true">
											<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
										</span>
										<div class="dropzone-text">
											<strong>{artifact?.name || 'Choose artifact file'}</strong>
											<span>Accepts {benchmarkFormats[engine].accept}</span>
										</div>
									</div>
									<input type="file" accept={benchmarkFormats[engine].accept} onchange={changeArtifact} />
								</label>
							{/key}
						</div>

						<!-- OPTIONAL EVIDENCE ACCORDION -->
						{#key evidenceRevision}
							<details class="evidence-accordion">
								<summary>Optional research evidence (provenance, SKP, receipt)</summary>
								<div class="evidence-accordion-content">
									<label class="form-field">
										<span class="field-label">Provenance sidecar (optional)</span>
										<input type="file" accept=".json,application/json" onchange={(event) => { sidecar = fileFrom(event); resetViewport(); }} />
									</label>
									<label class="form-field">
										<span class="field-label">Original SKP (optional)</span>
										<input type="file" accept=".skp" onchange={(event) => (original = fileFrom(event))} />
									</label>
									<label class="form-field">
										<span class="field-label">performance.json (optional)</span>
										<input type="file" accept=".json,application/json" onchange={(event) => (performanceFile = fileFrom(event))} />
									</label>
								</div>
							</details>
						{/key}

						<button type="button" class="btn-primary btn-load" disabled={!artifact || busy} onclick={load}>
							{#if busy}
								<span class="spinner" aria-hidden="true"></span>
								<span>Loading model…</span>
							{:else}
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>
								<span>Load model</span>
							{/if}
						</button>
					</fieldset>

					<!-- STEP 2: VISUAL REVIEW -->
					<fieldset class="studio-card" disabled={!clientReady || saving || saved}>
						<legend class="card-legend">
							<span class="legend-num">2</span>
							<span>Visual review</span>
						</legend>

						<label class="form-field full-width">
							<span class="field-label">Visual Notes / Architect Review</span>
							<textarea rows="4" maxlength="12000" bind:value={notes} placeholder="Document qualitative evaluation, material fidelity, texture rendering, edge completeness..."></textarea>
						</label>

						<details class="review-details-accordion">
							<summary>Optional review details</summary>
							<div class="review-details-content">
								<div class="fields-grid-2">
									<label class="form-field">
										<span class="field-label">Reviewer role</span>
										<input maxlength="120" bind:value={role} placeholder="e.g. Lead Architect" />
									</label>
									<label class="form-field">
										<span class="field-label">Reviewer experience</span>
										<input maxlength="120" bind:value={experience} placeholder="e.g. 10+ years SketchUp" />
									</label>
								</div>
								<div class="fields-grid-2">
									<label class="form-field">
										<span class="field-label">Consent recorded</span>
										<select bind:value={consent}>
											<option value="">Unspecified</option>
											<option value="yes">Yes</option>
											<option value="no">No</option>
										</select>
									</label>
									<label class="inline-checkbox-label">
										<input type="checkbox" bind:checked={includeImage} />
										<span>Include viewport image</span>
									</label>
								</div>
							</div>
						</details>

						<button type="submit" class="btn-primary btn-save" disabled={run?.status !== 'ready' || saved || busy || saving}>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
							<span>Save Benchmark</span>
						</button>

						<div class="form-status-area">
							{#if status}<p class="status-msg" role="status">{status}</p>{/if}
							{#if error}<p class="alert-msg" role="alert">{error}</p>{/if}
						</div>
					</fieldset>
				</div>

				<!-- RIGHT COLUMN: 3D PREVIEW & TELEMETRY -->
				<div class="studio-col-right">
					<div class="studio-card preview-card">
						<div class="preview-toolbar">
							<div class="preview-title-group">
								<h2>3D Model Preview</h2>
								<span class="badge" class:badge-pass={run?.status === 'ready'} class:badge-notrun={!run}>
									{run?.status === 'ready' ? 'Renderer Ready' : 'Standby'}
								</span>
							</div>

							<div class="preview-controls-row">
								{#if scenes.length > 1}
									<label class="scene-picker-label">
										<span class="scene-label-text">Scene</span>
										<select value={sceneId ?? ''} onchange={changeScene} disabled={saving || saved}>
											{#each scenes as scene}
												<option value={scene.id}>{scene.name || scene.id}</option>
											{/each}
										</select>
									</label>
								{/if}
								{#if cameraReference && !saved}
									<button type="button" class="btn-subtle btn-camera" onclick={applySavedCamera}>
										<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 4v6h6M23 20v-6h-6"/><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15"/></svg>
										<span>Apply saved camera position and target</span>
									</button>
								{/if}
							</div>
						</div>

						<!-- 3D CANVAS -->
						<div class="canvas-wrapper">
							<div class="canvas" bind:this={host} aria-label="Model preview"></div>
						</div>

						<!-- LIVE MODEL TELEMETRY -->
						{#if run}
							<div class="telemetry-panel">
								<div class="telemetry-header">
									<div class="telemetry-title">
										<strong>{run.modelId}</strong>
										<span class="telemetry-profile">Fidelity profile {producerProfileForRun(run)}</span>
										<span class="evidence-tag" class:tag-provenance={run.evidenceLevel === 'provenance-matched'}>
											{run.evidenceLevel === 'provenance-matched' ? 'Provenance matched' : 'File-only'}
										</span>
									</div>
								</div>
								<div class="telemetry-stats-grid">
									<div class="stat-cell">
										<span class="stat-label">Artifact size</span>
										<strong class="stat-val font-mono">{show(run.measurements.fileBytes)} B</strong>
									</div>
									<div class="stat-cell">
										<span class="stat-label">First frame</span>
										<strong class="stat-val font-mono">{show(run.measurements.firstFrameFromLoadMs)} ms</strong>
									</div>
									<div class="stat-cell">
										<span class="stat-label">Ready</span>
										<strong class="stat-val font-mono">{show(run.measurements.readyFromLoadMs)} ms</strong>
									</div>
								</div>
								{#each run.warnings as warning}
									<p class="warning-callout">{warning}</p>
								{/each}
							</div>
						{:else}
							<div class="empty-canvas-note">
								<span>Select and load a model artifact to inspect in 3D.</span>
							</div>
						{/if}
					</div>
				</div>
			</div>
		</form>

		<!-- SECTION 3: BENCHMARK HISTORY & ARCHIVE -->
		<section class="studio-card history-section" aria-labelledby="history">
			<div class="history-header">
				<div>
					<h2 id="history">Benchmark History</h2>
					<p class="section-desc">Search, filter, inspect, and export stored browser-local benchmark runs.</p>
				</div>
				<div class="history-actions-row">
					<button type="button" class="btn-tool" disabled={!visible.length} onclick={() => download('json')}>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
						<span>Export JSON</span>
					</button>
					<button type="button" class="btn-tool" disabled={!visible.length} onclick={() => download('csv')}>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg>
						<span>Export CSV</span>
					</button>
					<label class="file-btn import-history-btn">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
						<span>Import dataset JSON</span>
						<input type="file" accept=".json,application/json" disabled={!clientReady} onchange={importHistory} />
					</label>
				</div>
			</div>

			<!-- SEARCH & FILTERS BAR -->
			<div class="filters-bar">
				<label class="search-field">
					<span class="field-label">Search model</span>
					<div class="search-input-wrap">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
						<input type="search" bind:value={query} placeholder="Filter by model ID or file name..." />
					</div>
				</label>
				<label class="form-field filter-field">
					<span class="field-label">Filter evolution</span>
					<select bind:value={filterEngine} onchange={() => (filterProfile = '')}>
						<option value="">All</option>
						<option value="e1">E1</option>
						<option value="e2">E2</option>
						<option value="e3">E3</option>
						<option value="e4">E4</option>
					</select>
				</label>
				<label class="form-field filter-field">
					<span class="field-label">Filter profile</span>
					<select bind:value={filterProfile}>
						<option value="">All</option>
						{#each profiles as item}
							<option value={item}>{item}</option>
						{/each}
					</select>
				</label>
			</div>

			{#if historyError}
				<p class="alert-box" role="alert">{historyError}</p>
			{/if}

			<!-- RUNS ARCHIVE & INSPECTOR -->
			<div class="history-archive-grid">
				<!-- LIST OF RUNS -->
				<div class="runs-list-col">
					<span class="runs-list-title">Saved Runs ({visible.length})</span>
					{#if visible.length}
						<ul class="history">
							{#each visible as item (item.id)}
								<li>
									<button
										type="button"
										class="run-list-item-btn"
										class:selected-run={opened === item.id}
										aria-pressed={opened === item.id}
										onclick={() => (opened = item.id)}
									>
										<div class="run-item-content">
											<span class="run-item-main">{item.modelId} · {item.engine.toUpperCase()} · {producerProfileForRun(item)} · {new Date(item.createdAt).toLocaleString()}</span>
										</div>
									</button>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="empty-runs-msg">No saved runs match these filters.</p>
					{/if}
				</div>

				<!-- INSPECTOR ARTICLE -->
				<div class="run-inspector-col">
					{#if selected}
						{@const evidence = simpleEvidence(selected)}
						<article class="selected-run-card" aria-label="Saved benchmark">
							<div class="run-card-header">
								<div>
									<span class="inspector-badge">{selected.engine.toUpperCase()} RUN EVIDENCE</span>
									<h3>{selected.modelId} · {producerProfileForRun(selected)}</h3>
								</div>
								<span class="date-badge">{new Date(selected.createdAt).toLocaleString()}</span>
							</div>

							<div class="run-notes-box">
								<span class="notes-header">ARCHITECT NOTES</span>
								<p class="notes">{evidence?.review.notes || 'No visual notes recorded.'}</p>
							</div>

							<div class="inspector-metrics-grid">
								<div class="metric-tile">
									<span class="metric-name">Artifact size</span>
									<strong class="font-mono">{show(selected.measurements.fileBytes)} B</strong>
								</div>
								<div class="metric-tile">
									<span class="metric-name">Original size</span>
									<strong class="font-mono">{show(selected.measurements.sourceBytes)} B</strong>
								</div>
								<div class="metric-tile">
									<span class="metric-name">Size reduction</span>
									<strong class="font-mono">{show(selected.measurements.sizeReductionPercent)}{typeof selected.measurements.sizeReductionPercent === 'number' ? '%' : ''}</strong>
								</div>
								<div class="metric-tile">
									<span class="metric-name">Producer time</span>
									<strong class="font-mono">{show(selected.measurements.producerWallClockMs)} ms</strong>
								</div>
								<div class="metric-tile">
									<span class="metric-name">Ready from load</span>
									<strong class="font-mono">{show(selected.measurements.readyFromLoadMs)} ms</strong>
								</div>
							</div>

							<div class="sha-box">
								<span class="sha-label">Artifact SHA-256</span>
								<code>{selected.artifactSha256 ?? 'NOT_RUN'}</code>
							</div>

							{#each selected.warnings as warning}
								<p class="warning-callout">{warning}</p>
							{/each}

							{#if selected.screenshot}
								<div class="inspector-screenshot-wrap">
									<span class="notes-header">SAVED VIEWPORT CAPTURE</span>
									<img src={selected.screenshot} alt="Saved benchmark viewport" />
								</div>
							{/if}

							{#if related.length}
								<div class="related-runs-panel">
									<h4>Related Exact / Visual runs by source SHA-256</h4>
									<div class="related-btn-group">
										{#each related as item (item.id)}
											<button type="button" class="btn-subtle" onclick={() => (opened = item.id)}>
												<span>{item.profile} · {show(item.measurements.fileBytes)} bytes · {new Date(item.createdAt).toLocaleString()}</span>
											</button>
										{/each}
									</div>
								</div>
							{/if}
						</article>
					{:else}
						<div class="no-selection-placeholder">
							<span class="placeholder-icon" aria-hidden="true">
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
							</span>
							<p>Select a saved benchmark run from the list to inspect its recorded metrics and evidence.</p>
						</div>
					{/if}
				</div>
			</div>
		</section>
	</main>
</div>

<style>
	/* ==========================================================================
	   ONE-FORM BENCHMARK — SCIENTIFIC RESEARCH DESIGN SYSTEM
	   ========================================================================== */

	.benchmark-shell {
		width: min(1380px, 100%);
		margin: 0 auto;
		padding: 20px 24px 60px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.benchmark-header {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
		padding-bottom: 16px;
		border-bottom: 1px solid var(--color-border);
	}

	.engine-badge-stack {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 8px;
		flex-wrap: wrap;
	}

	.protocol-pill {
		padding: 3px 8px;
		border-radius: 4px;
		background: var(--color-primary-soft);
		color: var(--color-primary-strong);
		font-size: 10px;
		font-weight: 800;
		letter-spacing: 0.1em;
	}

	.engine-pill {
		padding: 3px 8px;
		border-radius: 4px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		color: var(--color-text);
		font-size: 11px;
		font-weight: 700;
	}

	.format-pill {
		padding: 3px 8px;
		border-radius: 4px;
		background: var(--color-surface-muted);
		color: var(--color-text-secondary);
		font-size: 11px;
		font-family: ui-monospace, monospace;
	}

	.benchmark-title-group h1 {
		margin: 0;
		font-size: clamp(22px, 2.4vw, 30px);
		font-weight: 800;
		letter-spacing: -0.03em;
		color: var(--color-text);
		line-height: 1.15;
	}

	.benchmark-subtitle {
		margin: 4px 0 0;
		color: var(--color-text-secondary);
		font-size: 13px;
	}

	/* STUDIO GRID */
	.studio-grid {
		display: grid;
		grid-template-columns: minmax(360px, 460px) minmax(0, 1fr);
		gap: 20px;
		align-items: start;
	}

	.studio-col-left {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.studio-card {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: 10px;
		padding: 20px;
		box-shadow: var(--shadow-soft);
	}

	fieldset.studio-card {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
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

	.legend-num {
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

	.fields-grid-2 {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
		align-items: end;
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
	textarea,
	select {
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
	textarea:focus,
	select:focus {
		border-color: var(--color-primary);
		outline: none;
	}

	.format-note {
		margin: 0;
		font-size: 11px;
		color: var(--color-text-muted);
	}

	/* ARTIFACT DROPZONE */
	.artifact-dropzone {
		position: relative;
	}

	.file-picker-label {
		display: flex;
		flex-direction: column;
		gap: 6px;
		cursor: pointer;
	}

	.file-picker-label input[type="file"] {
		position: absolute;
		top: 0;
		left: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}

	.dropzone-box {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 14px;
		border: 1px dashed var(--color-border);
		border-radius: 8px;
		background: var(--color-surface-muted);
		transition: all 0.15s ease;
	}

	.dropzone-box:hover {
		border-color: var(--color-primary);
		background: var(--color-primary-soft);
	}

	.dropzone-icon {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 6px;
		background: var(--color-surface);
		color: var(--color-primary);
		flex-shrink: 0;
	}

	.dropzone-icon svg {
		width: 18px;
		height: 18px;
	}

	.dropzone-text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		overflow: hidden;
	}

	.dropzone-text strong {
		font-size: 12px;
		color: var(--color-text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.dropzone-text span {
		font-size: 10px;
		color: var(--color-text-muted);
	}

	/* ACCORDIONS */
	.evidence-accordion,
	.review-details-accordion {
		border: 1px solid var(--color-border);
		border-radius: 6px;
		padding: 8px 12px;
		background: var(--color-surface-muted);
	}

	.evidence-accordion summary,
	.review-details-accordion summary {
		cursor: pointer;
		font-size: 11px;
		font-weight: 700;
		color: var(--color-text-secondary);
	}

	.evidence-accordion-content,
	.review-details-content {
		margin-top: 10px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.inline-checkbox-label {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 12px;
		color: var(--color-text-secondary);
		cursor: pointer;
		user-select: none;
		min-height: 36px;
	}

	.inline-checkbox-label input[type="checkbox"] {
		width: 16px;
		height: 16px;
		accent-color: var(--color-primary);
	}

	.form-status-area {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.status-msg {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--color-text);
	}

	.alert-msg {
		margin: 0;
		font-size: 12px;
		color: var(--color-danger);
		font-weight: 600;
	}

	/* RIGHT COLUMN: PREVIEW */
	.preview-card {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.preview-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
		flex-wrap: wrap;
	}

	.preview-title-group {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.preview-title-group h2 {
		margin: 0;
		font-size: 16px;
		font-weight: 800;
		color: var(--color-text);
	}

	.preview-controls-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.scene-picker-label {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.scene-label-text {
		font-size: 11px;
		font-weight: 700;
		color: var(--color-text-secondary);
	}

	.scene-picker-label select {
		padding: 5px 8px;
		font-size: 11px;
		width: auto;
		min-width: 120px;
	}

	/* CANVAS WRAPPER */
	.canvas-wrapper {
		position: relative;
		width: 100%;
		height: 440px;
		border-radius: 8px;
		overflow: hidden;
		border: 1px solid var(--color-border);
		background-color: var(--color-canvas);
		box-shadow: inset 0 2px 8px rgba(0, 0, 0, 0.08);
	}

	.canvas {
		width: 100%;
		height: 100%;
		display: block;
	}

	.canvas :global(canvas) {
		width: 100% !important;
		height: 100% !important;
		display: block;
		outline: none;
	}

	.empty-canvas-note {
		text-align: center;
		padding: 10px;
		font-size: 12px;
		color: var(--color-text-muted);
	}

	/* TELEMETRY PANEL */
	.telemetry-panel {
		padding: 14px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		border-radius: 8px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.telemetry-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.telemetry-title {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.telemetry-title strong {
		font-size: 13px;
		color: var(--color-text);
	}

	.telemetry-profile {
		font-size: 11px;
		color: var(--color-text-secondary);
	}

	.evidence-tag {
		padding: 2px 6px;
		border-radius: 4px;
		font-size: 10px;
		font-weight: 700;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		color: var(--color-text-muted);
	}

	.evidence-tag.tag-provenance {
		background: var(--color-primary-soft);
		border-color: var(--color-primary-border);
		color: var(--color-primary-strong);
	}

	.telemetry-stats-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}

	.stat-cell {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 8px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: 6px;
	}

	.stat-label {
		font-size: 10px;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.stat-val {
		font-size: 13px;
		color: var(--color-text);
	}

	.warning-callout {
		margin: 0;
		padding: 6px 10px;
		background: color-mix(in srgb, var(--color-warning) 10%, var(--color-surface));
		border-left: 3px solid var(--color-warning);
		font-size: 11px;
		color: var(--color-text-secondary);
	}

	/* SECTION 3: HISTORY */
	.history-section {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.history-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}

	.history-header h2 {
		margin: 0 0 4px;
		font-size: 18px;
		font-weight: 800;
		color: var(--color-text);
	}

	.section-desc {
		margin: 0;
		font-size: 12px;
		color: var(--color-text-secondary);
	}

	.history-actions-row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	/* FILTERS BAR */
	.filters-bar {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(130px, 1fr) minmax(130px, 1fr);
		gap: 12px;
		align-items: end;
		padding: 12px 14px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		border-radius: 8px;
	}

	.search-input-wrap {
		position: relative;
		display: flex;
		align-items: center;
	}

	.search-input-wrap svg {
		position: absolute;
		left: 10px;
		width: 14px;
		height: 14px;
		color: var(--color-text-muted);
		pointer-events: none;
	}

	.search-input-wrap input {
		padding-left: 30px;
	}

	.history-archive-grid {
		display: grid;
		grid-template-columns: minmax(280px, 340px) minmax(0, 1fr);
		gap: 18px;
		align-items: start;
	}

	.runs-list-col {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.runs-list-title {
		font-size: 11px;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--color-text-muted);
	}

	.history {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 0;
		margin: 0;
		list-style: none;
		max-height: 480px;
		overflow-y: auto;
	}

	.run-list-item-btn {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 10px 12px;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		background: var(--color-surface);
		text-align: left;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.run-list-item-btn:hover {
		border-color: var(--color-primary-border);
		background: var(--color-primary-soft);
	}

	.run-list-item-btn.selected-run {
		border-color: var(--color-primary);
		background: color-mix(in srgb, var(--color-primary) 8%, var(--color-surface));
		box-shadow: inset 3px 0 0 var(--color-primary);
	}

	.empty-runs-msg {
		margin: 0;
		padding: 20px;
		border: 1px dashed var(--color-border);
		border-radius: 6px;
		text-align: center;
		color: var(--color-text-muted);
		font-size: 11px;
	}

	/* SELECTED RUN INSPECTOR CARD */
	.selected-run-card {
		padding: 16px;
		border: 1px solid var(--color-border);
		border-radius: 8px;
		background: var(--color-surface);
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.run-card-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding-bottom: 10px;
		border-bottom: 1px solid var(--color-border);
	}

	.inspector-badge {
		display: block;
		font-size: 9px;
		font-weight: 800;
		letter-spacing: 0.08em;
		color: var(--color-primary);
		margin-bottom: 2px;
	}

	.run-card-header h3 {
		margin: 0;
		font-size: 15px;
		font-weight: 800;
		color: var(--color-text);
	}

	.date-badge {
		font-size: 10px;
		color: var(--color-text-muted);
	}

	.run-notes-box {
		padding: 10px;
		background: var(--color-surface-muted);
		border-radius: 6px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.notes-header {
		font-size: 9px;
		font-weight: 800;
		letter-spacing: 0.08em;
		color: var(--color-text-muted);
	}

	.notes {
		margin: 0;
		font-size: 11px;
		color: var(--color-text);
		white-space: pre-wrap;
		line-height: 1.5;
	}

	.inspector-metrics-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
		gap: 8px;
	}

	.metric-tile {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 8px 10px;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border);
		border-radius: 6px;
	}

	.metric-name {
		font-size: 9px;
		font-weight: 700;
		text-transform: uppercase;
		color: var(--color-text-muted);
		letter-spacing: 0.04em;
	}

	.metric-tile strong {
		font-size: 12px;
		color: var(--color-text);
	}

	.sha-box {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 8px 10px;
		background: var(--color-surface-muted);
		border-radius: 6px;
	}

	.sha-label {
		font-size: 9px;
		font-weight: 800;
		letter-spacing: 0.06em;
		color: var(--color-text-muted);
	}

	.sha-box code {
		font-family: ui-monospace, monospace;
		font-size: 11px;
		color: var(--color-text-secondary);
		overflow-wrap: anywhere;
	}

	.inspector-screenshot-wrap {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.inspector-screenshot-wrap img {
		max-width: 100%;
		height: auto;
		max-height: 280px;
		object-fit: contain;
		border-radius: 6px;
		border: 1px solid var(--color-border);
		background: var(--color-canvas);
	}

	.related-runs-panel {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 10px;
		border-top: 1px solid var(--color-border);
	}

	.related-runs-panel h4 {
		margin: 0;
		font-size: 11px;
		font-weight: 700;
		color: var(--color-text-secondary);
	}

	.related-btn-group {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.no-selection-placeholder {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 60px 20px;
		border: 1px dashed var(--color-border);
		border-radius: 8px;
		color: var(--color-text-muted);
		text-align: center;
		font-size: 12px;
	}

	.placeholder-icon svg {
		width: 32px;
		height: 32px;
		margin-bottom: 8px;
		opacity: 0.4;
	}

	/* BUTTONS & CONTROLS */
	.btn-primary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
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
		padding: 6px 10px;
		background: var(--color-surface);
		color: var(--color-text-secondary);
		border: 1px solid var(--color-border);
		border-radius: 6px;
		font-size: 11px;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.btn-subtle:hover:not(:disabled) {
		border-color: var(--color-primary-border);
		color: var(--color-primary);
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

	.badge {
		padding: 2px 7px;
		border-radius: 999px;
		font-size: 10px;
		font-weight: 800;
		background: var(--color-surface-muted);
		color: var(--color-text-muted);
		border: 1px solid var(--color-border);
	}

	.badge-pass {
		background: color-mix(in srgb, var(--color-success) 14%, var(--color-surface));
		border-color: color-mix(in srgb, var(--color-success) 30%, var(--color-border));
		color: var(--color-success);
	}

	.badge-notrun {
		background: var(--color-surface-muted);
		color: var(--color-text-muted);
	}

	.alert-box {
		margin: 0;
		padding: 10px 14px;
		background: color-mix(in srgb, var(--color-danger) 10%, var(--color-surface));
		border: 1px solid color-mix(in srgb, var(--color-danger) 30%, var(--color-border));
		border-radius: 8px;
		color: var(--color-danger);
		font-size: 12px;
	}

	.font-mono {
		font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
	}

	/* RESPONSIVE DESIGN */
	@media (max-width: 960px) {
		.studio-grid {
			grid-template-columns: 1fr;
		}

		.history-archive-grid {
			grid-template-columns: 1fr;
		}

		.canvas-wrapper {
			height: 340px;
		}

		.filters-bar {
			grid-template-columns: 1fr;
		}
	}

	@media (max-width: 600px) {
		.benchmark-shell {
			padding: 12px 14px 40px;
		}

		.benchmark-header {
			flex-direction: column;
			align-items: flex-start;
			gap: 12px;
		}

		.fields-grid-2 {
			grid-template-columns: 1fr;
		}

		.telemetry-stats-grid {
			grid-template-columns: 1fr;
		}

		.history-actions-row {
			width: 100%;
		}

		.history-actions-row button,
		.history-actions-row label {
			flex: 1 1 auto;
			justify-content: center;
		}
	}
</style>
