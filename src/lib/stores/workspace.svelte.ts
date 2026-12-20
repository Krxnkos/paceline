import type {
	BlockSpan,
	Goal,
	Meeting,
	Project,
	Settings,
	Status,
	Task,
	Workspace
} from '../types.ts';
import { addDays, addMonths, fmtDur, fmtShort, hmToMin, minToHM, nowMin } from '../domain/dates.ts';
import { parseCapture, type Parsed } from '../domain/parse.ts';
import { suggest, type SmartContext, type Suggestion } from '../domain/smart.ts';
import { parseIcs } from '../domain/ics.ts';
import { buildPlan, quickMin, remainingMin, reservedSlots } from '../domain/plan.ts';
import { alerts, blockers, code } from '../domain/forecast.ts';
import { blankWorkspace, exampleWorkspace, newTask, uid } from '../domain/seed.ts';
import { clock } from './clock.svelte.ts';
import { toast } from './toast.svelte.ts';
import { api, auth } from './auth.svelte.ts';
import { connection } from './connection.svelte.ts';
import { tierInfo } from '../tiers.ts';
import type { Column, Label, Placement } from '../types.ts';
import { DEFAULT_CATEGORIES, STATUSES } from '../types.ts';
import type { CategoryDef } from '../types.ts';

/** Offline cache only; MongoDB is the source of truth. */
const CACHE = (userId: string) => `pl-ws-cache:${userId}`;
const SAVE_DELAY = 600;
const UNDO_LIMIT = 30;

function nextDue(due: string, repeat: Task['repeat']): string {
	switch (repeat) {
		case 'daily':
			return addDays(due, 1);
		case 'weekly':
			return addDays(due, 7);
		case 'fortnightly':
			return addDays(due, 14);
		case 'monthly':
			return addMonths(due, 1);
		default:
			return due;
	}
}

class WorkspaceStore {
	userId = $state<string | null>(null);
	data = $state<Workspace | null>(null);
	saving = $state<'synced' | 'saving' | 'offline'>('synced');
	#undo: string[] = [];
	canUndo = $state(false);

	tasks = $derived(this.data?.tasks ?? []);
	projects = $derived(this.data?.projects ?? []);
	meetings = $derived(this.data?.meetings ?? []);
	goals = $derived(this.data?.goals ?? []);
	settings = $derived(this.data?.settings as Settings);
	// A task waiting on "Did you complete this?" is paused until it's answered.
	/** Tasks the planning method puts first today (Eat the Frog, Ivy Lee). */
	first = $derived.by((): string[] => {
		const m = this.data?.settings.dailyMethod;
		if (m === 'frog')
			return this.tasks.filter((t) => t.frog && t.status !== 'done').map((t) => t.id);
		const daily = this.data?.daily;
		if (m === 'ivy' && daily?.date === clock.today) return daily.ids;
		return [];
	});
	plan = $derived(
		buildPlan(
			this.tasks.filter((t) => t.id !== this.data?.awaiting?.taskId),
			this.meetings,
			this.data?.settings ?? blankWorkspace().settings,
			clock.now,
			this.data?.active ?? null,
			this.first
		)
	);
	alerts = $derived(
		this.data ? alerts(this.tasks, this.projects, this.plan, this.data.settings, clock.today) : []
	);
	tier = $derived(tierInfo(auth.user?.tier));
	columns = $derived(this.data?.columns?.length ? this.data.columns : STATUSES);
	labels = $derived(this.data?.labels ?? []);
	categories = $derived<CategoryDef[]>(
		this.data?.settings.categories?.length ? this.data.settings.categories : DEFAULT_CATEGORIES
	);
	catNames = $derived(this.categories.map((c) => c.name));
	active = $derived(this.data?.active ?? null);
	awaiting = $derived(this.data?.awaiting ?? null);
	inboxCount = $derived(this.tasks.filter((t) => t.inbox && t.status !== 'done').length);

	status = $state<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle');
	#version = 0;
	#timer: ReturnType<typeof setTimeout> | null = null;
	#inflight = false;
	#dirty = false;
	/** Identifies one save attempt, so a retry after a lost reply isn't mistaken for a clash. */
	#saveId = uid();
	#retries = 0;
	#lastSync = 0;

	/** Load this person's plan from the server, showing the cached copy meanwhile. */
	async load(userId: string) {
		if (this.userId === userId && this.status !== 'idle' && this.status !== 'error') return;
		this.userId = userId;
		this.status = 'loading';
		this.#undo = [];
		this.canUndo = false;
		const cached = this.#readCache(userId);
		if (cached) {
			this.data = cached.data;
			this.#version = cached.version;
			this.#dirty = cached.dirty;
			this.#saveId = cached.saveId ?? uid();
		}
		const r = await api<{ data: Workspace | null; version: number; saveId?: string }>(
			'GET',
			'/api/workspace'
		);
		if (this.userId !== userId) return;
		if (r.status === 401) {
			connection.report('signedOut');
			this.status = this.data ? 'ready' : 'error';
			return;
		}
		if (!r.ok) {
			// Offline: carry on from the cache and sync when the connection returns.
			this.saving = 'offline';
			this.status = this.data ? 'ready' : 'error';
			if (this.#dirty) this.#queue(10_000);
			return;
		}
		this.#lastSync = Date.now();
		// Unsent local edits on top of the latest server copy, or on top of a save of
		// ours that landed although its reply never arrived: send them.
		const ours =
			r.data!.version === (cached?.version ?? -1) ||
			(r.data!.version === (cached?.version ?? -2) + 1 && r.data!.saveId === cached?.saveId);
		if (cached?.dirty && ours) {
			this.status = 'ready';
			this.#queue(0);
			return;
		}
		this.data = r.data!.data;
		this.#version = r.data!.version;
		this.#dirty = false;
		this.#writeCache();
		this.saving = 'synced';
		this.status = this.data ? 'ready' : 'empty';
	}

	unload() {
		if (this.#timer) clearTimeout(this.#timer);
		this.userId = null;
		this.data = null;
		this.status = 'idle';
		this.#version = 0;
		this.#dirty = false;
	}

	start(kind: 'example' | 'blank') {
		this.data = kind === 'example' ? exampleWorkspace(clock.today) : blankWorkspace();
		this.status = 'ready';
		this.#persist();
	}

	#readCache(
		userId: string
	): { data: Workspace; version: number; dirty: boolean; saveId?: string } | null {
		try {
			const raw = localStorage.getItem(CACHE(userId));
			return raw ? JSON.parse(raw) : null;
		} catch {
			return null;
		}
	}

	#writeCache() {
		if (!this.userId || !this.data) return;
		try {
			localStorage.setItem(
				CACHE(this.userId),
				JSON.stringify({
					data: $state.snapshot(this.data),
					version: this.#version,
					dirty: this.#dirty,
					saveId: this.#saveId
				})
			);
		} catch {
			/* storage full or blocked: the server copy still saves */
		}
	}

	#persist() {
		if (!this.userId || !this.data) return;
		this.#dirty = true;
		this.saving = 'saving';
		this.#writeCache();
		this.#queue(SAVE_DELAY);
	}

	#queue(delay: number) {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = setTimeout(() => this.#flush(), delay);
	}

	/** Send the latest copy. Edits made while a save is in flight go out right after it. */
	async #flush() {
		if (this.#inflight || !this.#dirty || !this.data || !this.userId) return;
		this.#inflight = true;
		this.#dirty = false;
		const userId = this.userId;
		const r = await api<{
			version?: number;
			conflict?: boolean;
			code?: string;
			data?: Workspace | null;
		}>('PUT', '/api/workspace', {
			data: $state.snapshot(this.data),
			version: this.#version,
			saveId: this.#saveId
		});
		this.#inflight = false;
		if (this.userId !== userId) return;
		if (r.ok && r.data?.version) {
			this.#version = r.data.version;
			this.#saveId = uid();
			this.#retries = 0;
			this.#lastSync = Date.now();
			this.saving = this.#dirty ? 'saving' : 'synced';
			this.#writeCache();
			if (this.#dirty) this.#queue(0);
			return;
		}
		if (r.status === 409 && r.data?.conflict) {
			this.#saveId = uid();
			this.#retries = 0;
			// Another device saved first. Take its copy rather than overwrite it.
			this.data = r.data.data ?? this.data;
			this.#version = r.data.version ?? this.#version;
			this.#dirty = false;
			this.#undo = [];
			this.canUndo = false;
			this.saving = 'synced';
			this.#writeCache();
			toast('Updated from another device · your last change there won', { tone: 'err' });
			return;
		}
		if (r.status === 403 && r.data?.code === 'limit') {
			// Over the plan's limit: put back the last saved copy.
			const fresh = await api<{ data: Workspace | null; version: number }>('GET', '/api/workspace');
			if (fresh.ok && fresh.data?.data) {
				this.data = fresh.data.data;
				this.#version = fresh.data.version;
				this.#writeCache();
			}
			this.saving = 'synced';
			toast(r.error ?? 'That is over your plan’s limit.', { tone: 'err' });
			return;
		}
		// Anything else: keep the edit on this device and try again.
		this.#dirty = true;
		this.saving = 'offline';
		this.#writeCache();
		if (r.status === 401) {
			// Kept until they sign in again; it syncs straight after.
			connection.report('signedOut');
			return;
		}
		if (r.challenge) {
			this.#queue(30_000);
			return;
		}
		// Back off: 5s, 10s, 20s… up to a minute.
		this.#retries++;
		this.#queue(Math.min(60_000, 5_000 * 2 ** Math.min(this.#retries - 1, 4)));
	}

	/**
	 * Coming back to the tab after a while: push anything unsent, or pick up
	 * changes made on another device so the next edit doesn't clash.
	 */
	async refresh() {
		if (!this.userId || this.status !== 'ready' || this.#inflight) return;
		if (this.#dirty) return this.#queue(0);
		if (Date.now() - this.#lastSync < 60_000) return;
		const userId = this.userId;
		const r = await api<{ data: Workspace | null; version: number }>('GET', '/api/workspace');
		if (this.userId !== userId || !r.ok || !r.data) {
			if (r.status === 401) connection.report('signedOut');
			return;
		}
		this.#lastSync = Date.now();
		this.saving = 'synced';
		// Only take the server copy if nothing changed here in the meantime.
		if (r.data.version > this.#version && r.data.data && !this.#dirty && !this.#inflight) {
			this.data = r.data.data;
			this.#version = r.data.version;
			this.#undo = [];
			this.canUndo = false;
			this.#writeCache();
			toast('Updated with changes from another device');
		}
	}

	/** Push unsent changes now (e.g. when the connection comes back). */
	retry() {
		if (this.#dirty) this.#queue(0);
	}

	#checkpoint() {
		if (!this.data) return;
		this.#undo.push(JSON.stringify($state.snapshot(this.data)));
		if (this.#undo.length > UNDO_LIMIT) this.#undo.shift();
		this.canUndo = true;
	}

	/** Run a change with an undo checkpoint and save. */
	#change<T>(fn: (ws: Workspace) => T): T {
		this.#checkpoint();
		const out = fn(this.data!);
		this.#persist();
		return out;
	}

	undo() {
		const last = this.#undo.pop();
		this.canUndo = this.#undo.length > 0;
		if (!last) {
			toast('Nothing to undo');
			return;
		}
		this.data = JSON.parse(last) as Workspace;
		this.#persist();
		toast('Undone');
	}

	task(id: string | null | undefined) {
		return id ? this.tasks.find((t) => t.id === id) : undefined;
	}

	taskByCode(n: number) {
		return this.tasks.find((t) => t.code === n);
	}

	project(id: string | null | undefined) {
		return id ? this.projects.find((p) => p.id === id) : undefined;
	}

	// ── Capture ───────────────────────────────────────────────

	parse(text: string): Parsed {
		return parseCapture(text, {
			today: clock.today,
			projects: this.projects,
			categories: this.catNames
		});
	}

	/** Smart capture: creates a task or meeting from one line. */
	capture(
		text: string,
		opts: { inbox?: boolean; defaults?: Partial<Task> } = {}
	): Task | Meeting | null {
		const p = this.parse(text);
		if (!p.title) return null;
		if (p.kind === 'meeting') {
			const m = this.addMeeting({
				title: p.title,
				date: p.due ?? clock.today,
				start: p.mStart ?? '10:00',
				end: p.mEnd ?? '10:30'
			});
			toast(`Meeting added · ${fmtShort(m.date)} ${m.start}`);
			return m;
		}
		// Smart capture: work out whatever the words didn't say outright.
		const sg = this.settings?.smartCapture !== false ? suggest(text, this.smartContext()) : null;
		return this.#change((ws) => {
			let projectId = p.projectId ?? opts.defaults?.projectId ?? sg?.projectId ?? null;
			if (p.newProject && this.canAdd('projects')) {
				const proj: Project = {
					id: uid(),
					code: ws.nextProjectCode++,
					name: p.newProject,
					description: '',
					due: null
				};
				ws.projects.push(proj);
				projectId = proj.id;
			}
			const hasShape = !!(projectId || p.due || p.est || sg);
			const t = newTask(ws.nextCode++, clock.today, {
				...opts.defaults,
				title: p.title,
				projectId,
				priority: p.imp ?? opts.defaults?.priority ?? sg?.priority ?? 3,
				scope: p.personal && this.tier.personal ? 'personal' : opts.defaults?.scope,
				category: p.cat ?? opts.defaults?.category ?? sg?.category ?? this.defaultCategory(p.quick),
				due: p.due ?? opts.defaults?.due ?? sg?.due ?? null,
				estimateMin: p.est ?? sg?.estimateMin ?? (p.quick ? 10 : 30),
				labels: sg?.labels.length ? sg.labels : opts.defaults?.labels,
				start: p.start ?? 'auto',
				startDate: p.startDate ?? null,
				repeat: p.repeat ?? '',
				quick: !!(p.quick ?? sg?.quick),
				inbox: opts.inbox ?? (!p.quick && !hasShape && !opts.defaults),
				status: 'next'
			});
			ws.tasks.push(t);
			const where = t.inbox ? 'Captured to Inbox' : t.quick ? 'Quick win added' : 'Added to plan';
			const bits = sg
				? ` · ${fmtDur(t.estimateMin)} · ${t.category}${t.due ? ` · due ${fmtShort(t.due)}` : ''}`
				: '';
			toast(`${where} · ${code(t.code)}${bits}`, {
				action: 'Open',
				onAction: () => openTask(t.id)
			});
			return t;
		});
	}

	// ── Calendar sync ─────────────────────────────────────────

	/** The private feed link, for Google, Apple or Outlook to subscribe to. */
	feedUrl = $derived(
		this.data?.settings.calendarFeed && typeof location !== 'undefined'
			? `${location.origin}/cal/${this.data.settings.calendarFeed}.ics`
			: null
	);

	async enableFeed() {
		const r = await api<{ token: string }>('POST', '/api/calendar/feed', {});
		if (!r.ok || !r.data) return toast(r.error ?? 'Couldn’t make the feed.', { tone: 'err' });
		this.updateSettings({ calendarFeed: r.data.token });
		this.#feedSig = '';
		await this.pushFeed();
		toast('Calendar feed ready · add the link to your calendar app');
	}

	async disableFeed() {
		await api('DELETE', '/api/calendar/feed', {});
		this.updateSettings({ calendarFeed: null });
		toast('Calendar feed off · the old link no longer works');
	}

	#feedSig = '';
	/** Send the next four weeks of blocks and meetings to the feed, when they changed. */
	async pushFeed() {
		if (!this.data?.settings.calendarFeed) return;
		const to = addDays(clock.today, 28);
		const events = [
			...this.plan.blocks
				.filter((b) => b.date >= clock.today && b.date <= to)
				.map((b) => {
					const t = this.task(b.taskId);
					return {
						uid: `b-${b.taskId}-${b.date}-${b.start}`,
						title: t ? `${t.quick ? '⚡ ' : ''}${t.title}` : 'Focus',
						date: b.date,
						start: b.start,
						end: b.end,
						note: t ? `${code(t.code)} · ${t.category} · planned by Paceline` : ''
					};
				}),
			...this.meetings
				.filter((m) => !m.source && m.date >= clock.today && m.date <= to)
				.map((m) => ({
					uid: `m-${m.id}`,
					title: m.title,
					date: m.date,
					start: hmToMin(m.start),
					end: hmToMin(m.end),
					note: 'Meeting'
				}))
		].slice(0, 600);
		const sig = JSON.stringify(events);
		if (sig === this.#feedSig) return;
		const r = await api('PUT', '/api/calendar/feed', { events });
		if (r.ok) this.#feedSig = sig;
	}

	addCalendar(name: string, url: string) {
		const list = this.settings.calendars ?? [];
		if (list.length >= this.tier.calendars) {
			toast(
				`${this.tier.label} includes ${this.tier.calendars} synced calendar${this.tier.calendars === 1 ? '' : 's'}. Upgrade for more.`,
				{ tone: 'err' }
			);
			return;
		}
		const cal = {
			id: uid(),
			name: name.trim().slice(0, 40) || 'Calendar',
			url: url.trim(),
			color: 'ice',
			lastSync: null
		};
		this.updateSettings({ calendars: [...list, cal] });
		void this.syncCalendar(cal.id);
	}

	removeCalendar(id: string) {
		this.#change((ws) => {
			ws.settings.calendars = (ws.settings.calendars ?? []).filter((c) => c.id !== id);
			ws.meetings = ws.meetings.filter((m) => m.source !== id);
		});
		toast('Calendar removed · its events are gone from your plan');
	}

	syncing = $state<string | null>(null);
	/** Pull one calendar in as busy time for the next two months. */
	async syncCalendar(id: string): Promise<boolean> {
		const cal = this.settings.calendars?.find((c) => c.id === id);
		if (!cal) return false;
		this.syncing = id;
		const r = await api<{ text: string }>('POST', '/api/calendar/fetch', { url: cal.url });
		this.syncing = null;
		if (!r.ok || !r.data) {
			toast(`${cal.name}: ${r.error ?? 'couldn’t sync'}`, { tone: 'err' });
			return false;
		}
		const events = parseIcs(r.data.text, addDays(clock.today, -7), addDays(clock.today, 60), 1500);
		const ws = this.data!;
		ws.meetings = [
			...ws.meetings.filter((m) => m.source !== id),
			...events.map((e) => ({
				id: `${id}:${e.uid}`.slice(0, 120),
				title: e.title,
				date: e.date,
				start: e.start,
				end: e.end,
				source: id
			}))
		];
		ws.settings.calendars = (ws.settings.calendars ?? []).map((c) =>
			c.id === id ? { ...c, lastSync: new Date().toISOString() } : c
		);
		this.#persist();
		return true;
	}

	/** Re-sync calendars older than an hour (on load and when coming back to the tab). */
	async syncStale() {
		for (const c of this.settings?.calendars ?? []) {
			const age = c.lastSync ? Date.now() - new Date(c.lastSync).getTime() : Infinity;
			if (age > 3_600_000) await this.syncCalendar(c.id);
		}
	}

	// ── Shared inbox ──────────────────────────────────────────

	/** Bring in to-dos other people sent: they land in the Inbox to triage. */
	async pullDrops() {
		if (!this.data) return;
		const r = await api<{
			drops: { id: string; title: string; notes: string; from: string; via: string }[];
		}>('GET', '/api/drops');
		const drops = r.data?.drops ?? [];
		if (!r.ok || !drops.length) return;
		this.#change((ws) => {
			for (const d of drops)
				ws.tasks.push(
					newTask(ws.nextCode++, clock.today, {
						title: d.title,
						notes: `From ${d.from}${d.notes ? `\n\n${d.notes}` : ''}`,
						inbox: true,
						category: this.defaultCategory(),
						status: 'next'
					})
				);
		});
		await api('DELETE', '/api/drops', { ids: drops.map((d) => d.id) });
		const who = [...new Set(drops.map((d) => d.from))];
		toast(
			`${drops.length} to-do${drops.length === 1 ? '' : 's'} arrived in your Inbox from ${who.slice(0, 2).join(' and ')}${who.length > 2 ? ' and others' : ''}`,
			{ action: 'Open', onAction: () => openTask(this.tasks.at(-1)!.id) }
		);
	}

	// ── Smart to-do ───────────────────────────────────────────

	/** What the smart engine learns from: this person's lists and their own past tasks. */
	smartContext(): SmartContext {
		return {
			today: clock.today,
			categories: this.catNames,
			labels: this.labels.map((l) => ({ id: l.id, name: l.name })),
			projects: this.projects,
			history: this.tasks
		};
	}

	/** Instant, free suggestion from the built-in engine. */
	suggest(text: string): Suggestion {
		return suggest(text, this.smartContext());
	}

	/** AI suggestion (Pro and Ultimate). Returns null with a message when it can't be used. */
	async suggestAI(
		text: string
	): Promise<{ suggestion: Suggestion | null; error?: string; left?: number }> {
		const r = await api<{
			suggestion?: Omit<Suggestion, 'source'>;
			left?: number;
			message?: string;
		}>('POST', '/api/smart', { text, today: clock.today });
		if (!r.ok || !r.data?.suggestion) return { suggestion: null, error: r.error };
		return { suggestion: { ...r.data.suggestion, source: 'ai' }, left: r.data.left };
	}

	/** Add a to-do with its worked-out details. */
	addSmart(s: Suggestion): Task {
		const t = this.addTask({
			title: s.title,
			estimateMin: s.estimateMin,
			category: s.category,
			labels: s.labels,
			priority: s.priority,
			due: s.due,
			quick: s.quick,
			projectId: s.projectId,
			subtasks: s.subtasks.map((title) => ({ id: uid(), title, done: false })),
			inbox: false,
			status: 'next'
		});
		return t;
	}

	// ── Tasks ─────────────────────────────────────────────────

	addTask(patch: Partial<Task>): Task {
		return this.#change((ws) => {
			const t = newTask(ws.nextCode++, clock.today, patch);
			ws.tasks.push(t);
			return t;
		});
	}

	updateTask(id: string, patch: Partial<Task>) {
		this.#change((ws) => {
			const t = ws.tasks.find((x) => x.id === id);
			if (t) Object.assign(t, patch);
		});
	}

	setStatus(id: string, status: Status) {
		if (status === 'done') return this.complete(id);
		this.#change((ws) => {
			const t = ws.tasks.find((x) => x.id === id);
			if (!t) return;
			t.status = status;
			t.doneAt = null;
			t.inbox = false;
		});
	}

	complete(id: string) {
		const t0 = this.task(id);
		if (!t0) return;
		if (t0.status === 'done') {
			this.#change((ws) => {
				const t = ws.tasks.find((x) => x.id === id)!;
				t.status = 'next';
				t.doneAt = null;
				t.history = (t.history ?? []).filter((h) => h.date < clock.today || h.end <= clock.minute);
			});
			toast(`Reopened ${code(t0.code)}`, { action: 'Undo', onAction: () => this.undo() });
			return;
		}
		const planned = (this.plan.placed[id]?.blocks ?? []).map((b) => ({ ...b }));
		let msg = `Completed ${code(t0.code)}`;
		this.#change((ws) => {
			const t = ws.tasks.find((x) => x.id === id)!;
			this.#stamp(ws, t, planned);
			t.status = 'done';
			t.doneAt = clock.today;
			t.inbox = false;
			if (t.repeat) {
				const due = nextDue(t.due ?? clock.today, t.repeat);
				const next = newTask(ws.nextCode++, clock.today, {
					...structuredClone($state.snapshot(t)),
					id: uid(),
					code: ws.nextCode - 1,
					status: 'next',
					doneAt: null,
					loggedMin: 0,
					creditMin: 0,
					history: [],
					log: [],
					due,
					subtasks: t.subtasks.map((s) => ({ ...s, id: uid(), done: false }))
				});
				ws.tasks.push(next);
				msg += ` · next due ${fmtShort(due).slice(4)}`;
			}
		});
		toast(msg, { action: 'Undo', onAction: () => this.undo() });
	}

	/** Keep a finished task's blocks on the calendar. */
	#stamp(ws: Workspace, t: Task, planned: BlockSpan[]) {
		const today = clock.today;
		const history = t.history ?? [];
		if (ws.active?.taskId === t.id) {
			const a = ws.active;
			const end = Math.min(a.end, Math.max(clock.minute, a.start + 5));
			t.history = [...history, { date: a.date, start: a.start, end }];
			ws.active = null;
		} else if (!history.some((h) => h.date === today)) {
			const blocks = planned.filter((b) => b.date === today);
			t.history = [
				...history,
				...blocks.map((b) => ({ date: b.date, start: b.start, end: b.end }))
			];
		}
		if (ws.awaiting?.taskId === t.id) ws.awaiting = null;
	}

	/**
	 * Runs each minute. Fixes the block in progress so its end can't drift; when it
	 * ends unfinished, queues "Did you complete this?" (or, if the task continues in
	 * a later block, counts the time and moves on).
	 */
	tick() {
		const ws = this.data;
		if (!ws || this.status !== 'ready') return;
		const { today, minute } = clock;
		let changed = false;
		const a = ws.active;
		if (a) {
			const t = ws.tasks.find((x) => x.id === a.taskId);
			if (!t || t.status === 'done') {
				ws.active = null;
				changed = true;
			} else if (a.date < today || a.end <= minute) {
				const len = a.end - a.start;
				t.history = [...(t.history ?? []), { date: a.date, start: a.start, end: a.end }];
				ws.active = null;
				if ((t.quick ? quickMin(t) : remainingMin(t)) > len)
					t.creditMin = Math.max(t.loggedMin, t.creditMin ?? 0) + len;
				else ws.awaiting = a;
				changed = true;
			}
		}
		if (!ws.active) {
			const b = (this.plan.byDate[today] ?? []).find((x) => x.start <= minute && x.end > minute);
			if (b) {
				ws.active = { taskId: b.taskId, date: b.date, start: b.start, end: b.end };
				changed = true;
			}
		}
		if (changed) this.#persist();
	}

	/** "Did you complete this?" → Yes. */
	confirmDone() {
		const a = this.data?.awaiting;
		if (a) this.complete(a.taskId);
	}

	/** "Did you complete this?" → Need more time: relight it from now. */
	moreTime(minutes: number) {
		const a = this.data?.awaiting;
		if (!a) return;
		this.#change((ws) => {
			ws.awaiting = null;
			ws.active = {
				taskId: a.taskId,
				date: clock.today,
				start: clock.minute,
				end: Math.min(1439, clock.minute + minutes)
			};
		});
		toast(`Block extended by ${minutes} min`);
	}

	/** "Did you complete this?" → Not yet: hand it back to the planner. */
	replanAwaiting() {
		const a = this.data?.awaiting;
		if (!a) return;
		this.#change((ws) => {
			ws.awaiting = null;
			const t = ws.tasks.find((x) => x.id === a.taskId);
			if (t) t.creditMin = 0;
		});
		toast('Back in the plan · schedule updated');
	}

	get version() {
		return this.#version;
	}

	/** Developer tools: end the lit block now and raise its completion prompt. */
	endActiveNow() {
		const ws = this.data;
		const a = ws?.active;
		const t = ws?.tasks.find((x) => x.id === a?.taskId);
		if (!ws || !a || !t) return;
		const ended = { ...$state.snapshot(a), end: Math.max(a.start + 1, clock.minute) };
		t.history = [...(t.history ?? []), { date: ended.date, start: ended.start, end: ended.end }];
		ws.active = null;
		ws.awaiting = ended;
		this.#persist();
	}

	// ── Board columns and labels (Pro and Ultimate) ───────────

	#columns(ws: Workspace): Column[] {
		ws.columns ??= STATUSES.map((c) => ({ ...c }));
		return ws.columns!;
	}

	addColumn(label: string) {
		this.#change((ws) => {
			const cols = this.#columns(ws);
			cols.splice(Math.max(0, cols.length - 1), 0, { id: `c-${uid()}`, label });
		});
	}

	renameColumn(id: Status, label: string) {
		this.#change((ws) => {
			const c = this.#columns(ws).find((x) => x.id === id);
			if (c) c.label = label;
		});
	}

	moveColumn(id: Status, dir: -1 | 1) {
		this.#change((ws) => {
			const cols = this.#columns(ws);
			const i = cols.findIndex((c) => c.id === id);
			const j = i + dir;
			if (i < 0 || j < 0 || j >= cols.length) return;
			const moved = cols.splice(i, 1);
			cols.splice(j, 0, ...moved.map((c) => $state.snapshot(c)));
		});
	}

	/** Backlog, In progress and Done carry meaning, so only the others can go. */
	deleteColumn(id: Status) {
		if (id === 'backlog' || id === 'doing' || id === 'done') return;
		this.#change((ws) => {
			ws.columns = this.#columns(ws).filter((c) => c.id !== id);
			for (const t of ws.tasks) if (t.status === id) t.status = 'backlog';
		});
		toast('Column deleted · its tasks moved to Backlog', {
			action: 'Undo',
			onAction: () => this.undo()
		});
	}

	addLabel(name: string, color: Label['color']): Label {
		return this.#change((ws) => {
			const label = { id: `l-${uid()}`, name, color };
			ws.labels = [...(ws.labels ?? []), label];
			return label;
		});
	}

	deleteLabel(id: string) {
		this.#change((ws) => {
			ws.labels = (ws.labels ?? []).filter((l) => l.id !== id);
			for (const t of ws.tasks) if (t.labels) t.labels = t.labels.filter((x) => x !== id);
		});
		toast('Label deleted', { action: 'Undo', onAction: () => this.undo() });
	}

	// ── Planning methods ──────────────────────────────────────

	/** Eat the Frog: mark one task as today's frog (or clear it). */
	setFrog(id: string | null) {
		this.#change((ws) => {
			for (const t of ws.tasks) t.frog = t.id === id ? true : undefined;
		});
		const t = id ? this.task(id) : null;
		toast(t ? `${code(t.code)} is today’s frog · planned first thing` : 'Frog cleared');
	}

	/** Ivy Lee: save today's six in this order. */
	setDaily(ids: string[]) {
		this.#change((ws) => {
			ws.daily = { date: clock.today, ids: ids.slice(0, 6) };
		});
	}

	/** Eisenhower Matrix: put a task in a quadrant. Delegate parks it as waiting; drop parks it as someday. */
	setQuadrant(id: string, q: import('../types.ts').Quadrant | null) {
		const t = this.task(id);
		if (!t) return;
		this.#change((ws) => {
			const x = ws.tasks.find((y) => y.id === id)!;
			x.quadrant = q;
			if (q === 'do' && x.priority > 2) x.priority = 2;
			if (q === 'schedule' && x.priority > 2) x.priority = 2;
		});
		const words = {
			do: 'Do first · planned ahead of everything else',
			schedule: 'Schedule · planned as normal',
			delegate: 'Delegate · parked until it comes back to you',
			drop: 'Eliminate · parked, not planned'
		} as const;
		toast(q ? words[q] : 'Back to automatic sorting', {
			action: 'Undo',
			onAction: () => this.undo()
		});
	}

	/** GTD: park a task for later, or bring it back. */
	setSomeday(id: string, on: boolean) {
		this.updateTask(id, { someday: on, ...(on ? {} : { quadrant: null }) });
		toast(on ? 'Moved to Someday/Maybe · not planned' : 'Back in the plan');
	}

	/** GTD: waiting on someone else (who or what), or clear it. */
	setWaiting(id: string, who: string | null) {
		const w = who?.trim() || null;
		this.updateTask(id, { waiting: w, ...(w ? {} : { quadrant: null }) });
		toast(w ? `Waiting for ${w} · not planned` : 'No longer waiting · back in the plan');
	}

	/** GTD weekly review finished. */
	finishReview() {
		this.updateSettings({ lastReview: clock.today });
		toast('Weekly review done · see you next week');
	}

	// ── Categories (everyone) ─────────────────────────────────

	/** The category new tasks get: the first in the list (or one named like Admin for quick wins). */
	defaultCategory(quick = false): string {
		const names = this.catNames;
		if (quick) return names.find((n) => /admin|errand|chore|misc/i.test(n)) ?? names[0];
		return names[0] ?? 'General';
	}

	#categories(ws: Workspace): CategoryDef[] {
		if (!ws.settings.categories?.length)
			ws.settings.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
		return ws.settings.categories;
	}

	addCategory(name: string, color: CategoryDef['color'] = 'ice') {
		const n = name.trim().slice(0, 32);
		if (!n || this.catNames.some((c) => c.toLowerCase() === n.toLowerCase())) {
			toast(n ? 'That category already exists.' : 'Give the category a name.', { tone: 'err' });
			return;
		}
		this.#change((ws) => {
			ws.settings.categories = [...this.#categories(ws), { name: n, color, when: 'any' }];
		});
	}

	/** Change a category. Renaming carries every task, goal and reserved slot with it. */
	updateCategory(name: string, patch: Partial<CategoryDef>) {
		const to = patch.name?.trim().slice(0, 32);
		if (to !== undefined) {
			if (!to) return;
			if (to !== name && this.catNames.some((c) => c.toLowerCase() === to.toLowerCase())) {
				toast('That category already exists.', { tone: 'err' });
				return;
			}
		}
		this.#change((ws) => {
			ws.settings.categories = this.#categories(ws).map((c) =>
				c.name === name ? { ...c, ...patch, ...(to ? { name: to } : {}) } : c
			);
			if (to && to !== name) {
				for (const t of ws.tasks) if (t.category === name) t.category = to;
				for (const g of ws.goals) if (g.category === name) g.category = to;
				for (const r of ws.settings.reserved ?? []) if (r.category === name) r.category = to;
			}
		});
	}

	/** Remove a category; its tasks move to another one. */
	deleteCategory(name: string, moveTo: string) {
		if (this.catNames.length <= 1 || name === moveTo) return;
		this.#change((ws) => {
			ws.settings.categories = this.#categories(ws).filter((c) => c.name !== name);
			for (const t of ws.tasks) if (t.category === name) t.category = moveTo;
			for (const g of ws.goals) if (g.category === name) g.category = moveTo;
			ws.settings.reserved = (ws.settings.reserved ?? []).filter((r) => r.category !== name);
		});
		toast(`Category removed · its tasks moved to ${moveTo}`, {
			action: 'Undo',
			onAction: () => this.undo()
		});
	}

	/** Whether this account may use a theme. */
	themeAllowed(t: { access: string }) {
		if (t.access === 'developer') return !!auth.user?.developer;
		return ['free', 'pro', 'ultimate'].indexOf(t.access) <= this.tier.themeLevel;
	}

	/** The labels on a task, in the board's label order. */
	labelsOf(t: Task | undefined): Label[] {
		if (!t?.labels?.length) return [];
		return this.labels.filter((l) => t.labels!.includes(l.id));
	}

	/** What a task still waits on (empty when it can run). */
	waitsOn(t: Task | undefined) {
		return t && t.status !== 'done' && t.deps.length ? blockers(t, this.tasks) : [];
	}

	/** Plain-English answer to "where will this show up?" for a task. */
	explain(
		t: Task,
		placement: Placement | null | undefined = this.plan.placed[t.id]
	): { tone: 'plain' | 'warn' | 'late'; text: string } {
		const at = (d: string, m: number) => `${fmtShort(d)} ${minToHM(m)}`;
		if (t.status === 'done')
			return { tone: 'plain', text: 'Done. Its blocks stay on the calendar, marked as done.' };
		if (t.someday)
			return {
				tone: 'plain',
				text: 'Parked as Someday/Maybe, so not planned. Bring it back from Park it.'
			};
		if (t.waiting)
			return {
				tone: 'plain',
				text: `Waiting for ${t.waiting}, so not planned until you clear it.`
			};
		if (t.quadrant === 'delegate' || t.quadrant === 'drop')
			return {
				tone: 'plain',
				text: `Put in ${t.quadrant === 'delegate' ? 'Delegate' : 'Eliminate'} on the Matrix, so not planned.`
			};
		if (t.inbox)
			return {
				tone: 'warn',
				text: 'In the Inbox, so not planned yet. Press Plan it, or give it a project or date.'
			};
		if (t.quick && this.settings.fillQuickWins === false)
			return {
				tone: 'plain',
				text: 'Quick win: kept off the calendar (Settings ▸ Planner). It sits in Today’s Quick wins list.'
			};
		if (t.start === 'manual')
			return { tone: 'plain', text: 'Manual start: the planner leaves this one to you.' };
		const waits = blockers(t, this.tasks);
		if (!placement && waits.length)
			return {
				tone: 'late',
				text: `Blocked by ${waits.map((w) => w.ref).join(', ')}. It’s planned once that’s done.`
			};
		if (!placement && t.quick)
			return {
				tone: 'plain',
				text: 'Quick win: waiting for a gap it fits in the next two weeks. It’s also in Today’s Quick wins list.'
			};
		if (!placement)
			return {
				tone: 'late',
				text:
					t.scope === 'personal'
						? 'No room on a Personal or non-working day in the next 120 days.'
						: 'No free working time in the next 120 days.'
			};
		const b = placement.blocks;
		const first = b[0];
		const last = b[b.length - 1];
		const parts = [
			b.length === 1
				? `${at(first.date, first.start)}–${minToHM(last.end)}`
				: `${b.length} blocks, ${at(first.date, first.start)} to ${at(last.date, last.end)}`
		];
		if (t.quick) parts.push('quick win fitted into spare time');
		if (t.fixed) parts.push('kept where you dragged it');
		else if (t.confirmed?.length) parts.push('confirmed by you');
		else if (t.start === 'asap') parts.push('as soon as possible');
		else if (t.start === 'date' && t.startDate) parts.push(`not before ${fmtShort(t.startDate)}`);
		if (waits.length) parts.push(`after ${waits.map((w) => w.ref).join(', ')}`);
		if (t.scope === 'personal') parts.push('personal days only');
		const slot = b
			.flatMap((x) =>
				reservedSlots(this.settings, x.date).filter(
					(r) => r.category === t.category && x.start >= r.start && x.end <= r.end
				)
			)
			.at(0);
		if (slot) parts.push(`uses your ${slot.label} time`);
		return { tone: 'plain', text: `${parts.join(' · ')}.` };
	}

	/** Where a task not yet created would land, for the New task preview. */
	preview(draft: Task) {
		const plan = buildPlan(
			[...this.tasks.filter((t) => t.id !== this.data?.awaiting?.taskId), draft],
			this.meetings,
			this.settings,
			clock.now,
			this.active
		);
		return this.explain(draft, plan.placed[draft.id]);
	}

	/** Drag and drop: keep a task at a start time on a day. */
	moveTo(id: string, date: string, start: number) {
		const t = this.task(id);
		if (!t || t.status === 'done' || t.inbox) return;
		let s = Math.round(start / 5) * 5;
		if (date === clock.today) s = Math.max(s, Math.ceil(nowMin(clock.now) / 5) * 5);
		s = Math.max(0, Math.min(s, 24 * 60 - 15));
		if (date < clock.today) return;
		this.#change((ws) => {
			const x = ws.tasks.find((y) => y.id === id)!;
			x.fixed = { date, start: s };
			x.confirmed = null;
			if (x.start === 'manual') x.start = 'auto';
			// Moving the lit block: keep the minutes already spent, then let it go.
			const a = ws.active;
			if (a?.taskId === id) {
				const spent = Math.min(a.end, clock.minute) - a.start;
				if (spent > 0) {
					x.history = [
						...(x.history ?? []),
						{ date: a.date, start: a.start, end: a.start + spent }
					];
					x.creditMin = Math.max(x.loggedMin, x.creditMin ?? 0) + spent;
				}
				ws.active = null;
			}
			if (ws.awaiting?.taskId === id) {
				ws.awaiting = null;
				x.creditMin = 0;
			}
		});
		toast(`${code(t.code)} moved to ${fmtShort(date)} ${minToHM(s)}`, {
			action: 'Undo',
			onAction: () => this.undo()
		});
	}

	/** Hand a dragged task back to the planner. */
	unfix(id: string) {
		this.updateTask(id, { fixed: null, confirmed: null });
		toast('Back to automatic planning');
	}

	/** Whether every planned block of a task is locked in (confirmed or dragged). */
	isLocked(t: Task | undefined) {
		return !!t && (!!t.fixed || !!t.confirmed?.length);
	}

	/** Confirm a task's planned blocks: they become solid and stop moving. */
	lockIn(id: string) {
		const t = this.task(id);
		const p = this.plan.placed[id];
		if (!t || !p || t.status === 'done') return;
		this.#change((ws) => {
			const x = ws.tasks.find((y) => y.id === id)!;
			x.confirmed = p.blocks.map((b) => ({ date: b.date, start: b.start, end: b.end }));
			x.fixed = null;
		});
		toast(
			`${code(t.code)} confirmed · ${p.blocks.length === 1 ? 'its block' : `${p.blocks.length} blocks`} won’t move`,
			{
				action: 'Undo',
				onAction: () => this.undo()
			}
		);
	}

	/** Confirm every automatic block on these days, from now on. */
	lockInDays(dates: string[]) {
		const set = new Set(dates);
		const ids = new Set(
			this.plan.blocks
				.filter(
					(b) =>
						set.has(b.date) &&
						!(b.date === clock.today && b.end <= clock.minute) &&
						!this.isLocked(this.task(b.taskId))
				)
				.map((b) => b.taskId)
		);
		if (!ids.size) {
			toast('Everything here is already confirmed');
			return;
		}
		// Take every block as shown now: confirming one task re-runs the planner,
		// which would otherwise shift the rest before they're saved.
		const shown = new Map(
			[...ids].map((id) => [
				id,
				(this.plan.placed[id]?.blocks ?? [])
					.filter((b) => set.has(b.date))
					.map((b) => ({ date: b.date, start: b.start, end: b.end }))
			])
		);
		this.#change((ws) => {
			for (const [id, blocks] of shown) {
				const x = ws.tasks.find((y) => y.id === id);
				if (x && blocks.length) x.confirmed = blocks;
			}
		});
		toast(`Confirmed ${ids.size} task${ids.size === 1 ? '' : 's'} · they won’t move`, {
			action: 'Undo',
			onAction: () => this.undo()
		});
	}

	/** Whether the plan allows another project or goal. */
	canAdd(kind: 'projects' | 'goals') {
		const left = this[kind].length < this.tier[kind];
		if (!left)
			toast(`${this.tier.label} includes ${this.tier[kind]} ${kind}. Upgrade for more.`, {
				tone: 'err'
			});
		return left;
	}

	deleteTask(id: string) {
		const t = this.task(id);
		if (!t) return;
		this.#change((ws) => {
			ws.tasks = ws.tasks.filter((x) => x.id !== id);
			for (const x of ws.tasks) x.deps = x.deps.filter((d) => d !== id && !d.startsWith(`${id}:`));
		});
		toast(`Deleted ${code(t.code)}`, { action: 'Undo', onAction: () => this.undo() });
	}

	deleteMany(ids: string[]) {
		const set = new Set(ids);
		this.#change((ws) => {
			ws.tasks = ws.tasks.filter((x) => !set.has(x.id));
			for (const x of ws.tasks) x.deps = x.deps.filter((d) => !set.has(d.split(':')[0]));
		});
	}

	updateMany(ids: string[], patch: Partial<Task>) {
		const set = new Set(ids);
		const plans = new Map(
			ids.map((id) => [id, (this.plan.placed[id]?.blocks ?? []).map((b) => ({ ...b }))])
		);
		this.#change((ws) => {
			for (const t of ws.tasks)
				if (set.has(t.id)) {
					if (patch.status === 'done' && t.status !== 'done')
						this.#stamp(ws, t, plans.get(t.id) ?? []);
					Object.assign(t, patch, patch.status === 'done' ? { doneAt: clock.today } : {});
				}
		});
	}

	logTime(id: string, minutes: number) {
		if (minutes <= 0) return;
		this.#change((ws) => {
			const t = ws.tasks.find((x) => x.id === id);
			if (!t) return;
			t.loggedMin += minutes;
			const today = t.log.find((l) => l.date === clock.today);
			if (today) today.minutes += minutes;
			else t.log.push({ date: clock.today, minutes });
			if (t.status === 'next' || t.status === 'backlog') t.status = 'doing';
		});
	}

	addSubtask(id: string, title: string) {
		this.#change((ws) =>
			ws.tasks.find((x) => x.id === id)?.subtasks.push({ id: uid(), title, done: false })
		);
	}

	toggleSubtask(id: string, sid: string) {
		this.#change((ws) => {
			const s = ws.tasks.find((x) => x.id === id)?.subtasks.find((s) => s.id === sid);
			if (s) s.done = !s.done;
		});
	}

	removeSubtask(id: string, sid: string) {
		this.#change((ws) => {
			const t = ws.tasks.find((x) => x.id === id);
			if (t) t.subtasks = t.subtasks.filter((s) => s.id !== sid);
			for (const x of ws.tasks) x.deps = x.deps.filter((d) => d !== `${id}:${sid}`);
		});
	}

	clearCompleted() {
		const n = this.tasks.filter((t) => t.status === 'done').length;
		this.#change((ws) => {
			ws.tasks = ws.tasks.filter((t) => t.status !== 'done');
		});
		return n;
	}

	// ── Meetings, projects, goals, settings ───────────────────

	addMeeting(m: Omit<Meeting, 'id'>): Meeting {
		return this.#change((ws) => {
			const meeting = { ...m, id: uid() };
			ws.meetings.push(meeting);
			return meeting;
		});
	}

	updateMeeting(id: string, patch: Partial<Meeting>) {
		this.#change((ws) => Object.assign(ws.meetings.find((m) => m.id === id) ?? {}, patch));
	}

	deleteMeeting(id: string) {
		this.#change((ws) => {
			ws.meetings = ws.meetings.filter((m) => m.id !== id);
		});
		toast('Meeting deleted', { action: 'Undo', onAction: () => this.undo() });
	}

	addProject(p: Omit<Project, 'id' | 'code'>): Project {
		return this.#change((ws) => {
			const proj = { ...p, id: uid(), code: ws.nextProjectCode++ };
			ws.projects.push(proj);
			return proj;
		});
	}

	updateProject(id: string, patch: Partial<Project>) {
		this.#change((ws) => Object.assign(ws.projects.find((p) => p.id === id) ?? {}, patch));
	}

	deleteProject(id: string) {
		this.#change((ws) => {
			ws.projects = ws.projects.filter((p) => p.id !== id);
			for (const t of ws.tasks) if (t.projectId === id) t.projectId = null;
			for (const g of ws.goals) if (g.projectId === id) g.projectId = undefined;
		});
		toast('Project deleted · its tasks were kept', { action: 'Undo', onAction: () => this.undo() });
	}

	addGoal(g: Omit<Goal, 'id'>): Goal {
		return this.#change((ws) => {
			const goal = { ...g, id: uid() };
			ws.goals.push(goal);
			return goal;
		});
	}

	updateGoal(id: string, patch: Partial<Goal>) {
		this.#change((ws) => Object.assign(ws.goals.find((g) => g.id === id) ?? {}, patch));
	}

	deleteGoal(id: string) {
		this.#change((ws) => {
			ws.goals = ws.goals.filter((g) => g.id !== id);
		});
		toast('Goal deleted', { action: 'Undo', onAction: () => this.undo() });
	}

	updateSettings(patch: Partial<Settings>) {
		this.#change((ws) => Object.assign(ws.settings, patch));
	}

	// ── Data ──────────────────────────────────────────────────

	exportJSON(): string {
		return JSON.stringify($state.snapshot(this.data), null, 2);
	}

	importJSON(text: string) {
		const parsed = JSON.parse(text) as Workspace;
		if (!Array.isArray(parsed.tasks) || !parsed.settings) throw new Error('Not a Paceline export');
		this.#change(() => undefined);
		this.data = parsed;
		this.#persist();
	}
}

export const workspace = new WorkspaceStore();

// Drawer routing: ?task=T-014 opens the task drawer. Set by the app layout.
let opener: (id: string) => void = () => {};
export function setTaskOpener(fn: (id: string) => void) {
	opener = fn;
}
export function openTask(id: string) {
	opener(id);
}
