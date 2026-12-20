import type { Rng } from '../core/rng';
import { aJob, jobName } from './jobs';
import { feeling, feelingWord, isAdult, jobFit, moodWord } from './people';
import type { Person } from './people';

export interface TalkResult {
  lines: string[];
  /** New things the player learned, for the journal. */
  facts: string[];
}

function greeting(p: Person, toPlayer: number): string {
  const t = p.personality;
  if (toPlayer < -20) return '"What do you want?"';
  if (t.warmth > 0.7) return toPlayer > 40 ? '"There you are! Sit, sit."' : '"Morning, friend."';
  if (t.pride > 0.75) return '"Hm. You again."';
  if (t.courage < 0.4 && t.warmth < 0.6) return '"Oh, hello. I didn\'t see you there."';
  if (t.courage > 0.85) return '"Hey! Back from the tower already?"';
  return '"Hello."';
}

function moodLine(p: Person): string {
  const w = moodWord(p.mood);
  if (!isAdult(p)) return w === 'cheerful' || w === 'content' ? `They grin up at you, full of questions about the tower.` : `They scuff at the dirt, looking ${w}.`;
  if (p.job === null && p.role === 'townsfolk') return `"No work since the slip. A body goes stale doing nothing." They seem ${w}.`;
  if (w === 'cheerful') return `They're in good spirits today.`;
  if (w === 'miserable' || w === 'low') return `They look ${w}. "It's been a hard few days."`;
  return `They seem ${w}.`;
}

function jobLine(p: Person): { line: string; fact?: string } | null {
  const fit = jobFit(p);
  if (!fit || p.job === 'hero') return null;
  const job = jobName(p.job).toLowerCase();
  if (fit === 'natural') return { line: `"Honestly? Being ${job} feels like breathing."`, fact: `Seems a natural as ${job}.` };
  if (fit === 'struggling') return { line: `"Don't tell anyone, but I'm hopeless as ${job}. I keep at it because someone has to."`, fact: `Struggles as ${job}.` };
  return { line: `"Work's work. I manage."` };
}

/** Talk about someone else: gossipy, warm or curious people share more. */
function gossipLine(p: Person, people: Person[], rng: Rng): { line: string; fact?: string } | null {
  const chatty = p.personality.warmth * 0.5 + p.personality.curiosity * 0.5;
  if (!rng.chance(0.25 + chatty * 0.5)) return null;
  const others = people.filter((o) => o.id !== p.id && !o.isPlayer && !o.gone);
  const strong = others.filter((o) => Math.abs(feeling(p, o.id)) >= 25);
  const pickFrom = strong.length ? strong : others;
  if (!pickFrom.length) return null;
  const o = rng.pick(pickFrom);
  const f = feeling(p, o.id);
  const first = o.name.split(' ')[0];
  if (p.bonds[o.id] === 'spouse') return { line: `They mention ${first} with a soft smile.`, fact: `Married to ${o.name}.` };
  if (p.bonds[o.id] === 'courting') return { line: `They go a little pink when ${first} comes up.`, fact: `Sweet on ${o.name}.` };
  if (f >= 40) return { line: `"${first}? Best of us, if you ask me."`, fact: `${feelingWord(f)[0].toUpperCase()}${feelingWord(f).slice(1)} ${o.name}.` };
  if (f <= -15) return { line: `"${first}." A sour look. "We don't see eye to eye."`, fact: `Doesn't get along with ${o.name}.` };
  return { line: `"${first} keeps to themselves mostly."` };
}

export function talk(p: Person, player: Person, people: Person[], rng: Rng): TalkResult {
  const toPlayer = feeling(p, player.id);
  const lines = [greeting(p, toPlayer), moodLine(p)];
  const facts: string[] = [];
  const job = jobLine(p);
  if (job && rng.chance(0.6)) {
    lines.push(job.line);
    if (job.fact) facts.push(job.fact);
  }
  const g = gossipLine(p, people, rng);
  if (g) {
    lines.push(g.line);
    if (g.fact) facts.push(g.fact);
  }
  if (toPlayer >= 10 && rng.chance(0.5)) {
    lines.push(`They admit they ${p.wish}.`);
    facts.push(`Wants: ${p.wish.replace(/^wants /, '')}.`);
  }
  if (toPlayer >= 50 && rng.chance(0.35)) {
    lines.push(`Quietly, they tell you something few know: they ${p.secret}.`);
    facts.push(`Confided: ${p.secret}.`);
  }
  return { lines, facts };
}

/** What helping someone at work for an hour reveals. */
export function helpReveal(p: Person): { lines: string[]; facts: string[] } {
  const fit = jobFit(p);
  const job = jobName(p.job).toLowerCase();
  const lines = [`You spend an hour working beside ${p.name.split(' ')[0]}.`];
  const facts: string[] = [];
  if (fit === 'natural') { lines.push('They make it look easy.'); facts.push(`A natural as ${job} (seen at work).`); }
  if (fit === 'capable') { lines.push('They work steadily and well enough.'); facts.push(`Capable as ${job} (seen at work).`); }
  if (fit === 'struggling') { lines.push('They fumble often and get flustered.'); facts.push(`Struggling as ${job} (seen at work).`); }
  // Their best hidden aptitude leaks out as a preference.
  const best = (Object.entries(p.proficiency) as Array<[keyof typeof p.proficiency, number]>)
    .filter(([j]) => j !== p.job && j !== 'hero' && j !== 'mayor')
    .sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] >= 0.7) {
    lines.push(`While you work, they talk about how much they'd love to try being ${aJob(best[0])}.`);
    facts.push(`Would love to be ${aJob(best[0])}.`);
  }
  return { lines, facts };
}
