import { error } from '@sveltejs/kit';
import { getDb } from '#lib/server/db.ts';
import { feedByToken, TOKEN_RE } from '#lib/server/feeds.ts';
import { limit } from '#lib/server/limits.ts';
import { writeIcs, type FeedEvent } from '#lib/domain/ics.ts';

/**
 * The calendar feed: https://…/cal/<token>.ics. Calendar apps fetch it without
 * signing in, so the long random token is the only key.
 */
export async function GET({ params }) {
	const token = params.file.replace(/\.ics$/i, '');
	if (!TOKEN_RE.test(token)) error(404, 'No such calendar.');
	const db = await getDb();
	// Limited per link, not per address: Google fetches every subscriber's feed from shared servers.
	await limit(db, `calfeed:${token.slice(0, 16)}`, 120, 3_600_000);
	const feed = await feedByToken(db, token, 'cal');
	if (!feed) error(404, 'No such calendar.');
	const events = (Array.isArray(feed.events) ? feed.events : []) as FeedEvent[];
	return new Response(writeIcs('Paceline', events), {
		headers: {
			'content-type': 'text/calendar; charset=utf-8',
			'content-disposition': 'inline; filename="paceline.ics"',
			'cache-control': 'private, max-age=300',
			'x-robots-tag': 'noindex'
		}
	});
}
