import { json } from '@sveltejs/kit';
import { context, requireUser } from '#lib/server/api.ts';
import { aiSuggest, AiUnavailable } from '#lib/server/ai.ts';
import { count, hit } from '#lib/server/limits.ts';
import * as v from '#lib/server/validate.ts';
import { effectiveTier, tierInfo } from '#lib/tiers.ts';
import { DEFAULT_CATEGORIES } from '#lib/types.ts';

const DAY = 86_400_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Is AI available to this person, and how many are left today? */
export async function GET(event) {
	const user = requireUser(event);
	const { db, cfg } = await context(event);
	const plan = tierInfo(effectiveTier(user));
	const used = plan.aiDaily ? await count(db, `ai:${user._id}`, DAY) : 0;
	return json({
		configured: !!cfg.anthropicKey,
		limit: plan.aiDaily,
		left: Math.max(0, plan.aiDaily - used)
	});
}

/** Work out a to-do's details with Claude. Everyone else gets the built-in engine in the browser. */
export async function POST(event) {
	const user = requireUser(event);
	const b = await v.body(event.request, 4_096);
	const text = v.str(b.text, 'To-do', 300);
	const today = v.str(b.today, 'Date', 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(today))
		return json({ message: 'Invalid date.' }, { status: 400 });

	const { db, cfg } = await context(event);
	const plan = tierInfo(effectiveTier(user));
	if (!plan.aiDaily)
		return json(
			{ code: 'plan', message: 'AI suggestions come with Pro and Ultimate.' },
			{ status: 403 }
		);
	if (!cfg.anthropicKey)
		return json(
			{ code: 'unconfigured', message: 'AI isn’t switched on for this Paceline yet.' },
			{ status: 503 }
		);
	const n = await hit(db, `ai:${user._id}`, DAY);
	if (n > plan.aiDaily)
		return json(
			{
				code: 'quota',
				message: `That’s today’s ${plan.aiDaily} AI suggestions. The built-in engine still works.`
			},
			{ status: 429 }
		);

	// Context comes from the saved workspace, not the request, so it can't be padded.
	const doc = await db.findOne('workspaces', { _id: user._id });
	const ws = (doc?.data ?? {}) as Record<string, unknown>;
	const settings = (ws.settings ?? {}) as { categories?: { name: string }[] };
	const tasks = (Array.isArray(ws.tasks) ? ws.tasks : []) as Record<string, unknown>[];
	const s = (x: unknown, max = 80) => (typeof x === 'string' ? x.slice(0, max) : '');
	const labels = (Array.isArray(ws.labels) ? ws.labels : [])
		.slice(0, 40)
		.map((l: Record<string, unknown>) => ({ id: s(l.id, 40), name: s(l.name, 40) }))
		.filter((l) => l.id && l.name);
	const examples = tasks
		.filter((t) => typeof t.title === 'string')
		.sort((a, c) => Number(c.loggedMin ?? 0) - Number(a.loggedMin ?? 0))
		.slice(0, 25)
		.map((t) => ({
			title: s(t.title, 120),
			category: s(t.category, 40),
			estimateMin: Number(t.estimateMin) || 0,
			loggedMin: Number(t.loggedMin) || 0,
			labels: (Array.isArray(t.labels) ? t.labels : [])
				.map((id) => labels.find((l) => l.id === id)?.name)
				.filter((x): x is string => !!x)
		}));

	try {
		const suggestion = await aiSuggest(cfg, {
			text,
			today,
			weekday: WEEKDAYS[new Date(`${today}T12:00:00Z`).getUTCDay()],
			categories: (settings.categories?.length ? settings.categories : DEFAULT_CATEGORIES)
				.map((c) => s(c.name, 40))
				.filter(Boolean)
				.slice(0, 30),
			labels,
			projects: (Array.isArray(ws.projects) ? ws.projects : [])
				.slice(0, 50)
				.map((p: Record<string, unknown>) => ({ id: s(p.id, 40), name: s(p.name, 80) }))
				.filter((p) => p.id && p.name),
			examples
		});
		return json({ suggestion, left: Math.max(0, plan.aiDaily - n) });
	} catch (e) {
		if (e instanceof AiUnavailable)
			return json({ code: 'ai', message: e.message }, { status: 502 });
		throw e;
	}
}
