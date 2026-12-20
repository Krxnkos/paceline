import { json } from '@sveltejs/kit';
import { context, requireUser } from '#lib/server/api.ts';
import { rotateFeed } from '#lib/server/feeds.ts';
import * as v from '#lib/server/validate.ts';
import { effectiveTier, tierInfo } from '#lib/tiers.ts';

/** Current sharing settings (never the token: that's only shown when it's made). */
export async function GET(event) {
	const user = requireUser(event);
	const { db } = await context(event);
	const feed = await db.findOne('feeds', { userId: user._id, kind: 'inbox' });
	return json({
		link: !!feed,
		allowUsers: !!feed?.allowUsers,
		usersAllowedByPlan: tierInfo(effectiveTier(user)).shareUsers
	});
}

/** Make a new share link (the old one stops working). */
export async function POST(event) {
	const user = requireUser(event);
	const b = await v.body(event.request);
	const { db } = await context(event);
	const plan = tierInfo(effectiveTier(user));
	const token = await rotateFeed(db, user._id, 'inbox', {
		allowUsers: plan.shareUsers && b.allowUsers === true
	});
	return json({ token });
}

/** Let other Paceline users send to you by @username, or stop them (Pro and Ultimate). */
export async function PATCH(event) {
	const user = requireUser(event);
	const b = await v.body(event.request);
	const { db } = await context(event);
	const plan = tierInfo(effectiveTier(user));
	const allowUsers = plan.shareUsers && b.allowUsers === true;
	const r = await db.updateOne(
		'feeds',
		{ userId: user._id, kind: 'inbox' },
		{ $set: { allowUsers } }
	);
	if (r.matched !== 1) {
		const token = await rotateFeed(db, user._id, 'inbox', { allowUsers });
		return json({ allowUsers, token });
	}
	return json({ allowUsers });
}

/** Stop sharing: the link and @username sending both stop. */
export async function DELETE(event) {
	const user = requireUser(event);
	const { db } = await context(event);
	await db.deleteMany('feeds', { userId: user._id, kind: 'inbox' });
	return json({ ok: true });
}
