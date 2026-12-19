import type { Rng } from '../core/rng';
import { jobName } from './jobs';
import { adjustMutual, feeling, isAdult, jobFit, partnerOf } from './people';
import type { Person } from './people';

export interface Moment {
  day: number;
  /** Minutes after midnight. */
  time: number;
  text: string;
  who: string[];
  /** Journal facts learned if the player saw it. */
  facts?: Array<{ who: string; text: string }>;
  big?: boolean;
}

export interface MomentContext {
  day: number;
  time: number;
  rng: Rng;
  people: Person[];
  /** Is the player in town to see it? */
  playerPresent: boolean;
}

const first = (p: Person) => p.name.split(' ')[0];

type Template = (c: MomentContext, locals: Person[]) => Moment | null;

const TEMPLATES: Template[] = [
  // Rivals bicker.
  (c, ps) => {
    const pairs: Array<[Person, Person]> = [];
    for (const a of ps) for (const b of ps) if (a.id < b.id && feeling(a, b.id) + feeling(b, a.id) <= -30) pairs.push([a, b]);
    if (!pairs.length) return null;
    const [a, b] = c.rng.pick(pairs);
    adjustMutual(a, b, -3);
    a.mood -= 3; b.mood -= 3;
    const topic = c.rng.pick(['who should fix the palisade', 'the price of a meal', 'what the old mayor would have done', 'whose turn it is to haul water']);
    return { day: c.day, time: c.time, text: `${first(a)} and ${first(b)} argue loudly about ${topic}.`, who: [a.id, b.id], facts: [{ who: a.id, text: `Argues with ${b.name}.` }, { who: b.id, text: `Argues with ${a.name}.` }] };
  },
  // Someone struggles at work.
  (c, ps) => {
    const strugglers = ps.filter((p) => jobFit(p) === 'struggling');
    if (!strugglers.length) return null;
    const p = c.rng.pick(strugglers);
    p.mood -= 2;
    return { day: c.day, time: c.time, text: `${first(p)} fumbles at work again, and mutters about it all afternoon.`, who: [p.id], facts: [{ who: p.id, text: `Struggles as ${jobName(p.job).toLowerCase()}.` }] };
  },
  // A natural at work.
  (c, ps) => {
    const naturals = ps.filter((p) => jobFit(p) === 'natural' && p.job !== 'hero');
    if (!naturals.length) return null;
    const p = c.rng.pick(naturals);
    p.mood += 2;
    return { day: c.day, time: c.time, text: `${first(p)} makes the work look effortless today.`, who: [p.id], facts: [{ who: p.id, text: `A natural as ${jobName(p.job).toLowerCase()}.` }] };
  },
  // Friends share a moment.
  (c, ps) => {
    const pairs: Array<[Person, Person]> = [];
    for (const a of ps) for (const b of ps) if (a.id < b.id && feeling(a, b.id) >= 15 && feeling(b, a.id) >= 15 && !a.bonds[b.id]) pairs.push([a, b]);
    if (!pairs.length) return null;
    const [a, b] = c.rng.pick(pairs);
    adjustMutual(a, b, 3);
    a.mood += 2; b.mood += 2;
    return { day: c.day, time: c.time, text: `${first(a)} and ${first(b)} share a laugh over supper.`, who: [a.id, b.id], facts: [{ who: a.id, text: `Friendly with ${b.name}.` }] };
  },
  // Courtship moves along, and may end in a proposal.
  (c, ps) => {
    const couples: Array<[Person, Person]> = [];
    for (const a of ps) for (const b of ps) if (a.id < b.id && (a.bonds[b.id] === 'courting' || a.bonds[b.id] === 'engaged')) couples.push([a, b]);
    if (!couples.length) return null;
    const [a, b] = c.rng.pick(couples);
    adjustMutual(a, b, 4);
    const avg = (feeling(a, b.id) + feeling(b, a.id)) / 2;
    if (a.bonds[b.id] === 'courting' && avg >= 75) {
      a.bonds[b.id] = 'engaged';
      b.bonds[a.id] = 'engaged';
      return { day: c.day, time: c.time, text: `${first(a)} asks ${first(b)} to marry. The answer is yes, and the inn erupts.`, who: [a.id, b.id], big: true, facts: [{ who: a.id, text: `Engaged to ${b.name}.` }, { who: b.id, text: `Engaged to ${a.name}.` }] };
    }
    if (a.bonds[b.id] === 'engaged' && avg >= 85) {
      a.bonds[b.id] = 'spouse';
      b.bonds[a.id] = 'spouse';
      for (const p of c.people) if (!p.gone) p.mood += 6;
      return { day: c.day, time: c.time, text: `${first(a)} and ${first(b)} marry by the fountain. Everyone comes.`, who: [a.id, b.id], big: true, facts: [{ who: a.id, text: `Married to ${b.name}.` }] };
    }
    return { day: c.day, time: c.time, text: c.rng.pick([`${first(a)} walks ${first(b)} home the long way.`, `${first(a)} brings ${first(b)} flax flowers.`, `${first(a)} and ${first(b)} sit together by the ford at dusk.`]), who: [a.id, b.id], facts: [{ who: a.id, text: `Courting ${b.name}.` }] };
  },
  // Out of work.
  (c, ps) => {
    const idle = ps.filter((p) => p.role === 'townsfolk' && !p.job && isAdult(p));
    if (!idle.length) return null;
    const p = c.rng.pick(idle);
    return { day: c.day, time: c.time, text: `${first(p)} goes door to door asking for work. There is none.`, who: [p.id], facts: [{ who: p.id, text: 'Out of work and looking.' }] };
  },
  // Someone's wish shows.
  (c, ps) => {
    const p = c.rng.pick(ps);
    if (!p || p.isPlayer || !c.rng.chance(0.35)) return null;
    return { day: c.day, time: c.time, text: `You catch a glimpse of ${first(p)}'s private life: they ${p.secret}.`, who: [p.id], facts: [{ who: p.id, text: `Noticed: ${p.secret}.` }] };
  },
  // Single adults may start courting.
  (c, ps) => {
    const pairs: Array<[Person, Person]> = [];
    for (const a of ps) for (const b of ps) {
      if (a.id < b.id && a.gender !== b.gender && isAdult(a) && isAdult(b) && !partnerOf(a) && !partnerOf(b)
        && feeling(a, b.id) >= 45 && feeling(b, a.id) >= 45 && !a.isPlayer && !b.isPlayer) pairs.push([a, b]);
    }
    if (!pairs.length) return null;
    const [a, b] = c.rng.pick(pairs);
    a.bonds[b.id] = 'courting';
    b.bonds[a.id] = 'courting';
    return { day: c.day, time: c.time, text: `${first(a)} and ${first(b)} have started stepping out together.`, who: [a.id, b.id], big: true, facts: [{ who: a.id, text: `Courting ${b.name}.` }] };
  },
];

/** Rolls at most one small moment for a block of the day. */
export function rollMoment(c: MomentContext): Moment | null {
  const locals = c.people.filter((p) => !p.gone && !p.isPlayer);
  if (!locals.length || !c.rng.chance(0.75)) return null;
  for (let tries = 0; tries < 4; tries++) {
    const m = c.rng.pick(TEMPLATES)(c, locals);
    if (m) {
      for (const p of locals) p.mood = Math.max(0, Math.min(100, p.mood));
      return m;
    }
  }
  return null;
}
