import { json } from '@sveltejs/kit';
import { context, requireUser } from '#lib/server/api.ts';
import { fetchCalendar } from '#lib/server/feeds.ts';
import { limit } from '#lib/server/limits.ts';
import * as v from '#lib/server/validate.ts';

const HOUR = 3_600_000;

/**
 * Fetch a calendar someone subscribed to (Google/Apple/Outlook ICS link) and hand
 * the file to their browser, which reads it. Calendar servers don't allow browsers
 * to fetch them directly, hence this relay.
 */
export async function POST(event) {
	const user = requireUser(event);
	const b = await v.body(event.request, 4_096);
	const url = v.str(b.url, 'Calendar link', 2_000);
	const { db } = await context(event);
	await limit(db, `calfetch:${user._id}`, 60, HOUR);
	const text = await fetchCalendar(url);
	return json({ text });
}
