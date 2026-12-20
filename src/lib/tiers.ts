/** Plans and what each unlocks. Shared by the server (limits) and the screens. */
export type Tier = 'free' | 'pro' | 'ultimate';

export interface TierInfo {
	id: Tier;
	label: string;
	projects: number;
	goals: number;
	themeLevel: 0 | 1 | 2;
	personal: boolean;
	customBoard: boolean;
	timeline: boolean;
	dataTools: boolean;
	/** AI smart to-dos per day (0: the built-in engine only). */
	aiDaily: number;
	/** Calendars you can import (ICS links). */
	calendars: number;
	/** Other Paceline users can send tasks to your inbox. */
	shareUsers: boolean;
	perks: string[];
}

export const TIERS: Record<Tier, TierInfo> = {
	free: {
		id: 'free',
		label: 'Free',
		projects: 5,
		goals: 3,
		themeLevel: 0,
		personal: false,
		customBoard: false,
		timeline: false,
		dataTools: false,
		aiDaily: 0,
		calendars: 1,
		shareUsers: false,
		perks: [
			'Smart to-do (built-in engine)',
			'Every planning method',
			'1 synced calendar + calendar feed',
			'Inbox share link',
			'5 projects, 3 goals'
		]
	},
	pro: {
		id: 'pro',
		label: 'Pro',
		projects: Infinity,
		goals: Infinity,
		themeLevel: 1,
		personal: true,
		customBoard: true,
		timeline: true,
		dataTools: false,
		aiDaily: 30,
		calendars: 5,
		shareUsers: true,
		perks: [
			'AI smart to-do (30 a day)',
			'5 synced calendars',
			'Tasks from other Paceline users',
			'Unlimited projects and goals',
			'Personal days, custom board, Timeline',
			'Eight themes'
		]
	},
	ultimate: {
		id: 'ultimate',
		label: 'Ultimate',
		projects: Infinity,
		goals: Infinity,
		themeLevel: 2,
		personal: true,
		customBoard: true,
		timeline: true,
		dataTools: true,
		aiDaily: 200,
		calendars: 20,
		shareUsers: true,
		perks: [
			'Everything in Pro',
			'AI smart to-do (200 a day)',
			'20 synced calendars',
			'Exclusive Gilt theme',
			'JSON export and import'
		]
	}
};

/** The plan in force now: a timed grant falls back to Free when it runs out. */
export function effectiveTier(u: { tier?: unknown; tierExpiresAt?: Date | string | null }): Tier {
	const t = TIERS[u.tier as Tier] ? (u.tier as Tier) : 'free';
	return u.tierExpiresAt && new Date(u.tierExpiresAt).getTime() <= Date.now() ? 'free' : t;
}

export const tierInfo = (t: unknown): TierInfo => TIERS[t as Tier] ?? TIERS.free;

/** What each plan includes, for the comparison table in onboarding, the guide and Settings. */
export const FEATURES: {
	group: string;
	name: string;
	free: string | boolean;
	pro: string | boolean;
	ultimate: string | boolean;
}[] = [
	{
		group: 'Planning',
		name: 'Auto-scheduler, drag to move, confirm blocks',
		free: true,
		pro: true,
		ultimate: true
	},
	{
		group: 'Planning',
		name: 'Planning methods: Must-dos, Ivy Lee, 1-3-5, Eat the Frog',
		free: true,
		pro: true,
		ultimate: true
	},
	{
		group: 'Planning',
		name: 'Eisenhower Matrix and weekly review',
		free: true,
		pro: true,
		ultimate: true
	},
	{ group: 'Planning', name: 'Personal days and tasks', free: false, pro: true, ultimate: true },
	{
		group: 'Smart to-do',
		name: 'Built-in engine: time, category, labels, due date',
		free: true,
		pro: true,
		ultimate: true
	},
	{
		group: 'Smart to-do',
		name: 'AI suggestions with Claude, incl. sub-tasks',
		free: false,
		pro: '30 a day',
		ultimate: '200 a day'
	},
	{
		group: 'Sync and sharing',
		name: 'Calendar feed for Google, Apple and Outlook',
		free: true,
		pro: true,
		ultimate: true
	},
	{
		group: 'Sync and sharing',
		name: 'Calendars synced in (busy time)',
		free: '1',
		pro: '5',
		ultimate: '20'
	},
	{
		group: 'Sync and sharing',
		name: 'Inbox share link: anyone can send you a to-do',
		free: true,
		pro: true,
		ultimate: true
	},
	{
		group: 'Sync and sharing',
		name: 'Other Paceline users can send to your inbox',
		free: false,
		pro: true,
		ultimate: true
	},
	{
		group: 'Workspace',
		name: 'Projects and goals',
		free: '5 and 3',
		pro: 'Unlimited',
		ultimate: 'Unlimited'
	},
	{
		group: 'Workspace',
		name: 'Custom board columns and labels, Timeline',
		free: false,
		pro: true,
		ultimate: true
	},
	{ group: 'Workspace', name: 'Themes', free: '2', pro: '8', ultimate: '9' },
	{ group: 'Workspace', name: 'JSON export and import', free: false, pro: false, ultimate: true }
];
