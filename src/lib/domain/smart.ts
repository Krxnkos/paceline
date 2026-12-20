/**
 * The Smart To-Do engine. Reads a to-do written in plain words and works out the
 * specifics: how long it will take, its category, labels, priority, due date and
 * whether it's a quick win. It runs entirely in the browser, for every plan.
 *
 * It learns from the person's own finished tasks: a new to-do that reads like old
 * ones gets their real logged time, category and labels. With no history it falls
 * back to plain-language rules (verbs, deadlines, urgency words).
 *
 * The AI version (server, Pro and Ultimate) returns the same `Suggestion` shape, so
 * the screens don't care which one answered.
 */
import type { Category, ISODate, Priority, Project, Task } from '../types.ts';
import { addDays, dow, parseISO, iso } from './dates.ts';
import { parseCapture, parseDateWord } from './parse.ts';

export interface Suggestion {
	title: string;
	estimateMin: number;
	category: Category;
	labels: string[];
	priority: Priority;
	due: ISODate | null;
	quick: boolean;
	projectId: string | null;
	subtasks: string[];
	/** Short plain-English reasons, shown under the chips. */
	why: string[];
	source: 'local' | 'ai';
}

export interface SmartContext {
	today: ISODate;
	categories: Category[];
	labels: { id: string; name: string }[];
	projects: Pick<Project, 'id' | 'name'>[];
	/** The person's tasks, finished ones especially, to learn from. */
	history: Task[];
}

const STOP = new Set(
	'a an the to for of and or on in at with my our your some this that it is be do get go up out'.split(
		' '
	)
);

/** Lower-case word stems, without filler words. */
export function tokens(text: string): string[] {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9\s]/g, ' ')
		.split(/\s+/)
		.filter((w) => w.length > 2 && !STOP.has(w))
		.map((w) => w.replace(/(ing|ed|es|s)$/, ''));
}

function similarity(a: string[], b: string[]): number {
	if (!a.length || !b.length) return 0;
	const B = new Set(b);
	const shared = a.filter((w) => B.has(w)).length;
	return shared / new Set([...a, ...b]).size;
}

const median = (xs: number[]) => {
	const s = [...xs].sort((x, y) => x - y);
	return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};

/** Typical lengths by the first verb, in minutes. */
const VERBS: [RegExp, number, string][] = [
	[
		/^(call|ring|phone|text|message|ping|reply|respond|email|e-mail|slack|chase)\b/,
		10,
		'a quick message or call'
	],
	[
		/^(pay|book|order|buy|renew|cancel|submit|sign|send|post|print|file|schedule)\b/,
		10,
		'a short admin job'
	],
	[/^(tidy|clean|wash|water|feed|sort|empty|pack)\b/, 20, 'a short chore'],
	[/^(read|review|check|proofread|look over|approve|test)\b/, 30, 'reviewing something'],
	[/^(plan|prepare|prep|organise|organize|outline|brainstorm)\b/, 30, 'planning'],
	[/^(fix|debug|update|refactor|tweak|edit)\b/, 45, 'fixing or updating'],
	[/^(research|investigate|learn|study|revise|practice|practise)\b/, 60, 'research or study'],
	[
		/^(write|draft|design|build|create|implement|develop|make|produce|record|film)\b/,
		90,
		'making something new'
	]
];

/** Words that point at a kind of work, matched against the person's category names. */
const KINDS: [RegExp, RegExp][] = [
	[
		/\b(email|reply|call|ring|message|slack|chat|meet|catch up|follow up|chase)\b/,
		/comm|message|call|email|social/
	],
	[
		/\b(pay|invoice|expense|form|book|order|renew|bill|tax|admin|file|paperwork|insurance)\b/,
		/admin|errand|chore|finance|misc/
	],
	[
		/\b(study|learn|course|revise|exam|lecture|homework|assignment|module|essay|read)\b/,
		/stud|learn|school|uni|course|read/
	],
	[/\b(review|check|proof|approve|feedback|audit)\b/, /review|check/],
	[
		/\b(gym|run|walk|workout|doctor|dentist|clean|shop|grocer|cook|laundry)\b/,
		/personal|home|health|life|chore/
	],
	[
		/\b(write|draft|design|build|code|implement|develop|analy|research|plan)\b/,
		/deep|focus|work|project|make|creat/
	]
];

const URGENT = /\b(urgent|asap|critical|important|deadline|must|overdue|today)\b/;
const LATER = /\b(maybe|someday|eventually|nice to|if time|when possible|low priority)\b/;

/** Natural due-date phrases the capture syntax doesn't cover ("by Friday", "next week"). */
function naturalDue(
	text: string,
	today: ISODate
): { due: ISODate; why: string; phrase: string } | null {
	const t = text.toLowerCase();
	const hit = (re: RegExp) => re.exec(t)?.[0] ?? null;
	const by = /\b(?:by|before|due|on)\s+(today|tomorrow|mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/.exec(
		t
	);
	if (by) {
		const d = parseDateWord(by[1], today);
		if (d)
			return { due: d, why: `due ${by[0].replace(/^(by|before|due|on)\s+/, '')}`, phrase: by[0] };
	}
	let p = hit(/\b(?:by |before |due )?(today|tonight)\b/);
	if (p) return { due: today, why: 'due today', phrase: p };
	p = hit(/\b(?:by |before |due )?tomorrow\b/);
	if (p) return { due: addDays(today, 1), why: 'due tomorrow', phrase: p };
	const d = dow(today);
	p = hit(/\b(?:by |before |due )?(this week|end of (the )?week)\b/);
	if (p) return { due: addDays(today, d <= 5 ? 5 - d : 6), why: 'due this week', phrase: p };
	p = hit(/\b(?:by |before |due )?next week\b/);
	if (p) return { due: addDays(today, (d <= 5 ? 5 - d : 6) + 7), why: 'due next week', phrase: p };
	p = hit(/\b(?:by |before |due )?(end of (the )?month|this month)\b/);
	if (p) {
		const t0 = parseISO(today);
		return {
			due: iso(new Date(t0.getFullYear(), t0.getMonth() + 1, 0, 12)),
			why: 'due end of month',
			phrase: p
		};
	}
	return null;
}

/** Work out the specifics of a to-do. Explicit capture syntax (!1, #deep, @fri, 30m…) always wins. */
export function suggest(text: string, ctx: SmartContext): Suggestion {
	const p = parseCapture(text, {
		today: ctx.today,
		projects: ctx.projects,
		categories: ctx.categories
	});
	let title = p.title || text.trim();
	const words = tokens(title);
	const lower = title.toLowerCase();
	const why: string[] = [];

	// Tasks that read like this one, most alike first.
	const alike = ctx.history
		.map((t) => ({ t, s: similarity(words, tokens(t.title)) }))
		.filter((x) => x.s >= 0.34)
		.sort((a, b) => b.s - a.s)
		.slice(0, 5);
	const finished = alike.filter((x) => x.t.status === 'done' && x.t.loggedMin > 0);

	// ── Estimate ─────────────────────────────────────────────
	let estimateMin = p.est ?? 0;
	if (estimateMin) why.push(`${estimateMin} min as written`);
	else if (finished.length) {
		estimateMin = Math.max(5, Math.round(median(finished.map((x) => x.t.loggedMin)) / 5) * 5);
		why.push(
			`about ${estimateMin} min: similar tasks took that long (${finished.length === 1 ? `“${finished[0].t.title}”` : `${finished.length} past tasks`})`
		);
	} else if (alike.length) {
		estimateMin = Math.max(5, median(alike.map((x) => x.t.estimateMin || 30)));
		why.push(`about ${estimateMin} min, like “${alike[0].t.title}”`);
	} else {
		const v = VERBS.find(([re]) => re.test(lower));
		estimateMin = v ? v[1] : 30;
		why.push(v ? `about ${v[1]} min for ${v[2]}` : 'about 30 min (a typical task)');
	}

	// ── Category ─────────────────────────────────────────────
	let category = p.cat ?? '';
	if (!category && alike.length) {
		const votes = new Map<string, number>();
		for (const x of alike) votes.set(x.t.category, (votes.get(x.t.category) ?? 0) + x.s);
		const best = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
		if (best && ctx.categories.includes(best)) {
			category = best;
			why.push(`${best}, like similar tasks`);
		}
	}
	if (!category)
		for (const [words, names] of KINDS) {
			if (!words.test(lower)) continue;
			const hit = ctx.categories.find((c) => names.test(c.toLowerCase()));
			if (hit) {
				category = hit;
				why.push(`${hit} from the wording`);
				break;
			}
		}
	if (!category) category = ctx.categories[0] ?? 'General';

	// ── Labels: named in the text, or usual on similar tasks ─
	const labels = new Set<string>();
	for (const l of ctx.labels)
		if (new RegExp(`\\b${l.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(title))
			labels.add(l.id);
	const labelVotes = new Map<string, number>();
	for (const x of alike)
		for (const id of x.t.labels ?? []) labelVotes.set(id, (labelVotes.get(id) ?? 0) + 1);
	for (const [id, n] of labelVotes)
		if (n >= Math.min(2, alike.length) && ctx.labels.some((l) => l.id === id)) labels.add(id);
	if (labels.size)
		why.push(
			`labels ${[...labels].map((id) => ctx.labels.find((l) => l.id === id)?.name).join(', ')}`
		);

	// ── Due date ─────────────────────────────────────────────
	let due = p.due ?? null;
	if (!due) {
		const n = naturalDue(title, ctx.today);
		if (n) {
			due = n.due;
			why.push(n.why);
			// The deadline now lives in the due date, so take it out of the title.
			const at = title.toLowerCase().indexOf(n.phrase);
			const cut = `${title.slice(0, at)}${title.slice(at + n.phrase.length)}`
				.replace(/\s{2,}/g, ' ')
				.replace(/[\s,;:–-]+$/, '')
				.trim();
			if (at >= 0 && cut.length >= 3) title = cut;
		}
	}

	// ── Priority ─────────────────────────────────────────────
	let priority: Priority = p.imp ?? 3;
	if (!p.imp) {
		if (URGENT.test(lower)) {
			priority = 2;
			why.push('high priority: it sounds urgent');
		} else if (LATER.test(lower)) {
			priority = 4;
			why.push('lower priority: “maybe” work');
		}
		if (due && due <= addDays(ctx.today, 1) && priority > 2) {
			priority = 2;
			why.push('high priority: due very soon');
		}
	}

	// ── Project: named, or the one similar tasks belong to ───
	let projectId = p.projectId ?? null;
	if (!projectId) {
		const named = ctx.projects.find((pr) => lower.includes(pr.name.toLowerCase()));
		const usual = alike.find((x) => x.t.projectId)?.t.projectId ?? null;
		projectId = named?.id ?? (alike.length >= 2 ? usual : null);
		const pr = ctx.projects.find((x) => x.id === projectId);
		if (pr) why.push(`project ${pr.name}`);
	}

	// Short, light jobs are quick wins: they fill gaps instead of taking a block.
	const quick = p.quick ?? (estimateMin <= 15 && !/deep|focus/i.test(category));
	if (quick && !p.quick) why.push('a quick win, so it fills a gap');

	return {
		title,
		estimateMin,
		category,
		labels: [...labels],
		priority,
		due,
		quick,
		projectId,
		subtasks: [],
		why,
		source: 'local'
	};
}
