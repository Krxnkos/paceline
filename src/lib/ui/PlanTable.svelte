<script lang="ts">
	import Icon from './Icon.svelte';
	import { FEATURES, type Tier } from '../tiers.ts';

	/** What each plan includes. `current` highlights the person's own plan. */
	let { current }: { current?: Tier } = $props();
	const cols: { id: Tier; label: string }[] = [
		{ id: 'free', label: 'Free' },
		{ id: 'pro', label: 'Pro' },
		{ id: 'ultimate', label: 'Ultimate' }
	];
	const groups = [...new Set(FEATURES.map((f) => f.group))];
</script>

<div class="overflow-x-auto border border-line">
	<table class="w-full min-w-[560px] border-collapse text-[13.5px]">
		<thead>
			<tr>
				<th
					scope="col"
					class="border-b border-line px-4 py-3 text-left font-mono text-[10.5px] font-medium tracking-[0.12em] text-muted uppercase"
					>Feature</th
				>
				{#each cols as c (c.id)}
					<th
						scope="col"
						class="border-b border-line px-3 py-3 text-center text-[14px] font-extrabold {current ===
						c.id
							? 'bg-accent/10 text-accent-text'
							: ''}"
						>{c.label}{#if current === c.id}<span
								class="block font-mono text-[9.5px] font-medium tracking-[0.1em] uppercase"
								>Your plan</span
							>{/if}</th
					>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each groups as g (g)}
				<tr>
					<th
						colspan="4"
						scope="colgroup"
						class="bg-panel px-4 py-2 text-left font-mono text-[10px] font-medium tracking-[0.14em] text-muted uppercase"
						>{g}</th
					>
				</tr>
				{#each FEATURES.filter((f) => f.group === g) as f (f.name)}
					<tr class="border-b border-line last:border-0">
						<th scope="row" class="px-4 py-2.5 text-left font-normal text-ink-2">{f.name}</th>
						{#each cols as c (c.id)}
							{@const v = f[c.id]}
							<td class="px-3 py-2.5 text-center {current === c.id ? 'bg-accent/5' : ''}">
								{#if v === true}<span class="inline-grid text-accent-text" aria-label="Included"
										><Icon name="check" size={16} /></span
									>
								{:else if v === false}<span class="text-faint" aria-label="Not included">—</span>
								{:else}<span class="font-mono text-[12px]">{v}</span>{/if}
							</td>
						{/each}
					</tr>
				{/each}
			{/each}
		</tbody>
	</table>
</div>
