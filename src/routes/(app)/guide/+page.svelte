<script lang="ts">
	import { fly } from 'svelte/transition';
	import PageHead from '#lib/ui/PageHead.svelte';
	import PlanTable from '#lib/ui/PlanTable.svelte';
	import Button from '#lib/ui/Button.svelte';
	import { auth } from '#lib/stores/auth.svelte.ts';

	/** How Paceline is used, any time after onboarding. */
	const SECTIONS = [
		{
			id: 'start',
			title: 'Getting started',
			body: [
				'**Home** is your dashboard: what’s on now, what’s next, your list for the day, inbox, calendar, focus and goals. Press *Customise* to hide or move cards.',
				'**Smart to-do** is the fastest way in. Write a to-do the way you’d say it (“Book the dentist next week”) and Paceline works out the time, category, labels, priority and due date, then plans it.',
				'The capture bar at the top of Today does the same, and understands shorthand: `!1` priority, `#admin` category, `@fri` due date, `45m` estimate, `qw` quick win, `mtg 10:00-10:30` meeting.'
			]
		},
		{
			id: 'planning',
			title: 'How planning works',
			body: [
				'Paceline fits your to-dos into your working hours in priority order, around meetings, lunch and synced calendars, and keeps some time free as a buffer (Settings ▸ Planner).',
				'Plans change as things move. **Drag** a block on Today or Week to put it somewhere else, or **Confirm** blocks (one, a day or a week) to lock them in. Double-click a solid block to hand it back.',
				'**Quick wins** (15 minutes or less) fill gaps between bigger work. **Reserved time** keeps slots for one kind of work, such as Admin for the first 20 minutes of each day, or a whole themed day.',
				'Open any task to see **Where it shows up** and why, and to set dependencies, sub-tasks and notes.'
			]
		},
		{
			id: 'methods',
			title: 'Planning methods',
			body: [
				'Choose your style in Settings ▸ Planning method: **Must-dos 1–3**, **Ivy Lee** (six in order), **1-3-5** (one big, three medium, five small) or **Eat the frog** (hardest task first thing).',
				'The **Matrix** sorts work into Do first, Schedule, Delegate and Eliminate. The **Weekly review** walks you through clearing the inbox, chasing what you’re waiting on and checking every project has a next step.',
				'The focus timer offers **Pomodoro**, **52/17**, **90/20**, **Flowtime** (counts up) and **Fit the block**.'
			]
		},
		{
			id: 'smart',
			title: 'Smart to-do and AI',
			body: [
				'The built-in engine runs in your browser on every plan. It reads verbs and deadlines (“call”, “write”, “by Friday”) and learns from your finished tasks: if similar reports took you 75 minutes, a new one gets 75.',
				'On Pro and Ultimate, **✨ Ask AI** sends the to-do with your categories, labels, projects and a few recent tasks to Claude, which suggests the details and breaks long jobs into steps. You always see the suggestion before anything is added.'
			]
		},
		{
			id: 'sync',
			title: 'Calendar sync and sharing',
			body: [
				'**Calendars in:** paste an ICS link (Google: *Secret address in iCal format*) in Settings ▸ Calendar sync. Its events become busy time, refreshed hourly.',
				'**Your plan out:** turn on the calendar feed and subscribe to it from Google, Apple or Outlook to see your planned blocks there.',
				'**Shared inbox:** make a share link and anyone can send you a to-do without an account. On Pro and Ultimate, other Paceline users can send to your @username from their Inbox page.'
			]
		}
	];

	/** Tiny formatter: **bold**, *italic*, `code`. Text is escaped first. */
	function fmt(s: string): string {
		return s
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/\*\*(.+?)\*\*/g, '<strong class="text-ink">$1</strong>')
			.replace(/\*(.+?)\*/g, '<em>$1</em>')
			.replace(/`(.+?)`/g, '<code class="font-mono text-[0.92em] text-ink-2">$1</code>');
	}
</script>

<svelte:head><title>Paceline · Guide</title></svelte:head>

<div class="mx-auto flex max-w-[860px] flex-col gap-8 px-4 pt-7 pb-16 nav:px-8">
	<PageHead
		index="16"
		eyebrow="Guide · how Paceline works"
		title="Everything in"
		accent="one place."
	/>
	<nav class="flex flex-wrap gap-2" aria-label="Guide sections">
		{#each SECTIONS as s (s.id)}<Button size="sm" variant="ghost" href="#{s.id}">{s.title}</Button
			>{/each}
		<Button size="sm" variant="ghost" href="#plans">Plans</Button>
	</nav>
	{#each SECTIONS as s, i (s.id)}
		<section id={s.id} class="flex scroll-mt-20 flex-col gap-3" in:fly={{ y: 10, delay: i * 50 }}>
			<h2 class="m-0 text-[24px] heavy">{s.title}</h2>
			{#each s.body as p, j (j)}
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- fixed text above, escaped first -->
				<p class="m-0 text-[15px] leading-relaxed text-ink-3">{@html fmt(p)}</p>
			{/each}
		</section>
	{/each}
	<section id="plans" class="flex scroll-mt-20 flex-col gap-3">
		<h2 class="m-0 text-[24px] heavy">Plans</h2>
		<PlanTable current={auth.user?.tier} />
	</section>
	<div class="flex flex-wrap gap-2 border-t border-line pt-5">
		<Button href="/onboarding?tour=1" variant="secondary">Take the tour again</Button>
		<Button href="/todo" variant="primary" icon="sparkle">Add a to-do</Button>
	</div>
</div>
