import type { Hero } from '../core/hero';
import type { Rng } from '../core/rng';
import { JOB_IDS } from './jobs';
import type { JobId } from './jobs';

export const TRAITS = ['warmth', 'courage', 'greed', 'curiosity', 'pride', 'diligence'] as const;
export type Trait = (typeof TRAITS)[number];
export type Personality = Record<Trait, number>;

export type Role = 'townsfolk' | 'hero' | 'bygone';
export type Gender = 'm' | 'f';
export type Assignment = 'climb' | 'rest' | 'guard';
export type BondKind = 'courting' | 'engaged' | 'spouse';

export const DAYS_PER_YEAR = 365;

export interface Person {
  id: string;
  name: string;
  gender: Gender;
  /** Age in days. */
  age: number;
  role: Role;
  job: JobId | null;
  /** Building the job belongs to (instance index key: the building's def id). */
  workplace: string | null;
  personality: Personality;
  /** Hidden from everyone: how good this person would be at each job, 0..1. */
  proficiency: Record<JobId, number>;
  coins: number;
  /** 0..100. */
  mood: number;
  /** For heroes and bygone heroes. */
  hero?: Hero;
  /** 0..1: what a hero has picked up climbing beside stronger heroes. A small edge in the tower. */
  training?: number;
  /** Heroes are born with a hidden age (in years) they will tend to retire around. */
  ageLimit: number;
  /** How this person feels about everyone else, -100..100. */
  feelings: Record<string, number>;
  bonds: Record<string, BondKind>;
  outOfWorkDays: number;
  assignment: Assignment;
  isPlayer: boolean;
  /** A short line about what they want, used in talk. */
  wish: string;
  /** Hidden detail that small moments can reveal. */
  secret: string;
  /** The day they last chatted with the player (talk only builds feelings once a day). */
  lastTalkDay: number;
  /** Has left town or faded away. */
  gone?: 'left' | 'faded' | 'fell' | 'killed';
  /** Days left off work after being hurt in a night attack. */
  injuredDays?: number;
  /** The player set this hero's assignment (NPC heroes then won't pick guard duty on their own). */
  assignmentSet?: boolean;
  /** The town they live in, when it isn't the first one. */
  townId?: string;
  /** The married couple the tower sent this child to. */
  parents?: string[];
  /** The couple who took this child in after both parents were lost. */
  guardians?: string[];
  /** The day the tower last sent this person's family a child. */
  lastChildDay?: number;
}

export function years(p: Person): number {
  return Math.floor(p.age / DAYS_PER_YEAR);
}

/** The age children come of age: they can work, court, and be made heroes. */
export const ADULT_YEARS = 16;

export function isAdult(p: Person): boolean {
  return years(p) >= ADULT_YEARS;
}

export function randomPersonality(rng: Rng): Personality {
  const out = {} as Personality;
  for (const t of TRAITS) out[t] = Math.round(rng.next() * 100) / 100;
  return out;
}

/** Hidden job aptitudes: random, with authored overrides for a person's hooks. */
export function rollProficiency(rng: Rng, overrides: Partial<Record<JobId, number>> = {}): Record<JobId, number> {
  const out = {} as Record<JobId, number>;
  for (const j of JOB_IDS) out[j] = Math.round((0.1 + rng.next() * 0.6) * 100) / 100;
  return { ...out, ...overrides };
}

export function feeling(p: Person, otherId: string): number {
  return p.feelings[otherId] ?? 0;
}

export function adjustFeeling(p: Person, otherId: string, delta: number): void {
  p.feelings[otherId] = Math.max(-100, Math.min(100, Math.round(feeling(p, otherId) + delta)));
}

/** Changes how two people feel about each other at once. */
export function adjustMutual(a: Person, b: Person, delta: number): void {
  adjustFeeling(a, b.id, delta);
  adjustFeeling(b, a.id, delta);
}

export function partnerOf(p: Person): string | null {
  const e = Object.entries(p.bonds).find(([, k]) => k === 'spouse' || k === 'engaged' || k === 'courting');
  return e ? e[0] : null;
}

/** A plain-words read of how well someone does their job, from their hidden proficiency. */
export function jobFit(p: Person): 'natural' | 'capable' | 'struggling' | null {
  if (!p.job) return null;
  const v = p.proficiency[p.job];
  if (v >= 0.7) return 'natural';
  if (v >= 0.4) return 'capable';
  return 'struggling';
}

export function feelingWord(v: number): string {
  if (v >= 70) return 'adores';
  if (v >= 40) return 'is fond of';
  if (v >= 15) return 'likes';
  if (v > -15) return 'is neutral toward';
  if (v > -40) return 'is wary of';
  return 'dislikes';
}

export function moodWord(m: number): string {
  if (m >= 75) return 'cheerful';
  if (m >= 55) return 'content';
  if (m >= 35) return 'tired';
  if (m >= 20) return 'low';
  return 'miserable';
}

/** The trait that most defines someone, for flavor. */
export function topTrait(p: Person): Trait {
  return TRAITS.reduce((best, t) => (p.personality[t] > p.personality[best] ? t : best), TRAITS[0]);
}
