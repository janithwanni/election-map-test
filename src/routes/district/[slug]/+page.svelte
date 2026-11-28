<script lang="ts">
	import { page } from '$app/state';
	const name = $derived(page.data.election.indexBySlug.get(page.params.slug ?? '')?.name ?? 'District');
</script>

<!-- The map and panels live in +layout.svelte; this route only selects a district via its slug -->
<svelte:head><title>{name} District · Victorian State Election 2026</title></svelte:head>
