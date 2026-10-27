<script lang="ts">
  import { goto } from '$app/navigation';
  import type { ActiveProfile } from './dual-profile';
  let { engine, profile }: { engine: string; profile: ActiveProfile } = $props();
</script>
<p>Current candidate comparison · matching provenance required.</p>
<label>Comparison profile<select value={profile} onchange={(event) => void goto(`/compare/${engine}?profile=${event.currentTarget.value}`)}><option value="exact">Exact</option><option value="visual">Visual</option></select></label>
