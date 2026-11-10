<script lang="ts">
	import ResearchDataset from '$lib/research/ResearchDataset.svelte';
	import BenchmarkHeader from '$lib/research/BenchmarkHeader.svelte';
</script>

<svelte:head>
	<title>Sibambo Benchmark</title>
	<meta name="description" content="Save, compare, evaluate, and export reproducible model rendering observations." />
</svelte:head>

<div data-app="benchmark">
	<BenchmarkHeader current="dataset" />
	<ResearchDataset />
</div>
