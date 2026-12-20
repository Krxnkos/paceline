<script lang="ts">
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import { page } from '$app/state';
	import Mark from '#lib/ui/Mark.svelte';
	import Button from '#lib/ui/Button.svelte';
	import { api } from '#lib/stores/auth.svelte.ts';
	import { input, inputLg, label } from '#lib/ui/styles.ts';

	/** Someone's inbox share link: send them a to-do, no account needed. */
	const token = $derived(page.params.token ?? '');
	let name = $state<string | null>(null);
	let missing = $state(false);
	let title = $state('');
	let notes = $state('');
	let from = $state('');
	let busy = $state(false);
	let sent = $state(0);
	let error = $state('');

	onMount(async () => {
		const r = await api<{ name: string }>('GET', `/api/drop?token=${encodeURIComponent(token)}`);
		if (r.ok && r.data) name = r.data.name;
		else missing = true;
		try {
			from = localStorage.getItem('pl-drop-from') ?? '';
		} catch {
			/* storage blocked */
		}
	});

	async function send(e: SubmitEvent) {
		e.preventDefault();
		if (!title.trim() || busy) return;
		busy = true;
		error = '';
		const r = await api('POST', '/api/drop', { token, title, notes, from });
		busy = false;
		if (!r.ok) return (error = r.error ?? 'That didn’t send. Try again.');
		try {
			if (from) localStorage.setItem('pl-drop-from', from);
		} catch {
			/* storage blocked */
		}
		sent++;
		title = '';
		notes = '';
	}
</script>

<svelte:head>
	<title>Paceline · Send a to-do</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div
	class="flex min-h-dvh items-start justify-center bg-canvas px-4 py-12 text-ink sm:items-center"
>
	<div class="flex w-full max-w-[480px] flex-col gap-6" in:fly={{ y: 12, duration: 300 }}>
		<Mark width={56} />
		{#if missing}
			<h1 class="m-0 text-[30px] heavy leading-tight">This link isn’t active any more.</h1>
			<p class="m-0 text-ink-3">Ask for a new share link.</p>
		{:else if name}
			<div class="flex flex-col gap-2">
				<span class="eyebrow">Paceline · shared inbox</span>
				<h1 class="m-0 text-[32px] heavy leading-tight">Send {name} a to-do.</h1>
				<p class="m-0 text-[15px] text-ink-3">
					It lands in {name}’s Paceline inbox, where they’ll plan it in. Only {name} sees it.
				</p>
			</div>
			<form class="flex flex-col gap-4" onsubmit={send}>
				<label class="flex flex-col gap-2">
					<span class={label}>What needs doing</span>
					<input
						bind:value={title}
						maxlength="200"
						required
						class={inputLg}
						placeholder="e.g. Review the draft contract by Friday"
					/>
				</label>
				<label class="flex flex-col gap-2">
					<span class={label}>Details (optional)</span>
					<textarea bind:value={notes} maxlength="1000" rows="3" class="{input} h-auto py-2"
					></textarea>
				</label>
				<label class="flex flex-col gap-2">
					<span class={label}>Your name (optional)</span>
					<input
						bind:value={from}
						maxlength="60"
						class={input}
						placeholder="So they know who it’s from"
					/>
				</label>
				{#if error}<span class="text-[13px] text-flare">{error}</span>{/if}
				<Button type="submit" variant="primary" size="lg" disabled={busy || !title.trim()}
					>{busy ? 'Sending…' : `Send to ${name}`}</Button
				>
				{#if sent}
					<p class="m-0 text-[14px] text-accent-text" in:fly={{ y: 6 }}>
						Sent ✓ {sent > 1 ? `(${sent} so far)` : ''} · add another if you like.
					</p>
				{/if}
			</form>
		{:else}
			<p class="m-0 text-ink-3">Loading…</p>
		{/if}
		<a href="/" class="font-mono text-[11px] tracking-[0.1em] text-muted uppercase hover:text-ink"
			>What’s Paceline?</a
		>
	</div>
</div>
