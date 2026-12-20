import { json } from '@sveltejs/kit';
import { context, requireUser } from '#lib/server/api.ts';
import * as v from '#lib/server/validate.ts';

/** To-dos other people sent to my inbox, oldest first. */
export async function GET(event) {
	const user = requireUser(event);
	const { db } = await context(event);
	const list = await db.findMany(
		'drops',
		{ userId: user._id },
		{ limit: 50, sort: { at: 1 }, projection: { title: 1, notes: 1, from: 1, via: 1, at: 1 } }
	);
	return json({
		drops: list.map((d) => ({
			id: String(d._id),
			title: String(d.title ?? ''),
			notes: String(d.notes ?? ''),
			from: String(d.from ?? ''),
			via: d.via === 'user' ? 'user' : 'link',
			at: d.at
		}))
	});
}

/** Picked up: remove them (only ever my own). */
export async function DELETE(event) {
	const user = requireUser(event);
	const b = await v.body(event.request);
	const ids = (Array.isArray(b.ids) ? b.ids : [])
		.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(x))
		.slice(0, 50);
	const { db } = await context(event);
	const n = ids.length ? await db.deleteMany('drops', { userId: user._id, _id: { $in: ids } }) : 0;
	return json({ removed: n });
}
