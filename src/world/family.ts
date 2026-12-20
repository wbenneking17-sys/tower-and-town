import type { Rng } from '../core/rng';
import type { Moment } from './events';
import { JOB_IDS } from './jobs';
import type { JobId } from './jobs';
import { ADULT_YEARS, DAYS_PER_YEAR, TRAITS, isAdult, years } from './people';
import type { Gender, Person, Personality } from './people';

/** The tower sends children at this age. */
export const CHILD_START_YEARS = 10;
/** A child gains a year every this many days, so they come of age about 60 days after arriving. */
export const CHILD_YEAR_DAYS = 10;
/** Days a couple waits after a child before the tower may send another. */
export const CHILD_WAIT_DAYS = 30;
export const MAX_CHILDREN = 4;
/** Both parents must be younger than this. */
export const PARENT_MAX_YEARS = 50;
/** Couples this low in mood don't ask for a child. */
export const PARENT_MIN_MOOD = 35;
/** Nightly chance a couple is sent a child when the town has room, and when it is full. */
export const CHILD_CHANCE_ROOM = 0.06;
export const CHILD_CHANCE_FULL = 0.01;

/** How many people the town's houses hold. More go up with each level. */
export function homeRoom(level: number): number {
  return 8 + 5 * Math.max(1, level);
}

const CHILD_NAMES: Record<Gender, string[]> = {
  f: ['Wren', 'Elsie', 'Linnet', 'Bryony', 'Mabli', 'Tansy', 'Ottilie', 'Fern', 'Isolde', 'Clem', 'Hazel', 'Rue'],
  m: ['Alder', 'Tobin', 'Huw', 'Rook', 'Perrin', 'Cass', 'Ned', 'Jory', 'Emrys', 'Kit', 'Ash', 'Wat'],
};

const CHILD_WISHES = [
  'wants to see the top of the tower one day',
  'wants a dog of their own',
  'wants to be allowed to stay up for the night watch',
  'wants to learn to swim the ford without help',
  'wants to be as strong as the heroes',
  'wants their parents to stop worrying so much',
];

const CHILD_SECRETS = [
  'keeps a jar of shiny pebbles under their bed',
  'sneaks to the palisade at night to watch the guards',
  'still remembers a bright light, and nothing before it',
  'has named every eel in the weir',
  'practises sword swings with a stick behind the inn',
  'is scared of the dark but tells no one',
];

const GROWN_WISHES = [
  'wants to prove they are no longer a child',
  'wants to find work they are good at',
  'wants to make their parents proud',
  'wants to see what lies past the downs',
];

export function isChild(p: Person): boolean {
  return !isAdult(p);
}

export function spouseOf(p: Person): string | null {
  const e = Object.entries(p.bonds).find(([, k]) => k === 'spouse');
  return e ? e[0] : null;
}

export function childrenOf(people: Person[], id: string): Person[] {
  return people.filter((c) => c.parents?.includes(id));
}

/** How many days of age a person gains in one day: children grow up fast. */
export function ageStep(p: Person): number {
  return isAdult(p) ? 1 : DAYS_PER_YEAR / CHILD_YEAR_DAYS;
}

/** Married couples who could be sent a child tonight. */
export function eligibleCouples(people: Person[], day: number): Array<[Person, Person]> {
  const living = people.filter((p) => !p.gone);
  const byId = new Map(living.map((p) => [p.id, p]));
  const out: Array<[Person, Person]> = [];
  for (const a of living) {
    const sid = spouseOf(a);
    const b = sid ? byId.get(sid) : undefined;
    if (!b || a.id > b.id || a.gender === b.gender) continue;
    if (!isAdult(a) || !isAdult(b) || years(a) >= PARENT_MAX_YEARS || years(b) >= PARENT_MAX_YEARS) continue;
    // The player's own mood isn't tracked like the townsfolk's.
    if ((!a.isPlayer && a.mood < PARENT_MIN_MOOD) || (!b.isPlayer && b.mood < PARENT_MIN_MOOD)) continue;
    const last = Math.max(a.lastChildDay ?? -Infinity, b.lastChildDay ?? -Infinity);
    if (day - last < CHILD_WAIT_DAYS) continue;
    const kids = people.filter((c) => c.parents?.includes(a.id) && c.parents?.includes(b.id));
    if (kids.length >= MAX_CHILDREN) continue;
    out.push([a, b]);
  }
  return out;
}

const surname = (p: Person) => p.name.split(' ').slice(1).join(' ') || p.name;
const round2 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;

/** A child for a couple: personality blended from both parents, job talents leaning toward theirs. */
export function makeChild(rng: Rng, a: Person, b: Person, day: number, taken: Set<string>): Person {
  const gender: Gender = rng.chance(0.5) ? 'f' : 'm';
  const usedFirst = new Set([...taken].map((n) => n.split(' ')[0]));
  const names = CHILD_NAMES[gender].filter((n) => !usedFirst.has(n));
  const name = `${rng.pick(names.length ? names : CHILD_NAMES[gender])} ${surname(rng.chance(0.5) ? a : b)}`;
  const personality = {} as Personality;
  for (const t of TRAITS) personality[t] = round2((a.personality[t] + b.personality[t]) / 2 + (rng.next() - 0.5) * 0.4);
  const proficiency = {} as Record<JobId, number>;
  for (const j of JOB_IDS) {
    const inherited = (a.proficiency[j] + b.proficiency[j]) / 2;
    proficiency[j] = round2(inherited * 0.6 + (0.1 + rng.next() * 0.6) * 0.4);
  }
  let id = `child-${day}-${rng.int(0, 99999)}`;
  while (taken.has(id)) id = `child-${day}-${rng.int(0, 99999)}`;
  return {
    id, name, gender, age: CHILD_START_YEARS * DAYS_PER_YEAR, role: 'townsfolk', job: null, workplace: null,
    personality, proficiency, coins: 0, mood: 70, ageLimit: 0,
    feelings: { [a.id]: 70, [b.id]: 70 }, bonds: {}, outOfWorkDays: 0, assignment: 'rest', isPlayer: false,
    wish: rng.pick(CHILD_WISHES), secret: rng.pick(CHILD_SECRETS), lastTalkDay: -1, parents: [a.id, b.id],
  };
}

export interface FamilyContext {
  day: number;
  time: number;
  rng: Rng;
  people: Person[];
  townLevel: number;
  townName: string;
  playerId: string;
}

export interface FamilyNight {
  born: Person[];
  notices: string[];
  moments: Moment[];
}

const first = (p: Person) => p.name.split(' ')[0];

/** Each night: the tower may send children to married couples, and orphans are taken in. */
export function familyNight(c: FamilyContext): FamilyNight {
  const out: FamilyNight = { born: [], notices: [], moments: [] };
  const living = () => c.people.filter((p) => !p.gone);
  const hasRoom = living().length < homeRoom(c.townLevel);
  for (const [a, b] of eligibleCouples(c.people, c.day)) {
    if (c.townLevel <= 0) break;
    if (!c.rng.chance(hasRoom ? CHILD_CHANCE_ROOM : CHILD_CHANCE_FULL)) continue;
    const taken = new Set(c.people.flatMap((p) => [p.id, p.name]));
    const kid = makeChild(c.rng, a, b, c.day, taken);
    for (const o of living()) {
      if (o === a || o === b) continue;
      o.feelings[kid.id] = Math.round(o.personality.warmth * 20);
      kid.feelings[o.id] = Math.round(10 + kid.personality.warmth * 15);
    }
    // Brothers and sisters start fond of each other.
    for (const s of childrenOf(c.people, a.id).filter((s) => !s.gone && s.parents?.includes(b.id))) {
      s.feelings[kid.id] = 50;
      kid.feelings[s.id] = 50;
    }
    a.feelings[kid.id] = 80;
    b.feelings[kid.id] = 80;
    a.lastChildDay = c.day;
    b.lastChildDay = c.day;
    a.mood = Math.min(100, a.mood + 15);
    b.mood = Math.min(100, b.mood + 15);
    c.people.push(kid);
    out.born.push(kid);
    const word = kid.gender === 'f' ? 'girl' : 'boy';
    const yours = a.id === c.playerId || b.id === c.playerId;
    const spouse = a.id === c.playerId ? b : a;
    const text = yours
      ? `In the night the tower flares, and in the morning a ${word} of ten is waiting at your door. ${first(kid)} is yours and ${first(spouse)}'s now.`
      : `In the night the tower flares, and in the morning a ${word} of ten is waiting at ${first(a)} and ${first(b)}'s door. They name ${kid.gender === 'f' ? 'her' : 'him'} ${first(kid)}.`;
    out.notices.push(text);
    out.moments.push({ day: c.day, time: c.time, text: `The tower sent ${kid.name} to ${first(a)} and ${first(b)}.`, who: [kid.id, a.id, b.id], big: true,
      facts: [{ who: kid.id, text: `Child of ${a.name} and ${b.name}.` }, { who: a.id, text: `Parent of ${kid.name}.` }, { who: b.id, text: `Parent of ${kid.name}.` }] });
  }
  // A child with no parents left is taken in by a married couple, the warmest first.
  for (const kid of living().filter((p) => isChild(p) && p.parents)) {
    const carers = kid.guardians ?? kid.parents!;
    if (carers.some((id) => c.people.find((p) => p.id === id && !p.gone))) continue;
    const couples = living().filter((p) => isAdult(p) && spouseOf(p) && p.id < spouseOf(p)!)
      .map((p) => [p, c.people.find((q) => q.id === spouseOf(p))!] as [Person, Person])
      .filter(([, q]) => q && !q.gone)
      .sort((x, y) => (y[0].personality.warmth + y[1].personality.warmth) - (x[0].personality.warmth + x[1].personality.warmth));
    const pick = couples[0];
    const firstLoss = kid.guardians?.length !== 0;
    if (firstLoss) kid.mood = Math.max(0, kid.mood - 20);
    if (!pick) {
      if (firstLoss) {
        kid.guardians = [];
        out.notices.push(`${kid.name} has no one left at home. The whole town takes turns feeding ${kid.gender === 'f' ? 'her' : 'him'}.`);
      }
      continue;
    }
    kid.guardians = [pick[0].id, pick[1].id];
    for (const g of pick) { g.feelings[kid.id] = Math.max(g.feelings[kid.id] ?? 0, 50); kid.feelings[g.id] = Math.max(kid.feelings[g.id] ?? 0, 40); }
    out.notices.push(`${first(pick[0])} and ${first(pick[1])} take ${kid.name} into their home.`);
    out.moments.push({ day: c.day, time: c.time, text: `${first(pick[0])} and ${first(pick[1])} take in ${kid.name}.`, who: [kid.id, pick[0].id, pick[1].id], big: true,
      facts: [{ who: kid.id, text: `Taken in by ${pick[0].name} and ${pick[1].name}.` }] });
  }
  return out;
}

/** A child turns 16: they get a grown-up's wish, and can work, court and be made a hero. */
export function comeOfAge(rng: Rng, p: Person): string {
  p.wish = rng.pick(GROWN_WISHES);
  p.guardians = undefined;
  return `${p.name} turns ${ADULT_YEARS} today and is counted among the grown folk of the town.`;
}

/** Parents are cheered a little by each child at home. */
export function familyMood(people: Person[], p: Person): number {
  const kids = people.filter((c) => !c.gone && isChild(c) && (c.parents?.includes(p.id) || c.guardians?.includes(p.id)));
  return Math.min(2, kids.length);
}

/** Plain words for a person's family, for their panel. */
export function familyLine(people: Person[], p: Person): string | null {
  const name = (id: string) => people.find((q) => q.id === id);
  const bits: string[] = [];
  const kids = childrenOf(people, p.id).filter((c) => !c.gone);
  if (kids.length) bits.push(`${kids.length === 1 ? 'Child' : 'Children'}: ${kids.map((k) => `${first(k)} (${years(k)})`).join(', ')}.`);
  const fostered = people.filter((c) => !c.gone && c.guardians?.includes(p.id));
  if (fostered.length) bits.push(`Looking after ${fostered.map(first).join(', ')}.`);
  if (p.parents) {
    const ps = p.parents.map(name).filter((q): q is Person => !!q);
    bits.push(`${isChild(p) ? 'Child' : 'Grown child'} of ${ps.map((q) => (q.gone === 'left' ? `${q.name} (left town)` : q.gone ? `the late ${q.name}` : q.name)).join(' and ')}.`);
  }
  if (p.guardians?.length) {
    const gs = p.guardians.map(name).filter((q): q is Person => !!q);
    bits.push(`Lives with ${gs.map((q) => q.name).join(' and ')}.`);
  }
  return bits.length ? bits.join(' ') : null;
}
