<script lang="ts">
	import { onMount } from 'svelte';
	import { slide } from 'svelte/transition';
	import Panel from '../ui/Panel.svelte';
	import Button from '../ui/Button.svelte';
	import Toggle from '../ui/Toggle.svelte';
	import Icon from '../ui/Icon.svelte';
	import { workspace } from '../stores/workspace.svelte.ts';
	import { api } from '../stores/auth.svelte.ts';
	import { toast } from '../stores/toast.svelte.ts';
	import { input } from '../ui/styles.ts';

	// ── Calendars in ──────────────────────────────────────────
	let calName = $state('');
	let calUrl = $state('');
	const cals = $derived(workspace.settings.calendars ?? []);
	const ago = (iso?: string | null) => {
		if (!iso) return 'not synced yet';
		const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
		return m < 1
			? 'synced just now'
			: m < 60
				? `synced ${m} min ago`
				: `synced ${Math.round(m / 60)} h ago`;
	};

	// ── Inbox sharing ─────────────────────────────────────────
	let share = $state<{ link: boolean; allowUsers: boolean; usersAllowedByPlan: boolean } | null>(
		null
	);
	let shareToken = $state<string | null>(null);
	const shareUrl = $derived(
		shareToken && typeof location !== 'undefined' ? `${location.origin}/to/${shareToken}` : null
	);
	onMount(async () => {
		const r = await api<typeof share>('GET', '/api/inbox/share');
		if (r.ok) share = r.data!;
	});

	async function makeShareLink() {
		const r = await api<{ token: string }>('POST', '/api/inbox/share', {
			allowUsers: share?.allowUsers ?? false
		});
		if (!r.ok || !r.data) return toast(r.error ?? 'Couldn’t make a link.', { tone: 'err' });
		shareToken = r.data.token;
		share = { ...(share ?? { usersAllowedByPlan: false, allowUsers: false }), link: true };
		toast('Share link ready · copy it now, it’s only shown once');
	}

	async function setAllowUsers(v: boolean) {
		const r = await api<{ allowUsers: boolean }>('PATCH', '/api/inbox/share', { allowUsers: v });
		if (r.ok && share) share = { ...share, link: true, allowUsers: r.data!.allowUsers };
	}

	async function stopSharing() {
		await api('DELETE', '/api/inbox/share', {});
		share = share && { ...share, link: false, allowUsers: false };
		shareToken = null;
		toast('Inbox sharing off · the old link no longer works');
	}

	async function copy(text: string, what: string) {
		try {
			await navigator.clipboard.writeText(text);
			toast(`${what} copied`);
		} catch {
			toast('Copy didn’t work · select the link and copy it', { tone: 'err' });
		}
	}
</script>

<Panel title="Calendar sync">
	<div class="flex flex-col gap-5 p-[18px]">
		<div class="flex flex-col gap-2.5">
			<span class="eyebrow">Your plan in your calendar app</span>
			<p class="m-0 text-[13.5px] text-ink-3">
				A private feed of your planned blocks and meetings for the next four weeks. Subscribe to it
				in Google Calendar, Apple Calendar or Outlook and your day shows up there too. It refreshes
				about hourly (Google can take longer).
			</p>
			{#if workspace.feedUrl}
				<div class="flex flex-wrap items-center gap-2" transition:slide>
					<input
						readonly
						value={workspace.feedUrl}
						class="{input} min-w-0 flex-1 font-mono text-[12px]"
						aria-label="Calendar feed link"
					/>
					<Button size="md" icon="link" onclick={() => copy(workspace.feedUrl!, 'Feed link')}
						>Copy</Button
					>
					<Button size="md" variant="ghost" href={workspace.feedUrl.replace(/^https:/, 'webcal:')}
						>Open in calendar app</Button
					>
				</div>
				<details class="text-[13px] text-ink-3">
					<summary class="cursor-pointer font-semibold text-ink-2">How to add it</summary>
					<ul class="mt-2 flex flex-col gap-1.5 pl-4">
						<li>
							<strong>Google Calendar:</strong> Other calendars ＋ ▸ From URL ▸ paste the link.
						</li>
						<li>
							<strong>Apple Calendar:</strong> File ▸ New Calendar Subscription ▸ paste the link (or use
							“Open in calendar app”).
						</li>
						<li><strong>Outlook:</strong> Add calendar ▸ Subscribe from web ▸ paste the link.</li>
					</ul>
				</details>
				<div class="flex flex-wrap gap-2">
					<Button size="sm" variant="ghost" onclick={() => workspace.enableFeed()}
						>New link (old one stops)</Button
					>
					<Button size="sm" variant="ghost" onclick={() => workspace.disableFeed()}>Turn off</Button
					>
				</div>
			{:else}
				<div>
					<Button size="md" icon="calendar" onclick={() => workspace.enableFeed()}
						>Turn on calendar feed</Button
					>
				</div>
			{/if}
		</div>

		<div class="flex flex-col gap-2.5 border-t border-line pt-5">
			<span class="flex justify-between eyebrow"
				><span>Your calendars in Paceline</span><span
					>{cals.length} of {workspace.tier.calendars}</span
				></span
			>
			<p class="m-0 text-[13.5px] text-ink-3">
				Paste a calendar’s ICS link and its events become busy time, so nothing gets planned on top
				of them. Google: calendar settings ▸ <em>Secret address in iCal format</em>. Apple: share as
				a public calendar. Outlook: <em>Publish a calendar</em> ▸ ICS.
			</p>
			{#each cals as c (c.id)}
				<div class="flex flex-wrap items-center gap-3 border-b border-line py-2" transition:slide>
					<Icon name="calendar" size={16} />
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[14px] font-semibold">{c.name}</span>
						<span class="font-mono text-[10.5px] text-muted uppercase"
							>{workspace.syncing === c.id ? 'syncing…' : ago(c.lastSync)}</span
						>
					</span>
					<Button
						size="sm"
						variant="ghost"
						disabled={workspace.syncing === c.id}
						onclick={() => workspace.syncCalendar(c.id)}>Sync now</Button
					>
					<Button size="sm" variant="ghost" onclick={() => workspace.removeCalendar(c.id)}
						>Remove</Button
					>
				</div>
			{/each}
			<form
				class="flex flex-wrap gap-2"
				onsubmit={(e) => {
					e.preventDefault();
					if (!calUrl.trim()) return;
					workspace.addCalendar(calName, calUrl);
					calName = '';
					calUrl = '';
				}}
			>
				<input
					bind:value={calName}
					maxlength="40"
					placeholder="Name, e.g. Work"
					class="{input} w-40"
					aria-label="Calendar name"
				/>
				<input
					bind:value={calUrl}
					placeholder="https://… or webcal://… .ics link"
					class="{input} min-w-0 flex-1 font-mono text-[12px]"
					aria-label="Calendar link"
				/>
				<Button
					size="md"
					icon="plus"
					type="submit"
					disabled={cals.length >= workspace.tier.calendars}>Add</Button
				>
			</form>
		</div>
	</div>
</Panel>

<Panel title="Inbox sharing">
	<div class="flex flex-col gap-4 p-[18px]">
		<p class="m-0 text-[13.5px] text-ink-3">
			Let people send you to-dos. They land in your Inbox for you to plan, never straight onto your
			calendar. A share link works for anyone, with no account.
		</p>
		{#if shareUrl}
			<div class="flex flex-wrap items-center gap-2" transition:slide>
				<input
					readonly
					value={shareUrl}
					class="{input} min-w-0 flex-1 font-mono text-[12px]"
					aria-label="Inbox share link"
				/>
				<Button size="md" icon="link" onclick={() => copy(shareUrl!, 'Share link')}>Copy</Button>
			</div>
			<span class="text-[12.5px] text-amber"
				>Copy it now: for safety it’s only shown once. You can always make a new one.</span
			>
		{/if}
		<div class="flex flex-wrap items-center gap-2">
			<Button size="md" icon="link" onclick={makeShareLink}
				>{share?.link ? 'New share link' : 'Make a share link'}</Button
			>
			{#if share?.link}<Button size="md" variant="ghost" onclick={stopSharing}>Stop sharing</Button
				>{/if}
		</div>
		<Toggle
			label="Paceline users can send to your @username"
			hint={share?.usersAllowedByPlan ? 'from their Inbox page' : 'Pro and Ultimate'}
			checked={!!share?.allowUsers}
			onchange={(v) =>
				share?.usersAllowedByPlan
					? setAllowUsers(v)
					: toast('Receiving from other users comes with Pro and Ultimate.', { tone: 'err' })}
		/>
	</div>
</Panel>
