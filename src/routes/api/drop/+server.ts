import { error, json } from '@sveltejs/kit';
import { context } from '#lib/server/api.ts';
import { feedByToken } from '#lib/server/feeds.ts';
import { count, hit, limit } from '#lib/server/limits.ts';
import * as v from '#lib/server/validate.ts';
import { effectiveTier, tierInfo } from '#lib/tiers.ts';
import { randomToken } from '#lib/server/crypto.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KEEP = 30 * DAY;

/** Who a share link belongs to: first name only, for the send page's heading. */
export async function GET(event) {
	const token = event.url.searchParams.get('token') ?? '';
	const { db } = await context(event);
	const feed = await feedByToken(db, token, 'inbox');
	if (!feed) error(404, 'This share link isn’t active any more.');
	const owner = await db.findOne('users', { _id: feed.userId as string });
	const first =
		String(owner?.name ?? '')
			.trim()
			.split(/\s+/)[0]
			?.slice(0, 40) || 'them';
	return json({ name: first });
}

/**
 * Drop a to-do into someone's inbox: with their share link (no account needed),
 * or by @username when they allow it and you're signed in. It waits in `drops`
 * until their app picks it up.
 */
export async function POST(event) {
	const b = await v.body(event.request, 4_096);
	const title = v.str(b.title, 'To-do', 200);
	const notes = typeof b.notes === 'string' ? b.notes.trim().slice(0, 1_000) : '';
	const ctx = await context(event);
	const { db } = ctx;
	await limit(db, `drop-ip:${ctx.ip}`, 30, HOUR);

	let userId: string;
	let from: string;
	let via: 'link' | 'user';
	if (typeof b.token === 'string') {
		const feed = await feedByToken(db, b.token, 'inbox');
		if (!feed) error(404, 'This share link isn’t active any more.');
		userId = feed.userId as string;
		from = typeof b.from === 'string' && b.from.trim() ? b.from.trim().slice(0, 60) : 'Someone';
		via = 'link';
	} else if (typeof b.to === 'string') {
		const me = event.locals.user;
		if (!me) error(401, 'Sign in to send to a Paceline user.');
		const name = b.to.trim().replace(/^@/, '').toLowerCase().slice(0, 30);
		const claim = await db.findOne('usernames', { _id: name });
		const feed = claim
			? await db.findOne('feeds', { userId: claim.userId as string, kind: 'inbox' })
			: null;
		const owner = claim ? await db.findOne('users', { _id: claim.userId as string }) : null;
		// The same answer whether the user doesn't exist or doesn't accept, so names can't be probed.
		if (!feed?.allowUsers || !owner || !tierInfo(effectiveTier(owner)).shareUsers)
			error(404, 'That person isn’t taking tasks from other users.');
		if (claim!.userId === me._id) error(400, 'Use the capture bar for your own inbox.');
		userId = claim!.userId as string;
		from = me.username ? `@${me.username}` : String(me.name).slice(0, 60);
		via = 'user';
	} else error(400, 'Say who it’s for.');

	if ((await count(db, `drops:${userId}`, DAY)) >= 200)
		error(429, 'Their inbox has had a lot today. Try again tomorrow.');
	await hit(db, `drops:${userId}`, DAY);
	await db.insertOne('drops', {
		_id: randomToken(12),
		userId,
		title,
		notes,
		from,
		via,
		at: new Date(),
		expiresAt: new Date(Date.now() + KEEP)
	});
	return json({ ok: true });
}
