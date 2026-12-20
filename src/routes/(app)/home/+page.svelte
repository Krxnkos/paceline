<script lang="ts">
	import { flip } from 'svelte/animate';
	import { fly, fade } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import Button from '#lib/ui/Button.svelte';
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import ProgressBar from '#lib/ui/ProgressBar.svelte';
	import DailyList from '#lib/task/DailyList.svelte';
	import { workspace, openTask } from '#lib/stores/workspace.svelte.ts';
	import { auth } from '#lib/stores/auth.svelte.ts';
	import { clock } from '#lib/stores/clock.svelte.ts';
	import { focus } from '#lib/stores/focus.svelte.ts';
	import { ui } from '#lib/stores/ui.svelte.ts';
	import { toast } from '#lib/stores/toast.svelte.ts';
	import { agendaFor } from '#lib/task/agenda.ts';
	import { code, mustDos } from '#lib/domain/forecast.ts';
	import {
		DOW_SHORT,
		addDays,
		dow,
		fmtDur,
		fmtHours,
		fmtLong,
		fmtShort,
		minToHM,
		weekStart
	} from '#lib/domain/dates.ts';
	import { bookedMin, dayCapacity } from '#lib/domain/plan.ts';
	import { dailyFocus, goalProgress } from '#lib/domain/stats.ts';
	import { catSwatch } from '#lib/ui/categories.ts';
	import { inputLg } from '#lib/ui/styles.ts';

	/**
	 * Home: a personal dashboard of cards. Each can be hidden or moved; the layout is
	 * saved with the person's settings so it follows them to every device.
	 */
	const CARDS = [
		{ id: 'now', title: 'Right now', wide: false },
		{ id: 'smart', title: 'Smart add', wide: false },
		{ id: 'agenda', title: 'Today', wide: false },
		{ id: 'list', title: 'Today’s list', wide: false },
		{ id: 'inbox', title: 'Inbox', wide: false },
		{ id: 'calendar', title: 'Coming up', wide: false },
		{ id: 'quick', title: 'Quick wins', wide: false },
		{ id: 'focus', title: 'Focus', wide: false },
		{ id: 'week', title: 'Next 7 days', wide: false },
		{ id: 'goals', title: 'Goals', wide: false }
	] as const;
	type CardId = (typeof CARDS)[number]['id'];

	const today = $derived(clock.today);
	const prefs = $derived(workspace.settings.dashboard ?? { hidden: [], order: [] });
	const order = $derived(
		[...CARDS]
			.sort((a, b) => {
				const ia = prefs.order.indexOf(a.id);
				const ib = prefs.order.indexOf(b.id);
				return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
			})
			.map((c) => c.id)
	);
	const shown = $derived(order.filter((id) => !prefs.hidden.includes(id)));
	const hidden = $derived(order.filter((id) => prefs.hidden.includes(id)));
	let editing = $state(false);

	function save(next: { hidden: string[]; order: string[] }) {
		workspace.updateSettings({ dashboard: next });
	}
	function move(id: CardId, dir: -1 | 1) {
		const list = [...order];
		const i = list.indexOf(id);
		const j = i + dir;
		if (j < 0 || j >= list.length) return;
		[list[i], list[j]] = [list[j], list[i]];
		save({ hidden: prefs.hidden, order: list });
	}
	const hide = (id: CardId) => save({ hidden: [...prefs.hidden, id], order });
	const show = (id: string) => save({ hidden: prefs.hidden.filter((x) => x !== id), order });
	const title = (id: string) => CARDS.find((c) => c.id === id)?.title ?? id;

	// ── Data for the cards ────────────────────────────────────
	const first = $derived((auth.user?.name ?? '').trim().split(/\s+/)[0]);
	const hello = $derived(
		clock.minute < 12 * 60
			? 'Good morning'
			: clock.minute < 18 * 60
				? 'Good afternoon'
				: 'Good evening'
	);
	const agenda = $derived(
		agendaFor(
			today,
			workspace.plan,
			workspace.tasks,
			workspace.meetings,
			workspace.settings,
			clock.minute,
			today,
			workspace.awaiting
		).filter((a) => a.kind !== 'lunch' && a.kind !== 'reserved' && !a.history)
	);
	const now = $derived(agenda.find((a) => a.state === 'now') ?? null);
	const next = $derived(agenda.find((a) => a.state === 'future') ?? null);
	const upcoming = $derived(agenda.filter((a) => a.state !== 'past').slice(0, 6));
	const booked = $derived(bookedMin(workspace.plan, today));
	const capacity = $derived(dayCapacity(workspace.settings, workspace.meetings, today));
	const dueToday = $derived(
		workspace.tasks.filter((t) => t.status !== 'done' && t.due === today).length
	);
	const musts = $derived(mustDos(workspace.tasks, workspace.plan, today).slice(0, 3));
	const inbox = $derived(
		workspace.tasks.filter((t) => t.inbox && t.status !== 'done').sort((a, b) => b.code - a.code)
	);
	const quick = $derived(
		workspace.tasks.filter((t) => t.quick && t.status !== 'done' && !t.someday).slice(0, 4)
	);
	const coming = $derived(
		workspace.meetings
			.filter((m) => m.date > today || (m.date === today && m.end > minToHM(clock.minute)))
			.filter((m) => m.date <= addDays(today, 7))
			.sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1))
			.slice(0, 6)
	);
	const calName = (src?: string) => workspace.settings.calendars?.find((c) => c.id === src)?.name;
	const days14 = $derived(dailyFocus(workspace.tasks, addDays(today, -13), today));
	const focusWeek = $derived(
		days14.filter((d) => d.date >= weekStart(today)).reduce((n, d) => n + d.minutes, 0)
	);
	const focusMax = $derived(Math.max(60, ...days14.map((d) => d.minutes)));
	// The next seven days, so a Sunday shows the week ahead rather than the one just gone.
	const weekDays = $derived(Array.from({ length: 7 }, (_, i) => addDays(today, i)));
	const goals = $derived(
		workspace.goals
			.map((g) => ({
				g,
				p: goalProgress(g, workspace.tasks, workspace.projects, workspace.plan, today)
			}))
			.filter((x) => x.p.pace !== 'Achieved')
			.slice(0, 3)
	);

	// Smart add, right here.
	let smartText = $state('');
	const smart = $derived(smartText.trim() ? workspace.suggest(smartText) : null);
	function addSmart(e: SubmitEvent) {
		e.preventDefault();
		if (!smart) return;
		const t = workspace.addSmart(smart);
		smartText = '';
		toast(`${code(t.code)} · ${workspace.explain(t).text}`, {
			action: 'Open',
			onAction: () => openTask(t.id)
		});
	}

	function startFocus(id: string | null) {
		focus.start(id);
		ui.focusOpen = true;
	}
</script>

<svelte:head><title>Paceline · Home</title></svelte:head>

{#snippet head(id: CardId, extra?: string)}
	<div
		class="flex items-center justify-between gap-2 border-b border-line px-4 py-3 font-mono text-[11px] tracking-[0.14em] text-muted uppercase"
	>
		<span>{title(id)}</span>
		{#if editing}
			<span class="flex items-center gap-0.5">
				<button
					type="button"
					class="grid size-7 place-items-center hover:bg-hover hover:text-ink"
					aria-label="Move {title(id)} earlier"
					onclick={() => move(id, -1)}><Icon name="chevronLeft" size={14} /></button
				>
				<button
					type="button"
					class="grid size-7 place-items-center hover:bg-hover hover:text-ink"
					aria-label="Move {title(id)} later"
					onclick={() => move(id, 1)}><Icon name="chevronRight" size={14} /></button
				>
				<button
					type="button"
					class="grid size-7 place-items-center hover:bg-hover hover:text-flare"
					aria-label="Hide {title(id)}"
					onclick={() => hide(id)}><Icon name="x" size={14} /></button
				>
			</span>
		{:else if extra}
			<span>{extra}</span>
		{/if}
	</div>
{/snippet}

<div class="flex flex-col gap-6 px-4 pt-7 pb-12 nav:px-8">
	<header class="flex flex-wrap items-end justify-between gap-4" in:fly={{ y: 8, duration: 260 }}>
		<div class="flex flex-col gap-2">
			<span class="eyebrow">{fmtLong(today)}</span>
			<h1 class="m-0 text-[34px] heavy leading-none sm:text-[44px]">
				{hello}{first ? `, ${first}` : ''}.
			</h1>
			<p class="m-0 text-[15px] text-ink-3">
				{fmtHours(booked)} of {fmtHours(capacity)} h planned{dueToday
					? ` · ${dueToday} due today`
					: ''}{next ? ` · next: ${next.title} at ${minToHM(next.start)}` : ''}.
			</p>
		</div>
		<div class="flex flex-wrap gap-2">
			<Button
				variant={editing ? 'primary' : 'secondary'}
				icon="edit"
				onclick={() => (editing = !editing)}>{editing ? 'Done' : 'Customise'}</Button
			>
		</div>
	</header>

	{#if editing && hidden.length}
		<div
			class="flex flex-wrap items-center gap-2 border border-dashed border-line-3 p-3"
			transition:fade
		>
			<span class="font-mono text-[11px] tracking-[0.12em] text-muted uppercase">Hidden</span>
			{#each hidden as id (id)}
				<Button size="sm" icon="plus" variant="ghost" onclick={() => show(id)}>{title(id)}</Button>
			{/each}
		</div>
	{/if}

	<div class="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
		{#each shown as id (id)}
			<section
				aria-label={title(id)}
				class="min-w-0 border bg-surface/40 {editing
					? 'border-dashed border-line-3'
					: 'border-line'}"
				animate:flip={{ duration: 300, easing: cubicOut }}
				in:fly={{ y: 10, duration: 260 }}
			>
				{#if id === 'now'}
					{@render head(id)}
					<div class="flex flex-col gap-3 p-4">
						{#if now}
							<span class="font-mono text-[10.5px] tracking-[0.12em] text-accent-text uppercase"
								>Now · {now.end - clock.minute} min left</span
							>
							<button
								type="button"
								class="text-left text-[20px] heavy leading-snug hover:underline"
								onclick={() => now?.task && openTask(now.task.id)}>{now.title}</button
							>
							<div class="h-1.5 bg-panel">
								<div
									class="h-1.5 bg-accent transition-[width] duration-700"
									style="width: {Math.min(
										100,
										((clock.minute - now.start) / Math.max(1, now.end - now.start)) * 100
									)}%"
								></div>
							</div>
							{#if now.task}<div>
									<Button
										size="sm"
										variant="primary"
										icon="focus"
										onclick={() => startFocus(now!.task!.id)}>Focus on it</Button
									>
								</div>{/if}
						{:else}
							<span class="text-[15px] text-ink-3">Nothing lit right now.</span>
						{/if}
						{#if next}
							<span class="text-[13px] text-muted"
								>Next: <strong class="text-ink-2">{next.title}</strong> at {minToHM(
									next.start
								)}</span
							>
						{/if}
					</div>
				{:else if id === 'smart'}
					{@render head(id)}
					<form class="flex flex-col gap-2.5 p-4" onsubmit={addSmart}>
						<input
							bind:value={smartText}
							placeholder="What needs doing? e.g. Call the bank by Friday"
							class="{inputLg} h-11 text-[15px]"
							aria-label="Smart add"
						/>
						{#if smart}
							<span class="font-mono text-[10.5px] tracking-[0.06em] text-muted uppercase" in:fade>
								{fmtDur(smart.estimateMin)} · {smart.category}{smart.due
									? ` · due ${fmtShort(smart.due)}`
									: ''}{smart.quick ? ' · quick win' : ''} · P{smart.priority}
							</span>
							<div class="flex gap-2">
								<Button size="sm" variant="primary" type="submit" icon="plus">Add</Button><Button
									size="sm"
									variant="ghost"
									href="/todo">More detail</Button
								>
							</div>
						{:else}
							<span class="text-[12.5px] text-muted"
								>Paceline works out the time, category and date, then plans it.</span
							>
						{/if}
					</form>
				{:else if id === 'agenda'}
					{@render head(id, `${upcoming.length} to go`)}
					<div class="flex flex-col p-2">
						{#each upcoming as a (a.key)}
							<button
								type="button"
								class="flex items-center gap-3 px-2 py-2 text-left hover:bg-hover"
								onclick={() =>
									a.task ? openTask(a.task.id) : a.meeting && ui.openMeeting(a.meeting)}
							>
								<span
									class="w-11 font-mono text-[11.5px] {a.state === 'now'
										? 'text-accent-text'
										: 'text-muted'}">{minToHM(a.start)}</span
								>
								<span
									class="size-2 flex-none {a.kind === 'meeting'
										? 'bg-ice'
										: a.task
											? catSwatch(a.task.category)
											: 'bg-line-3'}"
								></span>
								<span
									class="min-w-0 flex-1 truncate text-[13.5px] {a.state === 'now'
										? 'font-bold'
										: ''}">{a.title}</span
								>
							</button>
						{:else}
							<p class="m-0 p-3 text-sm text-muted">Nothing else today.</p>
						{/each}
						<a
							href="/today"
							class="px-2 pt-2 font-mono text-[10.5px] tracking-[0.1em] text-muted uppercase hover:text-ink"
							>Open Today →</a
						>
					</div>
				{:else if id === 'list'}
					{#if editing}{@render head(id)}{/if}
					{#if (workspace.settings.dailyMethod ?? 'must3') === 'must3'}
						{#if !editing}{@render head(id, 'Must-dos')}{/if}
						<div class="flex flex-col">
							{#each musts as t, i (t.id)}
								<div class="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0">
									<span
										class="w-5 text-[15px] heavy {t.status === 'done'
											? 'text-faint'
											: 'text-accent-text'}">{i + 1}</span
									>
									<button
										type="button"
										class="min-w-0 flex-1 truncate text-left text-[13.5px] font-semibold {t.status ===
										'done'
											? 'text-faint line-through'
											: 'hover:underline'}"
										onclick={() => openTask(t.id)}>{t.title}</button
									>
									<Checkbox
										checked={t.status === 'done'}
										label="Complete {t.title}"
										onchange={() => workspace.complete(t.id)}
									/>
								</div>
							{:else}
								<p class="m-0 p-4 text-sm text-muted">Nothing on the list yet.</p>
							{/each}
						</div>
					{:else}
						<DailyList method={workspace.settings.dailyMethod as 'ivy' | 'one35' | 'frog'} />
					{/if}
				{:else if id === 'inbox'}
					{@render head(id, `${inbox.length} to triage`)}
					<div class="flex flex-col p-2">
						{#each inbox.slice(0, 4) as t (t.id)}
							<button
								type="button"
								class="flex flex-col px-2 py-2 text-left hover:bg-hover"
								onclick={() => openTask(t.id)}
							>
								<span class="truncate text-[13.5px] font-semibold">{t.title}</span>
								{#if t.notes?.startsWith('From ')}<span
										class="truncate font-mono text-[10.5px] text-muted"
										>{t.notes.split('\n')[0]}</span
									>{/if}
							</button>
						{:else}
							<p class="m-0 p-3 text-sm text-muted">Inbox zero.</p>
						{/each}
						<a
							href="/inbox"
							class="px-2 pt-2 font-mono text-[10.5px] tracking-[0.1em] text-muted uppercase hover:text-ink"
							>Open the inbox →</a
						>
					</div>
				{:else if id === 'calendar'}
					{@render head(id, 'Next 7 days')}
					<div class="flex flex-col p-2">
						{#each coming as m (m.id)}
							<div class="flex items-center gap-3 px-2 py-2">
								<span class="w-20 font-mono text-[11px] text-muted"
									>{m.date === today
										? 'Today'
										: `${DOW_SHORT[dow(m.date)]} ${fmtShort(m.date).split(' ').slice(1).join(' ')}`}</span
								>
								<span class="w-11 font-mono text-[11px]">{m.start}</span>
								<span class="min-w-0 flex-1 truncate text-[13.5px]">{m.title}</span>
								{#if m.source}<span class="font-mono text-[9.5px] text-faint uppercase"
										>{calName(m.source)}</span
									>{/if}
							</div>
						{:else}
							<p class="m-0 p-3 text-sm text-muted">
								Nothing booked. <a href="/settings#sync" class="underline">Sync a calendar</a> to see
								it here.
							</p>
						{/each}
					</div>
				{:else if id === 'quick'}
					{@render head(id, 'Fill a gap')}
					<div class="flex flex-col">
						{#each quick as t (t.id)}
							<div class="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0">
								<Checkbox
									checked={false}
									size={18}
									label="Complete {t.title}"
									onchange={() => workspace.complete(t.id)}
								/>
								<button
									type="button"
									class="min-w-0 flex-1 truncate text-left text-[13.5px] hover:underline"
									onclick={() => openTask(t.id)}>{t.title}</button
								>
								<span class="font-mono text-[11px] text-muted">{t.estimateMin}m</span>
							</div>
						{:else}
							<p class="m-0 p-4 text-sm text-muted">No quick wins waiting.</p>
						{/each}
					</div>
				{:else if id === 'focus'}
					{@render head(id, `${fmtHours(focusWeek)} h this week`)}
					<div class="flex flex-col gap-3 p-4">
						<div class="flex h-20 items-end gap-1" role="img" aria-label="Focus over 14 days">
							{#each days14 as d (d.date)}
								<span
									class="flex-1 transition-[height] duration-700 {d.date === today
										? 'bg-accent'
										: d.minutes
											? 'bg-ink-3'
											: 'bg-line'}"
									style="height: {d.minutes ? Math.max(4, (d.minutes / focusMax) * 100) : 2}%"
									title="{fmtShort(d.date)}: {fmtHours(d.minutes)} h"
								></span>
							{/each}
						</div>
						<div>
							<Button size="sm" icon="focus" onclick={() => startFocus(now?.task?.id ?? null)}
								>Start a focus block</Button
							>
						</div>
					</div>
				{:else if id === 'week'}
					{@render head(id)}
					<div class="flex flex-col gap-2 p-4">
						{#each weekDays as d (d)}
							{@const cap = dayCapacity(workspace.settings, workspace.meetings, d)}
							{@const b = bookedMin(workspace.plan, d)}
							{#if cap > 0 || b > 0}
								<div class="grid grid-cols-[34px_1fr_70px] items-center gap-2 text-[12px]">
									<span class={d === today ? 'font-bold text-accent-text' : 'text-muted'}
										>{DOW_SHORT[dow(d)]}</span
									>
									<ProgressBar
										value={cap ? b / cap : 1}
										height={6}
										tone={cap && b >= cap ? 'warn' : d === today ? 'lead' : 'ink'}
										label="{DOW_SHORT[dow(d)]} planned"
									/>
									<span class="text-right font-mono text-[11px] text-muted"
										>{fmtHours(b)}/{fmtHours(cap)} h</span
									>
								</div>
							{/if}
						{/each}
						<a
							href="/week"
							class="pt-1 font-mono text-[10.5px] tracking-[0.1em] text-muted uppercase hover:text-ink"
							>Open Week →</a
						>
					</div>
				{:else if id === 'goals'}
					{@render head(id)}
					<div class="flex flex-col gap-3 p-4">
						{#each goals as { g, p } (g.id)}
							<div class="flex flex-col gap-1.5">
								<span class="flex justify-between gap-2 text-[13px]"
									><span class="truncate font-semibold">{g.title}</span><span
										class="font-mono text-[11px] text-muted">{p.pace}</span
									></span
								>
								<ProgressBar
									value={p.pct}
									height={6}
									tone={p.pace === 'Behind' ? 'warn' : 'lead'}
									label={g.title}
								/>
							</div>
						{:else}
							<p class="m-0 text-sm text-muted">
								No goals yet. <a href="/goals" class="underline">Set one</a>.
							</p>
						{/each}
					</div>
				{/if}
			</section>
		{/each}
	</div>
</div>
