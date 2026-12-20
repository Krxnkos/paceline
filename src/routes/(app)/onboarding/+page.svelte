<script lang="ts">
	import { goto } from '$app/navigation';
	import { fly, fade } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import Mark from '#lib/ui/Mark.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Button from '#lib/ui/Button.svelte';
	import PlanTable from '#lib/ui/PlanTable.svelte';
	import { workspace } from '#lib/stores/workspace.svelte.ts';
	import { auth } from '#lib/stores/auth.svelte.ts';
	import { toast } from '#lib/stores/toast.svelte.ts';
	import { DOW_SHORT, fmtDur, fmtShort } from '#lib/domain/dates.ts';
	import { input, inputLg } from '#lib/ui/styles.ts';
	import type { DailyMethod, DayPattern, Weekday } from '#lib/types.ts';

	/**
	 * First run: a short guided tour that explains how Paceline is used and sets the
	 * basics (working week, planning style) before the plan is created.
	 */
	const STEPS = [
		'Welcome',
		'Your week',
		'How you plan',
		'Smart to-do',
		'Stay in sync',
		'Plans',
		'Start'
	];
	let step = $state(0);
	let dir = $state(1);
	const go = (n: number) => {
		dir = n > step ? 1 : -1;
		step = Math.max(0, Math.min(STEPS.length - 1, n));
	};

	// Your week (applied to a blank plan; the example keeps its own week).
	const ORDER: Weekday[] = [1, 2, 3, 4, 5, 6, 0];
	let days = $state<Weekday[]>([1, 2, 3, 4, 5]);
	let startAt = $state('09:00');
	let endAt = $state('17:00');
	let lunch = $state(true);

	const STYLES: { id: DailyMethod; name: string; blurb: string }[] = [
		{
			id: 'must3',
			name: 'Must-dos',
			blurb: 'Three things that make the day a win. Two more unlock after.'
		},
		{
			id: 'frog',
			name: 'Eat the frog',
			blurb: 'Your hardest, most important task goes first thing.'
		},
		{ id: 'ivy', name: 'Ivy Lee', blurb: 'Six tasks, worked strictly in the order you set.' },
		{ id: 'one35', name: '1-3-5', blurb: 'One big, three medium and five small: a realistic day.' }
	];
	let style = $state<DailyMethod>('must3');

	// Smart to-do demo, with the built-in engine.
	let demo = $state('Email Sam the budget by Friday');
	const s = $derived(demo.trim() ? workspace.suggest(demo) : null);

	function start(kind: 'example' | 'blank') {
		workspace.start(kind);
		if (kind === 'blank') {
			const work: DayPattern = {
				kind: 'work',
				start: startAt,
				end: endAt,
				...(lunch ? { lunch: ['12:30', '13:00'] as [string, string] } : {})
			};
			workspace.updateSettings({
				pattern: Object.fromEntries(
					ORDER.map((d) => [d, days.includes(d) ? work : { kind: 'off' }])
				) as Record<Weekday, DayPattern>
			});
		}
		if (style !== 'must3') workspace.updateSettings({ dailyMethod: style });
		toast(
			kind === 'example'
				? 'Example plan loaded · reset it any time in Settings'
				: 'Your plan is ready · add your first to-do'
		);
		goto(kind === 'example' ? '/home' : '/todo');
	}

	const first = $derived((auth.user?.name ?? '').split(' ')[0]);
	// Taking the tour again: never replace a plan that already exists.
	const existing = $derived(workspace.status === 'ready' && !!workspace.data);
</script>

<svelte:head><title>Paceline · Welcome</title></svelte:head>

<div class="mx-auto flex min-h-full max-w-[880px] flex-col gap-8 px-4 py-10 nav:px-8 nav:py-12">
	<!-- Progress -->
	<nav aria-label="Setup steps" class="flex items-center gap-1.5">
		{#each STEPS as name, i (name)}
			<button
				type="button"
				class="group flex flex-1 flex-col gap-1.5 text-left"
				aria-current={i === step ? 'step' : undefined}
				onclick={() => go(i)}
			>
				<span
					class="h-1 transition-colors duration-300 {i <= step
						? 'bg-accent'
						: 'bg-line-2 group-hover:bg-line-3'}"
				></span>
				<span
					class="hidden font-mono text-[9.5px] tracking-[0.1em] uppercase sm:block {i === step
						? 'text-ink'
						: 'text-faint'}">{name}</span
				>
			</button>
		{/each}
	</nav>

	{#key step}
		<section
			class="flex flex-col gap-6"
			in:fly={{ x: 40 * dir, duration: 320, easing: cubicOut }}
			aria-label={STEPS[step]}
		>
			{#if step === 0}
				<div class="flex flex-col gap-4">
					<Mark width={56} />
					<h1 class="m-0 text-[38px] heavy leading-[1.05] sm:text-[52px]">
						Welcome{first ? `, ${first}` : ''}.<br /><span class="text-accent-text"
							>Say what needs doing.</span
						>
					</h1>
					<p class="m-0 max-w-[620px] text-[17px] leading-relaxed text-ink-3">
						Paceline is your personal dashboard for getting things done. Write to-dos the way you’d
						say them, and it works out how long each takes and fits it into your real week, around
						your calendar. This takes about a minute.
					</p>
				</div>
				<div class="grid gap-3 sm:grid-cols-3">
					{#each [{ icon: 'home', t: 'Home', d: 'Your day at a glance: what’s now, what’s next, your inbox, calendar and goals.' }, { icon: 'sparkle', t: 'Smart to-do', d: 'Type “Call the bank by Friday”. Paceline fills in the time, category and date.' }, { icon: 'week', t: 'Auto-planning', d: 'Everything is fitted into your working hours. Drag to move, confirm to lock.' }] as c, i (c.t)}
						<div
							class="flex flex-col gap-2 border border-line p-4"
							in:fly={{ y: 10, delay: 80 * i }}
						>
							<Icon name={c.icon as 'home'} size={20} />
							<span class="text-[16px] font-bold">{c.t}</span>
							<span class="text-[13.5px] leading-snug text-ink-3">{c.d}</span>
						</div>
					{/each}
				</div>
			{:else if step === 1}
				<div class="flex flex-col gap-2">
					<span class="eyebrow">Step 2 · Your week</span>
					<h2 class="m-0 text-[32px] heavy leading-tight">When do you work?</h2>
					<p class="m-0 text-[15px] text-ink-3">
						Paceline only plans inside these hours, leaving some time free as a buffer. Change any
						day later in Settings: half days, days away, personal days.
					</p>
				</div>
				<div class="flex flex-wrap gap-1.5" role="group" aria-label="Working days">
					{#each ORDER as d (d)}
						{@const on = days.includes(d)}
						<button
							type="button"
							aria-pressed={on}
							onclick={() => (days = on ? days.filter((x) => x !== d) : [...days, d])}
							class="h-12 w-14 border font-bold transition-all duration-200 active:scale-95 {on
								? 'border-ink bg-ink text-canvas'
								: 'border-line-2 text-muted hover:border-ink-3'}">{DOW_SHORT[d]}</button
						>
					{/each}
				</div>
				<div class="flex flex-wrap items-end gap-4">
					<label
						class="flex flex-col gap-1.5 font-mono text-[10.5px] tracking-[0.1em] text-muted uppercase"
						>Start<input
							type="time"
							step="900"
							bind:value={startAt}
							class="{input} w-32 font-mono"
						/></label
					>
					<label
						class="flex flex-col gap-1.5 font-mono text-[10.5px] tracking-[0.1em] text-muted uppercase"
						>Finish<input
							type="time"
							step="900"
							bind:value={endAt}
							class="{input} w-32 font-mono"
						/></label
					>
					<label class="flex h-10 items-center gap-2 text-[14px]"
						><input type="checkbox" bind:checked={lunch} class="size-4 accent-[var(--accent)]" /> Half-hour
						lunch at 12:30</label
					>
				</div>
				<p class="m-0 text-[13px] text-muted">
					Applies to a fresh plan. The example plan keeps its own week.
				</p>
			{:else if step === 2}
				<div class="flex flex-col gap-2">
					<span class="eyebrow">Step 3 · How you plan</span>
					<h2 class="m-0 text-[32px] heavy leading-tight">Pick a style for your day.</h2>
					<p class="m-0 text-[15px] text-ink-3">
						This shapes the short list on Home and Today. The Eisenhower Matrix, focus rhythms
						(Pomodoro, 52/17, Flowtime) and a weekly review are always there too.
					</p>
				</div>
				<div class="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Planning style">
					{#each STYLES as m (m.id)}
						<button
							type="button"
							role="radio"
							aria-checked={style === m.id}
							onclick={() => (style = m.id)}
							class="flex flex-col gap-1 border p-4 text-left transition-[border-color,background-color,transform] duration-200 active:scale-[0.98] {style ===
							m.id
								? 'border-ink bg-surface'
								: 'border-line-2 hover:border-ink-3'}"
						>
							<span class="text-[16px] font-bold">{m.name}</span>
							<span class="text-[13.5px] leading-snug text-ink-3">{m.blurb}</span>
						</button>
					{/each}
				</div>
			{:else if step === 3}
				<div class="flex flex-col gap-2">
					<span class="eyebrow">Step 4 · Smart to-do</span>
					<h2 class="m-0 text-[32px] heavy leading-tight">Write it how you’d say it.</h2>
					<p class="m-0 text-[15px] text-ink-3">
						Try it: change the text below. Paceline works out the details on the spot, and gets
						better as it learns how long your tasks really take. On Pro and Ultimate, ✨ Ask AI goes
						further and breaks big jobs into steps.
					</p>
				</div>
				<input bind:value={demo} class="{inputLg} h-14 text-[17px]" aria-label="Try a to-do" />
				{#if s}
					<div class="grid gap-2 sm:grid-cols-4" in:fade>
						{#each [{ l: 'Takes', v: fmtDur(s.estimateMin) }, { l: 'Category', v: s.category }, { l: 'Due', v: s.due ? fmtShort(s.due) : 'No date' }, { l: 'Kind', v: s.quick ? 'Quick win' : 'Planned block' }] as c (c.l)}
							<div class="flex flex-col gap-1 border border-line-2 bg-surface p-3">
								<span class="font-mono text-[10px] tracking-[0.12em] text-muted uppercase"
									>{c.l}</span
								>
								<span class="text-[16px] font-bold">{c.v}</span>
							</div>
						{/each}
					</div>
					<p class="m-0 text-[13px] text-muted">Why: {s.why.join(' · ')}</p>
				{/if}
				<p class="m-0 text-[13.5px] text-ink-3">
					Quick wins (15 minutes or less) fill the gaps between bigger work. Everything else gets a
					block in your calendar. Typing <span class="font-mono text-ink-2">!1</span>,
					<span class="font-mono text-ink-2">#admin</span>,
					<span class="font-mono text-ink-2">@fri</span>
					or <span class="font-mono text-ink-2">45m</span> sets things exactly.
				</p>
			{:else if step === 4}
				<div class="flex flex-col gap-2">
					<span class="eyebrow">Step 5 · Stay in sync</span>
					<h2 class="m-0 text-[32px] heavy leading-tight">
						Works with your calendar and the people around you.
					</h2>
				</div>
				<div class="grid gap-3 sm:grid-cols-3">
					{#each [{ icon: 'calendar', t: 'Your calendars in', d: 'Paste a Google, Apple or Outlook calendar link. Its events become busy time, so nothing is planned on top.' }, { icon: 'download', t: 'Your plan out', d: 'Turn on the calendar feed and your planned blocks show up in the calendar app you already use.' }, { icon: 'inbox', t: 'A shared inbox', d: 'Send people your inbox link and they can drop to-dos in, no account needed. They land in your Inbox to plan.' }] as c, i (c.t)}
						<div
							class="flex flex-col gap-2 border border-line p-4"
							in:fly={{ y: 10, delay: 80 * i }}
						>
							<Icon name={c.icon as 'calendar'} size={20} />
							<span class="text-[16px] font-bold">{c.t}</span>
							<span class="text-[13.5px] leading-snug text-ink-3">{c.d}</span>
						</div>
					{/each}
				</div>
				<p class="m-0 text-[13.5px] text-muted">
					Set these up whenever you like in Settings ▸ Calendar sync and Inbox sharing.
				</p>
			{:else if step === 5}
				<div class="flex flex-col gap-2">
					<span class="eyebrow">Step 6 · Plans</span>
					<h2 class="m-0 text-[32px] heavy leading-tight">What your plan includes.</h2>
					<p class="m-0 text-[15px] text-ink-3">
						Free covers the whole planner and the built-in smart engine. Pro and Ultimate add AI,
						more synced calendars and room to grow.
					</p>
				</div>
				<PlanTable current={auth.user?.tier} />
			{:else if existing}
				<div class="flex flex-col gap-3">
					<span class="eyebrow">Step 7 · Done</span>
					<h2 class="m-0 text-[32px] heavy leading-tight">That’s the tour.</h2>
					<p class="m-0 text-[15px] text-ink-3">
						Your plan stays exactly as it is. Change your week or planning style any time in
						Settings.
					</p>
					<div class="flex flex-wrap gap-2">
						<Button variant="primary" href="/home" iconRight="arrowRight">Back to Home</Button>
						<Button href="/settings">Open Settings</Button>
					</div>
				</div>
			{:else}
				<div class="flex flex-col gap-2">
					<span class="eyebrow">Step 7 · Start</span>
					<h2 class="m-0 text-[32px] heavy leading-tight">Pick a starting line.</h2>
				</div>
				<div class="grid gap-4 sm:grid-cols-2">
					<button
						type="button"
						onclick={() => start('example')}
						class="group flex flex-col gap-4 border border-accent/60 p-6 text-left transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-accent"
					>
						<span class="flex items-center justify-between"
							><span class="eyebrow text-accent-text">Recommended</span><Mark width={40} /></span
						>
						<span class="text-[24px] font-extrabold wide">Example plan</span>
						<span class="text-[14.5px] leading-relaxed text-ink-3"
							>A worked example with projects, meetings and goals, so every screen has something to
							show. Clear it any time.</span
						>
						<span class="mt-auto inline-flex items-center gap-2 font-bold text-accent-text"
							>Load the example <Icon name="arrowRight" size={15} /></span
						>
					</button>
					<button
						type="button"
						onclick={() => start('blank')}
						class="group flex flex-col gap-4 border border-line p-6 text-left transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-ink-3"
					>
						<span class="flex items-center justify-between"
							><span class="eyebrow">Clean sheet</span><Mark
								width={40}
								lead="var(--line-3)"
								ink="var(--line-2)"
							/></span
						>
						<span class="text-[24px] font-extrabold wide">Start fresh</span>
						<span class="text-[14.5px] leading-relaxed text-ink-3"
							>Your week as you set it ({days.length} day{days.length === 1 ? '' : 's'}, {startAt}–{endAt}).
							You’ll start on the Smart to-do.</span
						>
						<span class="mt-auto inline-flex items-center gap-2 font-bold text-ink"
							>Start blank <Icon name="arrowRight" size={15} /></span
						>
					</button>
				</div>
			{/if}
		</section>
	{/key}

	<div class="mt-auto flex items-center justify-between gap-3 border-t border-line pt-5">
		<Button variant="ghost" icon="chevronLeft" disabled={step === 0} onclick={() => go(step - 1)}
			>Back</Button
		>
		<span class="font-mono text-[11px] text-muted">{step + 1} / {STEPS.length}</span>
		{#if step < STEPS.length - 1}
			<Button
				variant="primary"
				iconRight="arrowRight"
				disabled={step === 1 && !days.length}
				onclick={() => go(step + 1)}>Next</Button
			>
		{:else}
			<span class="w-[88px]"></span>
		{/if}
	</div>
</div>
