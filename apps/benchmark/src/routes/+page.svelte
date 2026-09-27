<script lang="ts">
	import ResearchDataset from '$lib/research/ResearchDataset.svelte';
	import '$lib/research/platform.css';
	const build = __SIBAMBO_APP_BUILD__;
</script>

<svelte:head>
	<title>Sibambo Benchmark</title>
	<meta name="description" content="Save, compare, evaluate, and export reproducible model rendering observations." />
</svelte:head>

<main data-app="benchmark">
<header class="app-header">
	<a href="/" class="brand">Sibambo <small>BENCHMARK</small></a>
	<nav aria-label="Benchmark tools"><a href="/">Dataset and evaluations</a><a href="/capture">E4 capture</a></nav>
	<output data-testid="build-fingerprint" aria-label="Build fingerprint">{build.sourceSha256}</output>
</header>
<ResearchDataset />
</main>

<style>
	:global(body) { margin: 0; }
	.app-header { min-height: 52px; display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0 1.25rem; background: #fff; border-bottom: 1px solid #e2e6ea; font: 14px system-ui, sans-serif; }
	.brand { color: #202a34; font-weight: 750; text-decoration: none; }
	.brand small { margin-left: .45rem; color: #8a2841; font-size: .68rem; letter-spacing: .08em; }
	nav a { color: #495561; }
	output { max-width: 27vw; color: #6d7780; font: 10px ui-monospace, monospace; overflow-wrap: anywhere; }
</style>
