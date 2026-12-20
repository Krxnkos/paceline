import { json } from '@sveltejs/kit';
import { context, requireUser } from '#lib/server/api.ts';
import { rotateFeed } from '#lib/server/feeds.ts';
import * as v from '#lib/server/validate.ts';

/** Turn on (or replace) the calendar feed link. The token is shown to the person once per rotation. */
export async function POST(event) {
	const user = requireUser(event);
	const { db } = await context(event);
	const token = await rotateFeed(db, user._id, 'cal', { events: [], updatedAt: new Date() });
	return json({ token });
}

/** The browser sends the next weeks' blocks and meetings; the feed serves them as they are. */
export async function PUT(event) {
	const user = requireUser(event);
	const b = await v.body(event.request, 250_000);
	const list = Array.isArray(b.events) ? b.events.slice(0, 600) : [];
	const s = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');
	const n = (x: unknown) => (Number.isFinite(Number(x)) ? Math.round(Number(x)) : -1);
	const events = list
		.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
		.map((e) => ({
			uid: s(e.uid, 80),
			title: s(e.title, 120),
			date: s(e.date, 10),
			start: n(e.start),
			end: n(e.end),
			note: s(e.note, 200)
		}))
		.filter(
			(e) =>
				e.uid &&
				/^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
				e.start >= 0 &&
				e.end > e.start &&
				e.end <= 24 * 60
		);
	const { db } = await context(event);
	const r = await db.updateOne(
		'feeds',
		{ userId: user._id, kind: 'cal' },
		{ $set: { events, updatedAt: new Date() } }
	);
	return json({ ok: r.matched === 1 });
}

/** Turn the feed off: the old link stops working. */
export async function DELETE(event) {
	const user = requireUser(event);
	const { db } = await context(event);
	await db.deleteMany('feeds', { userId: user._id, kind: 'cal' });
	return json({ ok: true });
}
