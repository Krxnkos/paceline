<script lang="ts">
	import { onMount } from 'svelte';
	import { flip } from 'svelte/animate';
	import { fly, fade, slide } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import PageHead from '#lib/ui/PageHead.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Toggle from '#lib/ui/Toggle.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { workspace, openTask } from '#lib/stores/workspace.svelte.ts';
	import { api } from '#lib/stores/auth.svelte.ts';
	import { clock } from '#lib/stores/clock.svelte.ts';
	import { toast } from '#lib/stores/toast.svelte.ts';
	import { code } from '#lib/domain/forecast.ts';
	import { fmtDur, fmtShort, minToHM } from '#lib/domain/dates.ts';
	import { catSwatch } from '#lib/ui/categories.ts';
	import { labelBar, labelCls, input, inputLg } from '#lib/ui/styles.ts';
	import type { Suggestion } from '#lib/domain/smart.ts';
	import type { Task } from '#lib/types.ts';

	let text = $state('');
	// What the engine worked out, plus anything the person changed by hand.
	let edits = $state<Partial<Suggestion>>({});
	let ai = $state<Suggestion | null>(null);
	let asking = $state(false);
	let aiStatus = $state<{ configured: boolean; limit: number; left: number } | null>(null);

	onMount(async () => {
		const r = await api<{ configured: boolean; limit: number; left: number }>('GET', '/api/smart');
		if (r.ok && r.data) aiStatus = r.data;
	});

	// Debounced so it doesn't flicker on every key.
	let settled = $state('');
	$effect(() => {
		const t = text;
		const id = setTimeout(() => (settled = t), 180);
		return () => clearTimeout(id);
	});
	$effect(() => {
		void settled;
		ai = null;
		edits = {};
	});

	const local = $derived(settled.trim() ? workspace.suggest(settled) : null);
	const base = $derived(ai ?? local);
	const s = $derived(base ? ({ ...base, ...edits } as Suggestion) : null);

	const durations = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360].map((m) => ({
		value: m,
		label: fmtDur(m)
	}));

	async function askAI() {
		if (!text.trim() || asking) return;
		asking = true;
		const r = await workspace.suggestAI(text.trim());
		asking = false;
		if (r.suggestion) {
			ai = r.suggestion;
			edits = {};
			if (aiStatus && r.left !== undefined) aiStatus = { ...aiStatus, left: r.left };
		} else
			toast(r.error ?? 'The AI didn’t answer. The built-in suggestion still works.', {
				tone: 'err'
			});
	}

	function add(e?: Event) {
		e?.preventDefault();
		if (!s || !s.title.trim()) return;
		const t = workspace.addSmart(s);
		text = '';
		const where = workspace.explain(t);
		toast(`${code(t.code)} added · ${where.text}`, {
			action: 'Open',
			onAction: () => openTask(t.id)
		});
	}

	function toggleLabel(id: string) {
		if (!s) return;
		edits = {
			...edits,
			labels: s.labels.includes(id) ? s.labels.filter((x) => x !== id) : [...s.labels, id]
		};
	}

	// ── The list ──────────────────────────────────────────────
	const open = $derived(
		workspace.tasks
			.filter((t) => t.status !== 'done' && !t.someday)
			.map((t) => ({ t, b: workspace.plan.placed[t.id]?.blocks[0] }))
			.sort((x, y) => {
				const kx = x.b ? `${x.b.date}${String(x.b.start).padStart(4, '0')}` : `9${x.t.due ?? '9'}`;
				const ky = y.b ? `${y.b.date}${String(y.b.start).padStart(4, '0')}` : `9${y.t.due ?? '9'}`;
				return kx < ky ? -1 : kx > ky ? 1 : x.t.code - y.t.code;
			})
	);
	const doneToday = $derived(
		workspace.tasks.filter((t) => t.status === 'done' && t.doneAt === clock.today)
	);
	const when = (t: Task, b?: { date: string; start: number }) =>
		b
			? b.date === clock.today
				? `Today ${minToHM(b.start)}`
				: `${fmtShort(b.date)} ${minToHM(b.start)}`
			: t.inbox
				? 'In the inbox'
				: t.waiting
					? `Waiting for ${t.waiting}`
					: 'Not planned yet';
</script>

<svelte:head><title>Paceline · Smart to-do</title></svelte:head>

<div class="mx-auto flex max-w-[920px] flex-col gap-6 px-4 pt-7 pb-16 nav:px-8">
	<PageHead
		index="15"
		eyebrow="Smart to-do · write it how you’d say it"
		title="Just say what"
		accent="needs doing."
	/>

	<form onsubmit={add} class="flex flex-col gap-3">
		<label class="sr-only" for="smart">New to-do</label>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			id="smart"
			bind:value={text}
			autofocus
			autocomplete="off"
			placeholder="e.g. Email Sam the budget by Friday · Write the Q3 report · Book the dentist"
			class="{inputLg} h-14 text-[17px]"
		/>

		{#if s}
			<div
				class="flex flex-col gap-4 border border-line-2 bg-surface p-4"
				in:fly={{ y: 8, duration: 220, easing: cubicOut }}
			>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<span class="font-mono text-[10.5px] tracking-[0.12em] text-muted uppercase">
						{s.source === 'ai'
							? '✨ Worked out by AI'
							: 'Worked out from your words and past tasks'}
					</span>
					<span class="text-[15px] font-bold">{s.title}</span>
				</div>

				<div class="grid gap-3 sm:grid-cols-3">
					<label
						class="flex flex-col gap-1 font-mono text-[10px] tracking-[0.1em] text-muted uppercase"
						>Time
						<Select
							value={s.estimateMin}
							options={durations.some((d) => d.value === s.estimateMin)
								? durations
								: [{ value: s.estimateMin, label: fmtDur(s.estimateMin) }, ...durations]}
							onchange={(e) => (edits = { ...edits, estimateMin: Number(e.currentTarget.value) })}
						/>
					</label>
					<label
						class="flex flex-col gap-1 font-mono text-[10px] tracking-[0.1em] text-muted uppercase"
						>Category
						<Select
							value={s.category}
							options={workspace.catNames.map((c) => ({ value: c, label: c }))}
							onchange={(e) => (edits = { ...edits, category: e.currentTarget.value })}
						/>
					</label>
					<label
						class="flex flex-col gap-1 font-mono text-[10px] tracking-[0.1em] text-muted uppercase"
						>Priority
						<Select
							value={s.priority}
							options={[1, 2, 3, 4, 5].map((p) => ({
								value: p,
								label: ['', '1 · highest', '2 · high', '3 · normal', '4 · low', '5 · lowest'][p]
							}))}
							onchange={(e) =>
								(edits = {
									...edits,
									priority: Number(e.currentTarget.value) as Suggestion['priority']
								})}
						/>
					</label>
					<label
						class="flex flex-col gap-1 font-mono text-[10px] tracking-[0.1em] text-muted uppercase"
						>Due
						<input
							type="date"
							value={s.due ?? ''}
							min={clock.today}
							class="{input} font-mono text-[13px]"
							onchange={(e) => (edits = { ...edits, due: e.currentTarget.value || null })}
						/>
					</label>
					<label
						class="flex flex-col gap-1 font-mono text-[10px] tracking-[0.1em] text-muted uppercase"
						>Project
						<Select
							value={s.projectId ?? ''}
							options={[
								{ value: '', label: 'No project' },
								...workspace.projects.map((p) => ({ value: p.id, label: p.name }))
							]}
							onchange={(e) => (edits = { ...edits, projectId: e.currentTarget.value || null })}
						/>
					</label>
					<div class="flex items-end">
						<Toggle
							label="Quick win"
							hint="fills a gap"
							checked={s.quick}
							onchange={(v) => (edits = { ...edits, quick: v })}
						/>
					</div>
				</div>

				{#if workspace.labels.length}
					<div class="flex flex-wrap gap-1.5">
						{#each workspace.labels as l (l.id)}
							{@const on = s.labels.includes(l.id)}
							<button
								type="button"
								aria-pressed={on}
								onclick={() => toggleLabel(l.id)}
								class="inline-flex items-center gap-1.5 border px-2 py-1 text-[12px] font-semibold transition-colors {on
									? labelCls[l.color]
									: 'border-line-2 text-muted hover:text-ink'}"
								><span class="size-1.5 {labelBar[l.color]}"></span>{l.name}</button
							>
						{/each}
					</div>
				{/if}

				{#if s.subtasks.length}
					<ul class="m-0 flex list-none flex-col gap-1 p-0" transition:slide>
						{#each s.subtasks as st (st)}
							<li class="flex items-center gap-2 text-[13.5px] text-ink-2">
								<span class="size-1.5 bg-line-3"></span>{st}
							</li>
						{/each}
					</ul>
				{/if}

				{#if s.why.length}
					<p class="m-0 text-[12.5px] leading-relaxed text-muted">Why: {s.why.join(' · ')}</p>
				{/if}

				<div class="flex flex-wrap items-center gap-2">
					<Button type="submit" variant="primary" icon="plus">Add to my plan</Button>
					{#if aiStatus && aiStatus.limit > 0 && aiStatus.configured}
						<Button variant="secondary" disabled={asking || aiStatus.left <= 0} onclick={askAI}
							>{asking ? 'Thinking…' : '✨ Ask AI'}<span class="font-mono text-[10px] text-muted"
								>{aiStatus.left} left today</span
							></Button
						>
					{:else if aiStatus && aiStatus.limit === 0}
						<span class="text-[12.5px] text-muted"
							>AI suggestions come with <a href="/settings#plan" class="underline"
								>Pro and Ultimate</a
							>.</span
						>
					{:else if aiStatus && !aiStatus.configured}
						<span class="text-[12.5px] text-muted">AI isn’t switched on for this Paceline yet.</span
						>
					{/if}
				</div>
			</div>
		{:else}
			<p class="m-0 text-[13.5px] text-muted" in:fade>
				Write a to-do the way you’d say it. Paceline works out how long it’ll take, its category,
				labels, priority and due date, learning from how long your own tasks really took. Then it
				finds the time for it.
			</p>
		{/if}
	</form>

	<section aria-label="Your to-dos" class="flex flex-col">
		<div
			class="flex items-baseline justify-between border-b border-line pb-2 font-mono text-[11px] tracking-[0.12em] text-muted uppercase"
		>
			<span>Your to-dos</span><span>{open.length} open · {doneToday.length} done today</span>
		</div>
		{#each open.slice(0, 60) as { t, b } (t.id)}
			<div
				class="pl-lift flex items-center gap-3 border-b border-line py-2.5"
				animate:flip={{ duration: 260, easing: cubicOut }}
				in:fly={{ y: -8, duration: 220 }}
				out:fly={{ x: 40, duration: 200 }}
			>
				<Checkbox
					checked={false}
					label="Complete {t.title}"
					onchange={() => workspace.complete(t.id)}
				/>
				<span class="size-2 flex-none {catSwatch(t.category)}"></span>
				<button type="button" class="min-w-0 flex-1 text-left" onclick={() => openTask(t.id)}>
					<span class="block truncate text-[14.5px] font-semibold hover:underline">{t.title}</span>
					<span class="font-mono text-[10.5px] tracking-[0.04em] text-muted uppercase"
						>{fmtDur(t.estimateMin)} · {t.category}{t.due
							? ` · due ${fmtShort(t.due)}`
							: ''}{t.quick ? ' · quick win' : ''}</span
					>
				</button>
				<span
					class="hidden flex-none font-mono text-[11px] sm:block {b?.date === clock.today
						? 'text-accent-text'
						: 'text-muted'}">{when(t, b)}</span
				>
			</div>
		{:else}
			<p class="m-0 py-6 text-sm text-muted">Nothing to do. Enjoy it, or add something above.</p>
		{/each}
		{#if open.length > 60}
			<a
				href="/table"
				class="pt-3 font-mono text-[11px] tracking-[0.1em] text-muted uppercase hover:text-ink"
				>All {open.length} in the table <Icon name="arrowRight" size={12} /></a
			>
		{/if}
	</section>
</div>
