<script lang="ts">
	import { onMount } from 'svelte';
	import type { SceneProfile } from '@sibambo/contracts';
	import type { PreparedSceneViewport } from '@sibambo/viewport';
	import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
	import { exportDatasetJson, exportRunsCsv, importDataset, loadDataset, MAX_RESEARCH_DATASET_JSON_BYTES, saveRun } from '$lib/research/dataset';
	import { finishBenchmark, loadBenchmark, observeBenchmark, relatedSource, simpleEvidence } from '$lib/research/simple-benchmark';
	import { producerProfileForRun } from '$lib/research/producer-profile';
	import { defaultRepresentation, findRepresentation, representationGroups, representations } from '$lib/research/representations';
	import type { BenchmarkRun, ResearchDataset } from '$lib/research/types';
	import { csv as glbCsv, glbIssues, hash, blankBinding, type Trial } from '$lib/fiveway/model';
	import type { Viewer } from '$lib/fiveway/viewer';

	type GlbLoad = { file: File; sha256: string; viewer: Viewer; firstFrameMs: number; readyMs: number };
	const GLB_STORAGE = 'sibambo-five-way-v1';
	const MAX_IMAGE_CHARS = 400_000;

	let repId = $state(defaultRepresentation);
	let artifact = $state<File | null>(null);
	let original = $state<File | null>(null);
	let sidecar = $state<File | null>(null);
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
	let glb = $state.raw<GlbLoad | null>(null);
	let scenes = $state.raw<SceneProfile[]>([]);
	let sceneId = $state<string | null>(null);
	let dataset = $state.raw<ResearchDataset | null>(null);
	let glbTrials = $state.raw<Trial[]>([]);
	let savedOpen = $state(false);
	let query = $state('');
	let filterKind = $state('');
	let filterProfile = $state('');
	let opened = $state('');

	const rep = $derived(findRepresentation(repId));
	const ready = $derived(rep.kind === 'glb' ? glb !== null : run?.status === 'ready');
	const loaded = $derived(rep.kind === 'glb' ? glb !== null : run !== null);
	const step = $derived(!artifact ? 2 : !ready ? 3 : saved ? 5 : 4);

	type SavedItem = { key: string; kind: 'run' | 'glb'; title: string; subtitle: string; createdAt: string; run?: BenchmarkRun; trial?: Trial };
	const savedItems = $derived<SavedItem[]>(
		[
			...(dataset?.runs ?? []).map((item): SavedItem => ({
				key: 'run:' + item.id, kind: 'run', createdAt: item.createdAt, run: item,
				title: item.modelId, subtitle: item.engine.toUpperCase() + ' · ' + producerProfileForRun(item)
			})),
			...glbTrials.map((item): SavedItem => ({
				key: 'glb:' + item.id, kind: 'glb', createdAt: item.createdAt, trial: item,
				title: item.artifact?.name ?? item.family, subtitle: 'GLB · ' + item.variant.replace('glb-', '')
			}))
		].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
	);
	const visible = $derived(
		savedItems.filter(
			(item) =>
				(!filterKind || (filterKind === 'glb' ? item.kind === 'glb' : item.run?.engine === filterKind)) &&
				(!filterProfile || (item.run ? producerProfileForRun(item.run) === filterProfile : item.subtitle.toLowerCase().includes(filterProfile))) &&
				(item.title + ' ' + item.subtitle + ' ' + (item.run?.fileName ?? item.trial?.artifact?.name ?? '')).toLowerCase().includes(query.trim().toLowerCase())
		)
	);
	const profileOptions = $derived([...new Set((dataset?.runs ?? []).map(producerProfileForRun))].sort());
	const selected = $derived(savedItems.find((item) => item.key === opened) ?? null);
	const selectedEvidence = $derived(selected?.run ? simpleEvidence(selected.run) : null);
	const selectedSource = $derived(selected?.run ? relatedSource(selected.run) : null);
	const related = $derived(
		selected?.run && selectedSource && selected.run.engine === 'e4' && ['exact', 'visual'].includes(selected.run.profile)
			? (dataset?.runs ?? []).filter(
					(item) =>
						item.id !== selected.run?.id && item.engine === 'e4' &&
						item.profile === (selected.run?.profile === 'exact' ? 'visual' : 'exact') &&
						relatedSource(item) === selectedSource
				)
			: []
	);
	const cameraReference = $derived(
		selected?.run && run && selected.run.engine === 'e4' && run.engine === 'e4' &&
			((selected.run.profile === 'exact' && run.profile === 'visual') || (selected.run.profile === 'visual' && run.profile === 'exact')) &&
			selectedSource && selectedSource === relatedSource(run) && selected.run.diagnostics.activeSceneId === sceneId
			? selected.run.renderer?.camera
			: null
	);

	const message = (cause: unknown) => (cause instanceof Error ? cause.message : 'The operation could not be completed.');
	const fileFrom = (event: Event) => (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
	const show = (value: unknown) =>
		typeof value === 'number' ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : typeof value === 'string' ? value : 'NOT_RUN';
	const ms = (value: unknown) => (typeof value === 'number' ? `${value.toLocaleString('en-US', { maximumFractionDigits: 0 })} ms` : 'NOT_RUN');
	const size = (value: unknown) => {
		if (typeof value !== 'number') return 'NOT_RUN';
		return value >= 1048576 ? `${(value / 1048576).toLocaleString('en-US', { maximumFractionDigits: 2 })} MB` : `${(value / 1024).toLocaleString('en-US', { maximumFractionDigits: 1 })} KB`;
	};

	/** The few numbers a person actually wants, captured without any action from them. */
	const headline = $derived.by(() => {
		if (rep.kind === 'glb' && glb) {
			const info = (glb.viewer.inspection ?? {}) as { renderer?: { triangles?: number; calls?: number } };
			return [
				{ label: 'File size', value: size(glb.file.size) }, { label: 'First picture', value: ms(glb.firstFrameMs) },
				{ label: 'Fully ready', value: ms(glb.readyMs) }, { label: 'Triangles', value: show(info.renderer?.triangles ?? null) },
				{ label: 'Draw calls', value: show(info.renderer?.calls ?? null) }
			];
		}
		if (!run) return [];
		const m = run.measurements;
		return [
			{ label: 'File size', value: size(m.fileBytes) }, { label: 'First picture', value: ms(m.firstFrameFromLoadMs) },
			{ label: 'Fully ready', value: ms(m.readyFromLoadMs) }, { label: 'Triangles', value: show(m.triangles) },
			{ label: 'Draw calls', value: show(m.drawGroups) }
		];
	});

	const allMeasurements = $derived.by(() => {
		if (rep.kind === 'glb' && glb) {
			return Object.entries({ fileBytes: glb.file.size, sha256: glb.sha256, firstFrameMs: glb.firstFrameMs, fullyReadyMs: glb.readyMs,
				pipeline: glb.viewer.pipeline, ...(flatten(glb.viewer.inspection)) });
		}
		return run ? Object.entries(run.measurements) : [];
	});

	/** What the app could NOT verify for the loaded files; reported as-is, never smoothed over. */
	const evidence = $derived.by((): { level: string; tone: 'ok' | 'warn'; lines: string[] } | null => {
		if (!loaded) return null;
		const lines: string[] = [];
		if (rep.kind === 'glb') {
			lines.push('Codec declaration checked from the GLB header.');
			if (rep.condition !== 'glb-standard') lines.push('The Standard GLB this file was derived from was not supplied, so the compression lineage is not verified.');
			lines.push('The exporter name, version and options were not supplied and are recorded as unverified.');
		} else if (run) {
			if (run.evidenceLevel === 'provenance-matched') lines.push('A provenance record matching this exact file was attached and verified.');
			else lines.push('No matching provenance record was attached, so where this export came from is not independently verified (file-only).');
			for (const warning of run.warnings) lines.push(warning);
		}
		lines.push(original
			? 'Original SketchUp file selected. Its link to this export is verified when you save; if it cannot be verified, the size comparison is withheld.'
			: 'No original SketchUp file selected, so no size comparison with the source is made.');
		lines.push('Visual fidelity to the SketchUp model is not measured automatically (NOT_RUN); use the comment box for your own judgement.');
		return { level: rep.kind !== 'glb' && run?.evidenceLevel === 'provenance-matched' ? 'Provenance matched' : 'File-only', tone: rep.kind !== 'glb' && run?.evidenceLevel === 'provenance-matched' ? 'ok' : 'warn', lines };
	});

	function flatten(value: unknown, prefix = ''): Record<string, string | number | boolean | null> {
		const out: Record<string, string | number | boolean | null> = {};
		if (value && typeof value === 'object') {
			for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
				if (inner && typeof inner === 'object' && !Array.isArray(inner)) Object.assign(out, flatten(inner, prefix + key + '.'));
				else if (['string', 'number', 'boolean'].includes(typeof inner) || inner === null) out[prefix + key] = inner as string | number | boolean | null;
			}
		}
		return out;
	}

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

	function readGlbTrials(): Trial[] {
		try {
			const data = JSON.parse(localStorage.getItem(GLB_STORAGE) || '[]');
			return Array.isArray(data) ? data : [];
		} catch {
			throw new Error('Saved GLB results could not be read. Export a backup before clearing browser storage.');
		}
	}

	function refreshHistory() {
		try {
			dataset = loadDataset();
			glbTrials = readGlbTrials();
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
		glb?.viewer.dispose();
		glb = null;
		run = null;
		scenes = [];
		sceneId = null;
		saved = false;
		status = '';
		error = '';
	}

	function changeRepresentation(event: Event) {
		repId = (event.currentTarget as HTMLSelectElement).value;
		artifact = null;
		clearEvidence();
		resetViewport();
	}

	function changeArtifact(event: Event) {
		// Evidence attached to the previous model must never carry over to the next one.
		if (artifact) clearEvidence();
		artifact = fileFrom(event);
		resetViewport();
	}

	function clearEvidence() {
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
		status = 'Reading your file…';
		try {
			if (rep.kind === 'glb') await loadGlb(rep.condition, artifact, request);
			else await loadEvolution(rep.engine, rep.profile, artifact, request);
		} catch (cause) {
			if (!request.signal.aborted) {
				error = message(cause);
				status = '';
			}
		} finally {
			if (controller === request) busy = false;
		}
	}

	async function loadEvolution(engine: 'e2' | 'e3' | 'e4', profile: string, file: File, request: AbortController) {
		const result = await loadBenchmark(engine, profile, file, sidecar, request.signal, (progress) => {
			if (!request.signal.aborted) status = progress;
		});
		const { PreparedSceneViewport: Viewport } = await import('@sibambo/viewport');
		request.signal.throwIfAborted();
		scenes = result.model.scenes;
		sceneId = (scenes.find((scene) => scene.id === result.model.activeSceneId) ?? scenes[0])?.id ?? null;
		loadStart = result.loadStart;
		buildStart = performance.now();
		const target = await Viewport.mount(host, {
			scene: result.model.preparedRuntimeScene,
			appearance: result.model.appearance,
			scenes,
			activeSceneId: sceneId ?? undefined,
			clipPlanes: result.model.clipPlanes,
			encodingProfile: 'bounds' in result.model ? result.model.encodingContract?.profile : undefined
		});
		if (request.signal.aborted) {
			target.dispose();
			return;
		}
		viewport = target;
		run = result.run;
		status = 'Measuring the first rendered frame…';
		target.setOnReady((observation) => {
			if (viewport !== target || !run || request.signal.aborted) return;
			run = observeBenchmark(run, observation, loadStart, buildStart, sceneId);
			status = 'Loaded. Performance was measured automatically.';
		});
	}

	async function loadGlb(condition: 'glb-standard' | 'glb-meshopt' | 'glb-draco', file: File, request: AbortController) {
		const buffer = await file.arrayBuffer();
		const sha256 = await hash(buffer);
		const issues = glbIssues(buffer, condition);
		if (issues.length) throw new Error(`${issues[0]}. Choose the GLB format that matches this file.`);
		request.signal.throwIfAborted();
		status = 'Decoding the GLB…';
		const { openViewer } = await import('$lib/fiveway/viewer');
		const start = performance.now();
		const viewer = await openViewer(host, file, condition, request.signal);
		if (request.signal.aborted) {
			viewer.dispose();
			return;
		}
		glb = { file, sha256, viewer, firstFrameMs: viewer.first - start, readyMs: viewer.ready - start };
		status = 'Loaded. Performance was measured automatically.';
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
		if (!ready || saved || saving || busy) return;
		saving = true;
		error = '';
		try {
			if (rep.kind === 'glb') await saveGlb();
			else await saveEvolution();
			status = 'Benchmark saved on this browser.';
		} catch (cause) {
			if (!disposed) error = message(cause);
		} finally {
			saving = false;
		}
	}

	async function saveEvolution() {
		if (!run || run.status !== 'ready' || !viewport) return;
		const capture = includeImage ? viewport.captureWithObservation() : null;
		const observation = capture?.observation ?? viewport.observe();
		const measured = observeBenchmark(run, observation, loadStart, buildStart, sceneId);
		const screenshot = capture && capture.screenshot.length <= MAX_IMAGE_CHARS ? capture.screenshot : null;
		const record = await finishBenchmark(
			{
				...measured,
				screenshot,
				warnings: [...measured.warnings, ...(capture && !screenshot ? ['Viewport image exceeded the local evidence limit and was omitted.'] : [])]
			},
			original,
			performanceFile,
			{ notes: notes.trim(), role: role.trim() || null, experience: experience.trim() || null, consentRecorded: consent === '' ? null : consent === 'yes' }
		);
		if (disposed) return;
		dataset = saveRun(record);
		run = record;
		opened = 'run:' + record.id;
		saved = true;
	}

	async function saveGlb() {
		if (!glb || rep.kind !== 'glb') return;
		const { file, sha256, viewer } = glb;
		const originalIdentity = original ? { name: original.name, bytes: original.size, sha256: await hash(await original.arrayBuffer()) } : null;
		if (original && (!/\.skp$/i.test(original.name) || original.size <= 0)) throw new Error('Original SketchUp evidence must be a nonempty .skp file.');
		const image = includeImage ? viewer.screenshot() : null;
		const unverified = [
			'Exporter name, version and options not supplied (unverified).',
			...(rep.condition !== 'glb-standard' ? ['Standard GLB parent not supplied (compression lineage unverified).'] : []),
			...(originalIdentity ? ['Original SketchUp file recorded by hash only; its link to this export is operator-attested, not verified.'] : ['No original SketchUp file recorded.'])
		];
		const trial: Trial = {
			id: crypto.randomUUID(), family: file.name.replace(/\.[^.]+$/, ''), dataset: 'single-benchmark', variant: rep.condition,
			order: glbTrials.length + 1, mode: 'reopen', status: 'PASS', reason: null,
			firstMeaningfulFrameMs: glb.firstFrameMs, fullyReadyMs: glb.readyMs, pipeline: viewer.pipeline, synthetic: false,
			createdAt: new Date().toISOString(), camera: viewer.pose(),
			runtime: {
				userAgent: navigator.userAgent, platform: navigator.platform, hardwareConcurrency: navigator.hardwareConcurrency,
				viewport: [host.clientWidth, host.clientHeight], devicePixelRatio: devicePixelRatio, build: __SIBAMBO_APP_BUILD__
			},
			artifact: { id: rep.condition, name: file.name, bytes: file.size, sha256, binding: { ...blankBinding(), sha256, sourceSha256: originalIdentity?.sha256 ?? '' }, issues: unverified },
			review: { reviewer: role.trim(), notes: notes.trim(), rating: null },
			inspection: viewer.inspection, semantics: 'NOT_RUN',
			source: originalIdentity, screenshot: image && image.length <= MAX_IMAGE_CHARS ? image : null
		};
		const next = [...readGlbTrials(), trial];
		try {
			localStorage.setItem(GLB_STORAGE, JSON.stringify(next));
		} catch {
			throw new Error('Browser storage is full. Export your saved results and try again.');
		}
		if (disposed) return;
		glbTrials = next;
		opened = 'glb:' + trial.id;
		saved = true;
	}

	function startAnother() {
		artifact = null;
		clearEvidence();
		resetViewport();
		savedOpen = false;
		document.getElementById('benchmark-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}

	function download(name: string, data: string, type: string) {
		const url = URL.createObjectURL(new Blob([data], { type }));
		const link = document.createElement('a');
		link.href = url;
		link.download = name;
		link.click();
		window.setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	function exportRuns(format: 'json' | 'csv') {
		if (!dataset) return;
		historyError = '';
		try {
			const runs = visible.flatMap((item) => (item.run ? [item.run] : []));
			const filtered = { ...dataset, runs, evaluations: dataset.evaluations.filter((evaluation) => runs.some((item) => item.id === evaluation.runId)) };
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
							['producerStageMs', (item) => { const stages = simpleEvidence(item)?.performance?.producerStageMs; return stages ? JSON.stringify(stages) : null; }],
							['visualNotes', (item) => simpleEvidence(item)?.review.notes],
							['reviewerRole', (item) => simpleEvidence(item)?.review.role],
							['reviewerExperience', (item) => simpleEvidence(item)?.review.experience],
							['consentRecorded', (item) => simpleEvidence(item)?.review.consentRecorded]
						]);
			download('sibambo-benchmarks.' + format, data, format === 'json' ? 'application/json' : 'text/csv;charset=utf-8');
		} catch (cause) {
			historyError = message(cause);
		}
	}

	function exportGlb(format: 'json' | 'csv') {
		const trials = visible.flatMap((item) => (item.trial ? [item.trial] : []));
		if (format === 'json') download('sibambo-glb-benchmarks.json', JSON.stringify({ schema: 'sibambo-five-way-web-v1', trials }, null, 2), 'application/json');
		else download('sibambo-glb-benchmarks.csv', glbCsv(trials), 'text/csv;charset=utf-8');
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

	const steps = ['Format', 'Files', 'Load 3D', 'Save'];
</script>

<svelte:head>
	<title>New benchmark · Sibambo</title>
	<meta name="description" content="Pick a format, add your files, load the model in 3D and save a benchmark with automatically captured performance." />
</svelte:head>

<div data-app="benchmark">
	<BenchmarkHeader current="benchmark" />

	<main class="bm">
		<header class="bm-hero">
			<h1>New benchmark</h1>
			<p>Choose a format, add your files and load the model in 3D. Performance is measured for you. Add a comment if you like, then save.</p>
			<ol class="bm-steps" aria-label="Progress">
				{#each steps as label, index}
					<li class:done={index === 0 || step > index + 1} class:current={step === index + 1} aria-current={step === index + 1 ? 'step' : undefined}>
						<span class="bm-step-num">{index + 1}</span><span>{label}</span>
					</li>
				{/each}
			</ol>
		</header>

		<form id="benchmark-form" class="bm-form" onsubmit={save}>
			<!-- 1 + 2: format and files -->
			<fieldset class="bm-card bm-setup" disabled={!clientReady || busy || saving}>
				<legend class="bm-legend">What are you benchmarking?</legend>
				<label class="bm-field bm-wide">
					<span class="bm-label">1 · Format</span>
					<select aria-label="Format" value={repId} onchange={changeRepresentation}>
						{#each representationGroups as group}
							<optgroup label={group}>
								{#each representations.filter((item) => item.group === group) as item}
									<option value={item.id}>{item.label}</option>
								{/each}
							</optgroup>
						{/each}
					</select>
				</label>

				<div class="bm-files">
					{#key repId + ':' + evidenceRevision}
						<label class="bm-file">
							<span class="bm-label">2 · Original SketchUp file <em>(recommended)</em></span>
							<span class="bm-drop" class:has-file={!!original}>
								<strong>{original?.name ?? 'Choose the original .skp'}</strong>
								<span>{original ? 'Selected' : 'Used to compare file sizes'}</span>
							</span>
							<input type="file" accept=".skp" aria-label="Original SketchUp file" onchange={(event) => (original = fileFrom(event))} />
						</label>
					{/key}
					{#key repId}
						<label class="bm-file">
							<span class="bm-label">{rep.fileLabel}</span>
							<span class="bm-drop" class:has-file={!!artifact}>
								<strong>{artifact?.name ?? `Choose the ${rep.accept.split(',')[0]} file`}</strong>
								<span>{artifact ? 'Selected' : `Accepts ${rep.accept}`}</span>
							</span>
							<input type="file" accept={rep.accept} aria-label="Exported model file" onchange={changeArtifact} />
						</label>
					{/key}
				</div>

				{#key repId + ':' + evidenceRevision}
					{#if rep.kind !== 'glb'}
						<details class="bm-more">
							<summary>Add verification evidence (optional)</summary>
							<div class="bm-more-body">
								<p>Attaching these lets the app verify where the file came from. Without them the result is saved as <strong>file-only</strong> and says so.</p>
								<label class="bm-field">
									<span class="bm-label">Provenance record (.json)</span>
									<input type="file" accept=".json,application/json" aria-label="Provenance record" onchange={(event) => { sidecar = fileFrom(event); resetViewport(); }} />
								</label>
								<label class="bm-field">
									<span class="bm-label">Exporter performance receipt (performance.json)</span>
									<input type="file" accept=".json,application/json" aria-label="Exporter performance receipt" onchange={(event) => (performanceFile = fileFrom(event))} />
								</label>
							</div>
						</details>
					{/if}
				{/key}

				<div class="bm-actions">
					<button type="button" class="bm-primary" disabled={!artifact || busy} onclick={load}>
						{#if busy}<span class="bm-spinner" aria-hidden="true"></span>Loading…{:else}3 · Load 3D{/if}
					</button>
					<span class="bm-hint">{#if !artifact}Choose your exported file to continue.{:else if !loaded && !busy}Ready to load.{/if}</span>
				</div>
			</fieldset>

			<p class="bm-error" role="alert" hidden={!error}>{error}</p>

			<!-- viewport + automatic results -->
			<section class="bm-card bm-stage" aria-label="3D model and measurements">
				<div class="bm-stage-bar">
					<h2>3D model</h2>
					{#if scenes.length > 1}
						<label class="bm-inline">
							<span>Scene</span>
							<select value={sceneId ?? ''} onchange={changeScene} disabled={saving}>
								{#each scenes as scene}<option value={scene.id}>{scene.name || scene.id}</option>{/each}
							</select>
						</label>
					{/if}
					{#if cameraReference && !saved}
						<button type="button" class="bm-link" onclick={applySavedCamera}>Match the saved camera view</button>
					{/if}
					<span class="bm-badge" class:ok={ready} data-testid="load-state">{ready ? 'Loaded' : busy ? 'Loading…' : 'Waiting for files'}</span>
				</div>
				<div class="bm-viewport-wrap">
					<div class="bm-viewport" bind:this={host} aria-label="Model preview" data-testid="benchmark-viewport"></div>
					{#if !loaded}
						<div class="bm-empty">
							{#if busy}<span class="bm-spinner big" aria-hidden="true"></span><p>{status || 'Loading…'}</p>
							{:else}<p><strong>Your model will appear here.</strong></p><p>Choose a format and your files, then press <em>Load 3D</em>.</p>{/if}
						</div>
					{/if}
				</div>
				{#if ready}<p class="bm-tip">Drag to rotate · scroll to zoom · right-drag to pan</p>{/if}
				<p class="bm-status" role="status" data-testid="benchmark-status">{#if !busy}{status}{/if}</p>

				{#if loaded}
					<div class="bm-results" aria-label="Automatically captured performance">
						<div class="bm-results-head">
							<h3>Measured automatically</h3>
							{#if evidence}<span class="bm-evidence" class:ok={evidence.tone === 'ok'}>{evidence.level}</span>{/if}
						</div>
						{#if ready}
							<dl class="bm-stats">
								{#each headline as item}<div><dt>{item.label}</dt><dd>{item.value}</dd></div>{/each}
							</dl>
						{:else}
							<p class="bm-hint">Waiting for the first rendered frame…</p>
						{/if}
						<details class="bm-more">
							<summary>All measurements and evidence status</summary>
							<div class="bm-more-body">
								{#if evidence}
									<ul class="bm-evidence-list">{#each evidence.lines as line}<li>{line}</li>{/each}</ul>
								{/if}
								<table class="bm-table">
									<tbody>
										{#each allMeasurements as [key, value]}<tr><th scope="row">{key}</th><td>{show(value)}</td></tr>{/each}
									</tbody>
								</table>
							</div>
						</details>
					</div>
				{/if}
			</section>

			<!-- 4: comment + save -->
			<fieldset class="bm-card bm-save" disabled={!clientReady || saving || saved}>
				<legend class="bm-legend">4 · Add a comment and save</legend>
				<label class="bm-field bm-wide">
					<span class="bm-label">Visual comment <em>(optional)</em></span>
					<textarea rows="3" maxlength="12000" bind:value={notes} aria-label="Visual comment" placeholder="How does it look compared with the original? Materials, textures, edges, anything missing…"></textarea>
				</label>
				<details class="bm-more">
					<summary>Reviewer details (optional)</summary>
					<div class="bm-more-body bm-grid">
						<label class="bm-field"><span class="bm-label">Reviewer role</span><input maxlength="120" bind:value={role} placeholder="e.g. Lead architect" /></label>
						<label class="bm-field"><span class="bm-label">Reviewer experience</span><input maxlength="120" bind:value={experience} placeholder="e.g. 10+ years SketchUp" /></label>
						<label class="bm-field"><span class="bm-label">Consent recorded</span>
							<select bind:value={consent}><option value="">Unspecified</option><option value="yes">Yes</option><option value="no">No</option></select>
						</label>
						<label class="bm-check"><input type="checkbox" bind:checked={includeImage} /><span>Save a picture of the viewport</span></label>
					</div>
				</details>
				<div class="bm-actions">
					<button type="submit" class="bm-primary" disabled={!ready || saved || busy || saving}>
						{#if saving}<span class="bm-spinner" aria-hidden="true"></span>Saving…{:else}Save Benchmark{/if}
					</button>
					<span class="bm-hint">{#if !ready}Available once the model is loaded.{:else if !saved}Everything above is saved together with the measurements.{/if}</span>
				</div>
			</fieldset>

			{#if saved}
				<div class="bm-saved" role="status" data-testid="benchmark-saved">
					<strong>Benchmark saved.</strong>
					<span>Stored in this browser. Export it any time from Saved benchmarks.</span>
					<span class="bm-saved-actions">
						<button type="button" class="bm-secondary" onclick={() => { savedOpen = true; document.getElementById('saved')?.scrollIntoView({ behavior: 'smooth' }); }}>View saved benchmark</button>
						<button type="button" class="bm-secondary" onclick={startAnother}>Start another</button>
					</span>
				</div>
			{/if}
		</form>

		<!-- secondary: saved benchmarks, export, import -->
		<details id="saved" class="bm-saved-panel" bind:open={savedOpen}>
			<summary>Saved benchmarks <span class="bm-count">{savedItems.length}</span></summary>
			<div class="bm-saved-body">
				<div class="bm-toolbar">
					<label class="bm-field bm-grow"><span class="bm-label">Search model</span><input type="search" bind:value={query} placeholder="Model or file name" /></label>
					<label class="bm-field"><span class="bm-label">Filter profile</span>
						<select bind:value={filterProfile}><option value="">All</option>{#each profileOptions as option}<option value={option}>{option}</option>{/each}</select>
					</label>
					<label class="bm-field"><span class="bm-label">Filter format</span>
						<select bind:value={filterKind}>
							<option value="">All</option><option value="e4">BOMC (E4)</option><option value="glb">GLB</option><option value="e3">CleanPKG (E3)</option><option value="e2">Canonical JSON (E2)</option><option value="e1">Legacy (E1)</option>
						</select>
					</label>
				</div>
				<div class="bm-toolbar">
					<button type="button" class="bm-secondary" disabled={!visible.some((item) => item.run)} onclick={() => exportRuns('json')}>Export JSON</button>
					<button type="button" class="bm-secondary" disabled={!visible.some((item) => item.run)} onclick={() => exportRuns('csv')}>Export CSV</button>
					{#if glbTrials.length}
						<button type="button" class="bm-secondary" onclick={() => exportGlb('json')}>Export GLB JSON</button>
						<button type="button" class="bm-secondary" onclick={() => exportGlb('csv')}>Export GLB CSV</button>
					{/if}
					<label class="bm-secondary bm-file-btn">Import dataset JSON<input type="file" accept=".json,application/json" disabled={!clientReady} onchange={importHistory} /></label>
				</div>
				{#if historyError}<p class="bm-error" role="alert">{historyError}</p>{/if}

				<div class="bm-saved-grid">
					<div>
						{#if visible.length}
							<ul class="bm-list" aria-label="Saved benchmarks">
								{#each visible as item (item.key)}
									<li><button type="button" class:on={opened === item.key} aria-pressed={opened === item.key} onclick={() => (opened = item.key)}>
										<strong>{item.title}</strong><span>{item.subtitle} · {new Date(item.createdAt).toLocaleString()}</span>
									</button></li>
								{/each}
							</ul>
						{:else}
							<p class="bm-hint">No saved benchmarks match these filters.</p>
						{/if}
					</div>
					<div>
						{#if selected?.run}
							{@const item = selected.run}
							<article class="bm-detail" aria-label="Saved benchmark">
								<h3>{item.modelId} · {producerProfileForRun(item)}</h3>
								<p class="bm-comment">{selectedEvidence?.review.notes || 'No visual comment recorded.'}</p>
								<dl class="bm-stats">
									<div><dt>Artifact size</dt><dd>{size(item.measurements.fileBytes)}</dd></div>
									<div><dt>Original size</dt><dd>{size(item.measurements.sourceBytes)}</dd></div>
									<div><dt>Size reduction</dt><dd>{show(item.measurements.sizeReductionPercent)}{typeof item.measurements.sizeReductionPercent === 'number' ? '%' : ''}</dd></div>
									<div><dt>Producer time</dt><dd>{ms(item.measurements.producerWallClockMs)}</dd></div>
									<div><dt>Ready from load</dt><dd>{ms(item.measurements.readyFromLoadMs)}</dd></div>
								</dl>
								<p class="bm-sha"><span>Artifact SHA-256</span><code>{item.artifactSha256 ?? 'NOT_RUN'}</code></p>
								{#each item.warnings as warning}<p class="bm-warn">{warning}</p>{/each}
								{#if item.screenshot}<img class="bm-shot" src={item.screenshot} alt="Saved benchmark viewport" />{/if}
								{#if related.length}
									<div class="bm-related"><strong>Related Exact / Visual runs by source SHA-256</strong>
										{#each related as other (other.id)}<button type="button" class="bm-secondary" onclick={() => (opened = 'run:' + other.id)}>{other.profile} · {size(other.measurements.fileBytes)}</button>{/each}
									</div>
								{/if}
							</article>
						{:else if selected?.trial}
							{@const item = selected.trial}
							<article class="bm-detail" aria-label="Saved benchmark">
								<h3>{item.artifact?.name ?? item.family} · {item.variant.replace('glb-', 'GLB ')}</h3>
								<p class="bm-comment">{item.review.notes || 'No visual comment recorded.'}</p>
								<dl class="bm-stats">
									<div><dt>Artifact size</dt><dd>{size(item.artifact?.bytes)}</dd></div>
									<div><dt>First picture</dt><dd>{ms(item.firstMeaningfulFrameMs)}</dd></div>
									<div><dt>Fully ready</dt><dd>{ms(item.fullyReadyMs)}</dd></div>
								</dl>
								<p class="bm-sha"><span>Artifact SHA-256</span><code>{item.artifact?.sha256 ?? 'NOT_RUN'}</code></p>
								{#each item.artifact?.issues ?? [] as issue}<p class="bm-warn">{issue}</p>{/each}
								{#if item.screenshot}<img class="bm-shot" src={item.screenshot} alt="Saved benchmark viewport" />{/if}
							</article>
						{:else}
							<p class="bm-hint">Select a saved benchmark to see its measurements and evidence.</p>
						{/if}
					</div>
				</div>
			</div>
		</details>
	</main>
</div>

<style>
	.bm { max-width: 1040px; margin: 0 auto; padding: 28px 18px 72px; display: grid; gap: 18px; }
	.bm-hero h1 { margin: 0 0 6px; font-size: clamp(26px, 4vw, 34px); letter-spacing: -.03em; }
	.bm-hero p { margin: 0 0 16px; max-width: 62ch; color: var(--color-text-secondary); font-size: 15px; line-height: 1.5; }
	.bm-steps { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; padding: 0; list-style: none; }
	.bm-steps li { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px 6px 6px; border: 1px solid var(--color-border); border-radius: 999px; background: var(--color-surface); color: var(--color-text-muted); font-size: 13px; font-weight: 600; }
	.bm-step-num { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--color-surface-muted); font-size: 12px; }
	.bm-steps li.done .bm-step-num { background: var(--color-success); color: #fff; }
	.bm-steps li.current { border-color: var(--color-primary); color: var(--color-primary-strong); }
	.bm-steps li.current .bm-step-num { background: var(--color-primary); color: #fff; }

	.bm-form { display: grid; gap: 18px; }
	.bm-card { margin: 0; min-width: 0; padding: 20px; border: 1px solid var(--color-border); border-radius: 14px; background: var(--color-surface); box-shadow: var(--shadow-soft); }
	.bm-legend { padding: 0 6px; font-size: 16px; font-weight: 750; }
	.bm-setup, .bm-save { display: grid; gap: 16px; }
	.bm-label { display: block; margin-bottom: 6px; color: var(--color-text-secondary); font-size: 13px; font-weight: 650; }
	.bm-label em { color: var(--color-text-muted); font-style: normal; font-weight: 500; }
	.bm-field { display: grid; min-width: 0; }
	.bm-wide select, .bm-wide textarea { width: 100%; }
	select, input[type='search'], input:not([type]), textarea { min-height: 44px; padding: 9px 12px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-bg); font-size: 15px; }
	textarea { resize: vertical; line-height: 1.45; }
	.bm-files { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
	.bm-file { position: relative; display: block; min-width: 0; }
	.bm-file input[type='file'] { position: absolute; inset: 26px 0 0 0; width: 100%; height: calc(100% - 26px); opacity: 0; cursor: pointer; }
	.bm-drop { display: grid; gap: 3px; min-height: 84px; align-content: center; padding: 14px 16px; border: 2px dashed var(--color-border); border-radius: 12px; background: var(--color-surface-muted); overflow: hidden; }
	.bm-drop strong { overflow: hidden; font-size: 15px; text-overflow: ellipsis; white-space: nowrap; }
	.bm-drop span { color: var(--color-text-muted); font-size: 12px; }
	.bm-drop.has-file { border-style: solid; border-color: var(--color-success); background: color-mix(in srgb, var(--color-success) 8%, var(--color-surface)); }
	.bm-file:focus-within .bm-drop { outline: 3px solid color-mix(in srgb, var(--color-primary) 58%, white); outline-offset: 2px; }
	.bm-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; }
	.bm-primary { display: inline-flex; min-height: 48px; align-items: center; justify-content: center; gap: 8px; padding: 0 28px; border: 0; border-radius: 12px; background: var(--color-primary); color: #fff; font-size: 16px; font-weight: 750; }
	.bm-primary:hover:not(:disabled) { background: var(--color-primary-hover); }
	.bm-secondary { display: inline-flex; min-height: 40px; align-items: center; padding: 0 14px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-surface); font-size: 14px; font-weight: 600; }
	.bm-secondary:hover:not(:disabled) { background: var(--color-surface-muted); }
	.bm-link { border: 0; background: none; color: var(--color-primary-strong); font-size: 13px; font-weight: 650; text-decoration: underline; }
	.bm-hint { margin: 0; color: var(--color-text-muted); font-size: 13px; }
	.bm-error { margin: 0; padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--color-danger) 50%, var(--color-border)); border-radius: 10px; background: color-mix(in srgb, var(--color-danger) 8%, var(--color-surface)); color: var(--color-danger); font-size: 14px; }
	.bm-error[hidden] { display: none; }
	.bm-spinner { width: 16px; height: 16px; border: 2px solid rgba(255, 255, 255, .45); border-top-color: #fff; border-radius: 50%; animation: bm-spin .8s linear infinite; }
	.bm-spinner.big { width: 34px; height: 34px; border-color: var(--color-border); border-top-color: var(--color-primary); }
	@keyframes bm-spin { to { transform: rotate(360deg); } }

	.bm-more { border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-bg); }
	.bm-more > summary { padding: 11px 14px; cursor: pointer; color: var(--color-text-secondary); font-size: 13px; font-weight: 650; }
	.bm-more-body { display: grid; gap: 12px; padding: 4px 14px 14px; }
	.bm-more-body p { margin: 0; color: var(--color-text-secondary); font-size: 13px; line-height: 1.5; }
	.bm-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.bm-check { display: flex; align-items: center; gap: 8px; font-size: 14px; }

	.bm-stage { display: grid; gap: 12px; }
	.bm-stage-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
	.bm-stage-bar h2 { margin: 0; margin-right: auto; font-size: 16px; }
	.bm-inline { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; }
	.bm-inline select { min-height: 36px; }
	.bm-badge { padding: 4px 11px; border: 1px solid var(--color-border); border-radius: 999px; background: var(--color-surface-muted); color: var(--color-text-muted); font-size: 12px; font-weight: 700; }
	.bm-badge.ok { border-color: var(--color-success); color: var(--color-success); }
	.bm-viewport-wrap { position: relative; border-radius: 12px; overflow: hidden; background: var(--color-canvas); }
	.bm-viewport { width: 100%; height: clamp(340px, 58vh, 640px); }
	.bm-viewport :global(canvas) { display: block; width: 100% !important; height: 100% !important; }
	.bm-empty { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 4px; padding: 20px; text-align: center; color: var(--color-text-secondary); pointer-events: none; }
	.bm-empty p { margin: 0; font-size: 15px; }
	.bm-tip { margin: 0; color: var(--color-text-muted); font-size: 12px; text-align: center; }
	.bm-status { min-height: 1.2em; margin: 0; color: var(--color-text-secondary); font-size: 13px; text-align: center; }
	.bm-status:empty { display: none; }
	.bm-results { display: grid; gap: 12px; }
	.bm-results-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
	.bm-results-head h3 { margin: 0; font-size: 15px; }
	.bm-evidence { padding: 4px 11px; border: 1px solid var(--color-warning); border-radius: 999px; color: var(--color-warning); font-size: 12px; font-weight: 700; }
	.bm-evidence.ok { border-color: var(--color-success); color: var(--color-success); }
	.bm-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin: 0; }
	.bm-stats div { padding: 12px 14px; border: 1px solid var(--color-border); border-radius: 12px; background: var(--color-bg); }
	.bm-stats dt { color: var(--color-text-muted); font-size: 12px; font-weight: 650; }
	.bm-stats dd { margin: 4px 0 0; font-size: 20px; font-weight: 750; font-variant-numeric: tabular-nums; }
	.bm-evidence-list { margin: 0; padding-left: 18px; color: var(--color-text-secondary); font-size: 13px; line-height: 1.55; }
	.bm-table { width: 100%; border-collapse: collapse; font-size: 12px; }
	.bm-table th, .bm-table td { padding: 5px 8px; border-top: 1px solid var(--color-border); text-align: left; overflow-wrap: anywhere; }
	.bm-table th { width: 42%; color: var(--color-text-secondary); font-weight: 600; }
	.bm-saved { display: grid; gap: 8px; padding: 14px 16px; border: 1px solid var(--color-success); border-radius: 12px; background: color-mix(in srgb, var(--color-success) 9%, var(--color-surface)); font-size: 14px; }
	.bm-saved-actions { display: flex; flex-wrap: wrap; gap: 8px; }

	.bm-saved-panel { border: 1px solid var(--color-border); border-radius: 14px; background: var(--color-surface); }
	.bm-saved-panel > summary { padding: 16px 20px; cursor: pointer; font-size: 16px; font-weight: 750; }
	.bm-count { margin-left: 8px; padding: 2px 9px; border-radius: 999px; background: var(--color-surface-muted); color: var(--color-text-secondary); font-size: 12px; }
	.bm-saved-body { display: grid; gap: 14px; padding: 0 20px 20px; }
	.bm-toolbar { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
	.bm-grow { flex: 1 1 220px; }
	.bm-file-btn { position: relative; cursor: pointer; }
	.bm-file-btn input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
	.bm-saved-grid { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 16px; }
	.bm-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; max-height: 420px; overflow: auto; }
	.bm-list button { display: grid; width: 100%; gap: 2px; padding: 10px 12px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-bg); text-align: left; }
	.bm-list button.on { border-color: var(--color-primary); background: var(--color-primary-soft); }
	.bm-list span { color: var(--color-text-muted); font-size: 12px; }
	.bm-detail { display: grid; gap: 12px; }
	.bm-detail h3 { margin: 0; font-size: 16px; }
	.bm-comment { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--color-bg); color: var(--color-text-secondary); font-size: 14px; white-space: pre-wrap; }
	.bm-sha { display: grid; gap: 4px; margin: 0; font-size: 12px; color: var(--color-text-muted); }
	.bm-sha code { overflow-wrap: anywhere; color: var(--color-text-secondary); }
	.bm-warn { margin: 0; padding: 8px 10px; border-radius: 8px; background: color-mix(in srgb, var(--color-warning) 10%, var(--color-surface)); color: var(--color-warning); font-size: 12px; }
	.bm-shot { max-width: 100%; border-radius: 10px; }
	.bm-related { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; }

	@media (max-width: 720px) {
		.bm { padding: 18px 12px 56px; }
		.bm-files, .bm-grid, .bm-saved-grid { grid-template-columns: 1fr; }
		.bm-card { padding: 16px; }
		.bm-viewport { height: clamp(300px, 52vh, 460px); }
		.bm-primary { width: 100%; }
	}
</style>
