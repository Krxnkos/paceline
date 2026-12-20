/**
 * iCalendar (ICS) in and out.
 *
 * In: reads a calendar file (Google, Apple, Outlook "secret address" links) into
 * timed events within a window, expanding the common repeat rules. Events marked
 * free, cancelled or all-day are left out: they don't block working time.
 *
 * Out: writes Paceline's planned blocks and meetings as a calendar feed.
 */
import type { HM, ISODate } from '../types.ts';
import { iso, minToHM } from './dates.ts';

export interface IcsEvent {
	uid: string;
	title: string;
	date: ISODate;
	start: HM;
	end: HM;
}

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Join folded lines (RFC 5545: a continuation starts with a space or tab). */
function unfold(text: string): string[] {
	return text
		.replace(/\r\n[ \t]/g, '')
		.replace(/\n[ \t]/g, '')
		.split(/\r?\n/);
}

function unescape(v: string): string {
	return v
		.replace(/\\n/gi, ' ')
		.replace(/\\([,;\\])/g, '$1')
		.trim();
}

/** 20261115T093000Z (UTC), 20261115T093000 (local or TZID), or 20261115 (all-day). */
function parseStamp(v: string): { at: Date; allDay: boolean } | null {
	const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v.trim());
	if (!m) return null;
	const [, y, mo, d, h, mi, s, z] = m;
	if (!h) return { at: new Date(+y, +mo - 1, +d, 12), allDay: true };
	const at = z
		? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0)))
		: // A named time zone is read as local time: right for people in that zone.
			new Date(+y, +mo - 1, +d, +h, +mi, +(s ?? 0));
	return { at, allDay: false };
}

function parseDuration(v: string): number {
	const m = /^-?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
	if (!m) return 0;
	const [, w, d, h, mi] = m;
	return ((+(w ?? 0) * 7 + +(d ?? 0)) * 24 + +(h ?? 0)) * 60 + +(mi ?? 0);
}

interface Raw {
	uid: string;
	summary: string;
	start: Date;
	minutes: number;
	rrule: Record<string, string> | null;
	exdates: Set<string>;
	recurrenceId: string | null;
}

/** Read events between `from` and `to` (inclusive dates). At most `max` come back. */
export function parseIcs(text: string, from: ISODate, to: ISODate, max = 2000): IcsEvent[] {
	if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) return [];
	const raws: Raw[] = [];
	let cur: Partial<Raw> & { skip?: boolean; end?: Date } = {};
	let inEvent = false;

	for (const line of unfold(text)) {
		if (/^BEGIN:VEVENT/i.test(line)) {
			inEvent = true;
			cur = { exdates: new Set(), rrule: null, recurrenceId: null };
			continue;
		}
		if (/^END:VEVENT/i.test(line)) {
			inEvent = false;
			if (!cur.skip && cur.start) {
				const minutes = cur.minutes ?? (cur.end ? (+cur.end - +cur.start) / 60_000 : 60);
				if (minutes > 0 && minutes < 24 * 60)
					raws.push({
						uid: cur.uid ?? `${+cur.start}`,
						summary: cur.summary || 'Busy',
						start: cur.start,
						minutes,
						rrule: cur.rrule ?? null,
						exdates: cur.exdates ?? new Set(),
						recurrenceId: cur.recurrenceId ?? null
					});
			}
			continue;
		}
		if (!inEvent) continue;
		const i = line.indexOf(':');
		if (i < 0) continue;
		const [name, ...params] = line.slice(0, i).split(';');
		const value = line.slice(i + 1);
		switch (name.toUpperCase()) {
			case 'UID':
				cur.uid = value.trim();
				break;
			case 'SUMMARY':
				cur.summary = unescape(value).slice(0, 120);
				break;
			case 'DTSTART': {
				const p = parseStamp(value);
				if (!p || p.allDay || params.some((x) => /VALUE=DATE$/i.test(x))) cur.skip = true;
				else cur.start = p.at;
				break;
			}
			case 'DTEND': {
				const p = parseStamp(value);
				if (p && !p.allDay) cur.end = p.at;
				break;
			}
			case 'DURATION':
				cur.minutes = parseDuration(value);
				break;
			case 'RRULE':
				cur.rrule = Object.fromEntries(
					value.split(';').map((kv) => {
						const [k, v] = kv.split('=');
						return [k.toUpperCase(), (v ?? '').toUpperCase()];
					})
				);
				break;
			case 'EXDATE':
				for (const v of value.split(',')) {
					const p = parseStamp(v);
					if (p) cur.exdates!.add(iso(p.at));
				}
				break;
			case 'RECURRENCE-ID': {
				const p = parseStamp(value);
				if (p) cur.recurrenceId = iso(p.at);
				break;
			}
			case 'STATUS':
				if (/CANCELLED/i.test(value)) cur.skip = true;
				break;
			case 'TRANSP':
				if (/TRANSPARENT/i.test(value)) cur.skip = true;
				break;
		}
	}

	// A moved occurrence replaces the one it came from.
	const moved = new Map<string, Set<string>>();
	for (const r of raws)
		if (r.recurrenceId) {
			const s = moved.get(r.uid) ?? new Set();
			s.add(r.recurrenceId);
			moved.set(r.uid, s);
		}

	const out: IcsEvent[] = [];
	const push = (r: Raw, at: Date) => {
		const date = iso(at);
		if (date < from || date > to) return;
		const start = at.getHours() * 60 + at.getMinutes();
		const end = Math.min(24 * 60 - 1, start + r.minutes);
		out.push({
			uid: `${r.uid}@${date}`,
			title: r.summary,
			date,
			start: minToHM(start),
			end: minToHM(end)
		});
	};

	for (const r of raws) {
		if (!r.rrule || r.recurrenceId) {
			push(r, r.start);
			continue;
		}
		const freq = r.rrule.FREQ;
		const interval = Math.max(1, Number(r.rrule.INTERVAL) || 1);
		const count = Number(r.rrule.COUNT) || Infinity;
		const until = r.rrule.UNTIL ? parseStamp(r.rrule.UNTIL)?.at : null;
		const byday = (r.rrule.BYDAY ?? '')
			.split(',')
			.map((d) => DAY_CODES.indexOf(d.replace(/^[+-]?\d+/, '')))
			.filter((d) => d >= 0);
		const skip = new Set([...r.exdates, ...(moved.get(r.uid) ?? [])]);
		let n = 0;
		// Walk day by day (enough for daily, weekly and monthly-by-date), stopping at the window.
		const first = new Date(r.start);
		for (let k = 0; k < 800 && n < count; k++) {
			const at = new Date(first);
			at.setDate(first.getDate() + k);
			const date = iso(at);
			if (date > to || (until && at > until)) break;
			const days = Math.round((+new Date(date) - +new Date(iso(first))) / 86_400_000);
			let hit = false;
			if (freq === 'DAILY') hit = days % interval === 0;
			else if (freq === 'WEEKLY') {
				const week = Math.floor(days / 7);
				hit =
					week % interval === 0 &&
					(byday.length ? byday.includes(at.getDay()) : at.getDay() === first.getDay());
			} else if (freq === 'MONTHLY')
				hit =
					at.getDate() === first.getDate() &&
					((at.getFullYear() - first.getFullYear()) * 12 + at.getMonth() - first.getMonth()) %
						interval ===
						0;
			else if (freq === 'YEARLY')
				hit = at.getDate() === first.getDate() && at.getMonth() === first.getMonth();
			if (!hit) continue;
			n++;
			if (!skip.has(date)) push(r, at);
		}
		if (out.length > max) break;
	}
	return out.sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1)).slice(0, max);
}

// ── Out ─────────────────────────────────────────────────────

export interface FeedEvent {
	uid: string;
	title: string;
	date: ISODate;
	start: number;
	end: number;
	note?: string;
}

const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');
const pad = (n: number) => String(n).padStart(2, '0');

/** Floating local times: calendar apps show them at the same clock time. */
function stamp(date: ISODate, minute: number) {
	return `${date.replace(/-/g, '')}T${pad(Math.floor(minute / 60))}${pad(minute % 60)}00`;
}

/** Fold lines at 75 octets, as calendar apps expect. */
function fold(line: string): string {
	const out: string[] = [];
	let rest = line;
	while (rest.length > 74) {
		out.push(rest.slice(0, 74));
		rest = ` ${rest.slice(74)}`;
	}
	out.push(rest);
	return out.join('\r\n');
}

export function writeIcs(name: string, events: FeedEvent[], now = new Date()): string {
	const dtstamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Paceline//Plan//EN',
		'CALSCALE:GREGORIAN',
		'METHOD:PUBLISH',
		`X-WR-CALNAME:${esc(name)}`,
		'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
		'X-PUBLISHED-TTL:PT1H'
	];
	for (const e of events) {
		lines.push(
			'BEGIN:VEVENT',
			`UID:${esc(e.uid)}@paceline`,
			`DTSTAMP:${dtstamp}`,
			`DTSTART:${stamp(e.date, e.start)}`,
			`DTEND:${stamp(e.date, Math.max(e.start + 1, e.end))}`,
			`SUMMARY:${esc(e.title)}`,
			...(e.note ? [`DESCRIPTION:${esc(e.note)}`] : []),
			'END:VEVENT'
		);
	}
	lines.push('END:VCALENDAR');
	return lines.map(fold).join('\r\n') + '\r\n';
}

/** Sanity check for dates coming back from storage. */
export const isIsoDate = (s: unknown): s is ISODate =>
	typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
