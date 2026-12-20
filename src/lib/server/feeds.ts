/**
 * Links that work without signing in: the calendar feed and the inbox share link.
 * Each is a long random token; only its SHA-256 is stored, so the database can't
 * be used to rebuild a working link.
 */
import { error } from '@sveltejs/kit';
import type { Gateway } from './gateway.ts';
import { randomToken, sha256 } from './crypto.ts';

export type FeedKind = 'cal' | 'inbox';

export const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

/** Make a new link of this kind for a person, replacing any old one. */
export async function rotateFeed(
	db: Gateway,
	userId: string,
	kind: FeedKind,
	extra: Record<string, unknown> = {}
): Promise<string> {
	await db.deleteMany('feeds', { userId, kind });
	const token = randomToken(32);
	await db.insertOne('feeds', {
		_id: await sha256(token),
		userId,
		kind,
		createdAt: new Date(),
		...extra
	});
	return token;
}

export async function feedByToken(db: Gateway, token: string, kind: FeedKind) {
	if (!TOKEN_RE.test(token)) return null;
	const doc = await db.findOne('feeds', { _id: await sha256(token), kind });
	return doc;
}

/**
 * A calendar link people paste in must point at a public https host: no IP
 * addresses, local names or odd ports, so it can't be used to probe other systems.
 */
export function safeCalendarUrl(input: string): URL {
	let raw = input.trim();
	if (/^webcals?:\/\//i.test(raw)) raw = raw.replace(/^webcals?:/i, 'https:');
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		error(400, 'That isn’t a web address.');
	}
	const host = u.hostname.toLowerCase();
	if (u.protocol !== 'https:') error(400, 'Use the https:// (or webcal://) link.');
	if (u.username || u.password) error(400, 'Links with a username or password aren’t supported.');
	if (u.port && u.port !== '443') error(400, 'That link uses an unusual port.');
	if (
		!host.includes('.') ||
		/^[\d.]+$/.test(host) ||
		host.includes(':') ||
		host.startsWith('[') ||
		/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/.test(host)
	)
		error(400, 'That calendar link isn’t on a public website.');
	return u;
}

/** Fetch a calendar file, following at most 3 redirects (each re-checked), capped at 3 MB. */
export async function fetchCalendar(input: string): Promise<string> {
	let url = safeCalendarUrl(input);
	for (let hop = 0; hop < 4; hop++) {
		let res: Response;
		try {
			res = await fetch(url, {
				redirect: 'manual',
				headers: { accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1', 'user-agent': 'Paceline' },
				signal: AbortSignal.timeout(10_000)
			});
		} catch {
			error(502, 'Couldn’t reach that calendar. Check the link and try again.');
		}
		if (res.status >= 300 && res.status < 400) {
			const next = res.headers.get('location');
			if (!next) error(502, 'That calendar link redirects nowhere.');
			url = safeCalendarUrl(new URL(next, url).href);
			continue;
		}
		if (res.status === 401 || res.status === 403 || res.status === 404)
			error(400, 'That calendar link didn’t work. Use the secret or public ICS address.');
		if (!res.ok || !res.body) error(502, `The calendar server answered ${res.status}.`);
		const len = Number(res.headers.get('content-length') ?? 0);
		if (len > 3_000_000) error(413, 'That calendar is too large (over 3 MB).');
		const reader = res.body.getReader();
		const chunks: Uint8Array[] = [];
		let size = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > 3_000_000) {
				await reader.cancel();
				error(413, 'That calendar is too large (over 3 MB).');
			}
			chunks.push(value);
		}
		const all = new Uint8Array(size);
		let at = 0;
		for (const c of chunks) {
			all.set(c, at);
			at += c.byteLength;
		}
		const text = new TextDecoder().decode(all);
		if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000)))
			error(400, 'That link isn’t a calendar file (ICS). Use the iCal/ICS address.');
		return text;
	}
	error(502, 'That calendar link redirects too many times.');
}
