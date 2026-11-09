<script lang="ts">
	import { onMount } from 'svelte';
	import '$lib/research/platform.css';

	let {
		current,
		historicalEngine = 'e1'
	}: {
		current: 'dataset' | 'capture' | 'historical' | 'benchmark' | 'five-way';
		historicalEngine?: 'e1' | 'e2' | 'e3';
	} = $props();

	const build = __SIBAMBO_APP_BUILD__ as typeof __SIBAMBO_APP_BUILD__ & {
		workingTree?: {
			buildInputModifiedPaths: string[];
			buildInputUntrackedPaths: string[];
			otherModifiedPaths: string[];
			otherUntrackedPaths: string[];
			generatedOutputPaths: string[];
		};
	};

	const routeLabel = $derived(
		current === 'benchmark'
			? 'New benchmark'
			: current === 'five-way'
				? 'Five-way research'
				: current === 'dataset'
					? 'Dataset'
					: current === 'capture'
						? 'E4 capture'
						: `${historicalEngine.toUpperCase()} capture`
	);

	let darkMode = $state(false);
	let updateState = $state<'checking' | 'current' | 'newer' | 'unknown'>('checking');
	let liveCommit = $state('');
	let updateCheckController: AbortController | null = null;
	const historicalHref = $derived(`/historical/${historicalEngine}`);

	function pathSummary(paths: string[] | undefined) {
		return paths ? (paths.length ? paths.join(', ') : 'None detected.') : 'Unavailable.';
	}

	onMount(() => {
		const saved = localStorage.getItem('sibambo-theme');
		darkMode = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
		applyTheme();
		void checkForUpdates();

		const checkWhenVisible = () => {
			if (document.visibilityState === 'visible') void checkForUpdates();
		};
		const timer = window.setInterval(checkWhenVisible, 30_000);
		window.addEventListener('focus', checkWhenVisible);
		window.addEventListener('online', checkWhenVisible);
		document.addEventListener('visibilitychange', checkWhenVisible);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener('focus', checkWhenVisible);
			window.removeEventListener('online', checkWhenVisible);
			document.removeEventListener('visibilitychange', checkWhenVisible);
			updateCheckController?.abort();
		};
	});

	async function checkForUpdates() {
		if (updateCheckController) return;
		const controller = new AbortController();
		updateCheckController = controller;
		if (updateState !== 'newer') updateState = 'checking';
		try {
			const response = await fetch('/__build.json', { cache: 'no-store', signal: controller.signal });
			if (!response.ok) throw new Error('Build identity request failed.');
			const live = (await response.json()) as { commit?: unknown };
			if (typeof live.commit !== 'string' || !/^[a-f0-9]{40}$/i.test(live.commit))
				throw new Error('Build identity response has no valid commit SHA.');
			liveCommit = live.commit;
			updateState = live.commit === build.commit ? 'current' : 'newer';
		} catch {
			if (!controller.signal.aborted) updateState = 'unknown';
		} finally {
			if (updateCheckController === controller) updateCheckController = null;
		}
	}

	function reloadForNewBuild() {
		window.location.reload();
	}

	function applyTheme() {
		document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
	}

	function toggleTheme() {
		darkMode = !darkMode;
		localStorage.setItem('sibambo-theme', darkMode ? 'dark' : 'light');
		applyTheme();
	}
</script>

<svelte:head>
	<meta name="theme-color" content={darkMode ? '#15181C' : '#852231'} />
</svelte:head>

<header class="sibambo-header">
	<a class="sibambo-brand" href="https://sibambo.vercel.app/" aria-label="Sibambo home">
		<span class="brand-icon" aria-hidden="true">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
				<path d="m21 16-9 5-9-5V8l9-5 9 5v8Z" />
				<path d="m3.3 7 8.7 5 8.7-5M12 22V12" />
			</svg>
		</span>
		<div class="brand-titles">
			<span class="brand-name">Sibambo</span>
			<span class="app-badge">BENCHMARK</span>
		</div>
		<span class="route-badge">{routeLabel}</span>
	</a>

	<nav class="app-switcher" aria-label="Sibambo apps and Benchmark routes">
		<a href="https://sibambo-rooms.vercel.app/" class="external-nav-link">
			<span>Rooms</span>
			<span class="ext-glyph" aria-hidden="true">↗</span>
		</a>
		<a href="https://sibambo-editor.vercel.app/" class="external-nav-link">
			<span>Editor</span>
			<span class="ext-glyph" aria-hidden="true">↗</span>
		</a>
		<span class="nav-separator" aria-hidden="true"></span>
		<a href="/" aria-current={current === 'dataset' ? 'page' : undefined}>Dataset</a>
		<a href="/five-way" aria-current={current === 'five-way' ? 'page' : undefined}>Five-way research</a>
		<a href="/benchmark" aria-current={current === 'benchmark' ? 'page' : undefined}>New benchmark</a>
		<a href="/capture" aria-current={current === 'capture' ? 'page' : undefined}>E4 capture</a>
		<a href={historicalHref} aria-current={current === 'historical' ? 'page' : undefined}>Historical</a>
	</nav>

	<div class="header-actions">
		<details class="mobile-app-menu">
			<summary>Menu</summary>
			<div class="mobile-app-menu-panel">
				<div class="menu-section-header">WORKSPACES</div>
				<a href="https://sibambo-rooms.vercel.app/">Rooms workspace ↗</a>
				<a href="https://sibambo-editor.vercel.app/">Editor workspace ↗</a>
				<div class="menu-section-header">BENCHMARK ROUTES</div>
				<a href="/" aria-current={current === 'dataset' ? 'page' : undefined}>Benchmark dataset</a>
				<a href="/five-way" aria-current={current === 'five-way' ? 'page' : undefined}>Five-way research</a>
				<a href="/benchmark" aria-current={current === 'benchmark' ? 'page' : undefined}>New benchmark</a>
				<a href="/capture" aria-current={current === 'capture' ? 'page' : undefined}>E4 capture</a>
				<a href={historicalHref} aria-current={current === 'historical' ? 'page' : undefined}>{historicalEngine.toUpperCase()} historical capture</a>
				<details class="mobile-build-details">
					<summary>Build {build.commit.slice(0, 8)} information</summary>
					<div class="mobile-build-detail-content">
						<p><strong>Running commit</strong><code>{build.commit}</code></p>
						<p><strong>Source fingerprint</strong><code>{build.sourceSha256}</code></p>
						<p><strong>Update check</strong><span>{updateState === 'checking' ? 'Checking live build…' : updateState === 'current' ? 'Live build matches this running commit.' : updateState === 'newer' ? `Live build ${liveCommit.slice(0, 8)} differs from this running commit.` : 'Update status unknown.'}</span></p>
						<p><strong>Build input modified</strong><code>{pathSummary(build.workingTree?.buildInputModifiedPaths)}</code></p>
						<p><strong>Build input untracked</strong><code>{pathSummary(build.workingTree?.buildInputUntrackedPaths)}</code></p>
						<p><strong>Other modified</strong><code>{pathSummary(build.workingTree?.otherModifiedPaths)}</code></p>
						<p><strong>Other untracked</strong><code>{pathSummary(build.workingTree?.otherUntrackedPaths)}</code></p>
						<p><strong>Generated output</strong><code>{pathSummary(build.workingTree?.generatedOutputPaths)}</code></p>
						{#if updateState === 'newer'}<button type="button" class="mobile-reload" onclick={reloadForNewBuild}>New build available · Reload</button>{/if}
					</div>
				</details>
			</div>
		</details>

		<button class="theme-toggle" type="button" aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'} title={darkMode ? 'Light mode' : 'Dark mode'} onclick={toggleTheme}>
			{#if darkMode}
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>
			{:else}
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/></svg>
			{/if}
		</button>

		<details class="build-details">
			<summary aria-label="Build information">
				<span class="commit-pill">{build.commit.slice(0, 8)}</span>
			</summary>
			<div class="build-detail-panel">
				<div class="build-panel-header">
					<strong>Scientific Build Identity</strong>
					<span class="build-status-pill">{updateState === 'current' ? 'SYNCED' : updateState === 'newer' ? 'OUTDATED' : 'LIVE'}</span>
				</div>
				<p><strong>Running commit</strong><code>{build.commit}</code></p>
				<p><strong>Source fingerprint</strong><code data-testid="build-fingerprint">{build.sourceSha256}</code></p>
				<p><strong>Update check</strong><span>{updateState === 'checking' ? 'Checking live build…' : updateState === 'current' ? 'Live build matches this running commit.' : updateState === 'newer' ? `Live build ${liveCommit.slice(0, 8)} differs from this running commit.` : 'Update status unknown. The running build label is unchanged.'}</span></p>
				<p><strong>Build input modified</strong><code>{pathSummary(build.workingTree?.buildInputModifiedPaths)}</code></p>
				<p><strong>Build input untracked</strong><code>{pathSummary(build.workingTree?.buildInputUntrackedPaths)}</code></p>
				<p><strong>Other modified</strong><code>{pathSummary(build.workingTree?.otherModifiedPaths)}</code></p>
				<p><strong>Other untracked</strong><code>{pathSummary(build.workingTree?.otherUntrackedPaths)}</code></p>
				<p><strong>Generated output</strong><code>{pathSummary(build.workingTree?.generatedOutputPaths)}</code></p>
				<p><strong>Build captured</strong><span>{build.capturedAt}</span></p>
			</div>
		</details>
	</div>

	{#if updateState === 'newer'}
		<button type="button" class="build-update" onclick={reloadForNewBuild} aria-label="New build available · Reload">New build available · Reload</button>
	{/if}

	<nav class="mobile-routebar" aria-label="Benchmark mobile navigation">
		<a href="/" aria-current={current === 'dataset' ? 'page' : undefined}>Dataset</a>
		<a href="/five-way" aria-current={current === 'five-way' ? 'page' : undefined}>Five-way</a>
		<a href="/benchmark" aria-current={current === 'benchmark' ? 'page' : undefined}>Benchmark</a>
		<a href="/capture" aria-current={current === 'capture' ? 'page' : undefined}>Capture</a>
		<a href={historicalHref} aria-current={current === 'historical' ? 'page' : undefined}>Historical</a>
	</nav>
</header>
