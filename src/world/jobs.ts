/** Every job a person can hold. Only "hero" needs no building. */
export const JOBS = {
  hero: { name: 'Hero', wage: 0 },
  innkeeper: { name: 'Innkeeper', wage: 6 },
  innStaff: { name: 'Inn staff', wage: 3 },
  cook: { name: 'Cook', wage: 4 },
  stablehand: { name: 'Stablehand', wage: 3 },
  weirKeeper: { name: 'Weir keeper', wage: 5 },
  netMender: { name: 'Net mender', wage: 3 },
  smoker: { name: 'Smoker', wage: 4 },
  flaxFarmer: { name: 'Flax farmer', wage: 4 },
  fieldBoss: { name: 'Field boss', wage: 5 },
  guard: { name: 'Guard', wage: 5 },
  trainer: { name: 'Trainer', wage: 5 },
  captain: { name: 'Captain of the guard', wage: 7 },
  mayor: { name: 'Mayor', wage: 8 },
  clerk: { name: 'Clerk', wage: 4 },
  steward: { name: 'Steward', wage: 5 },
  stallkeeper: { name: 'Stallkeeper', wage: 4 },
  retter: { name: 'Retter', wage: 3 },
  ferryman: { name: 'Ferryman', wage: 4 },
  herbalist: { name: 'Herbalist', wage: 4 },
  miller: { name: 'Miller', wage: 5 },
  weaver: { name: 'Weaver', wage: 5 },
  quarrier: { name: 'Quarrier', wage: 4 },
  goatherd: { name: 'Goatherd', wage: 3 },
  beekeeper: { name: 'Beekeeper', wage: 4 },
  smith: { name: 'Smith', wage: 6 },
  armorer: { name: 'Armorer', wage: 6 },
  attendant: { name: 'Bath attendant', wage: 3 },
  librarian: { name: 'Librarian', wage: 4 },
  alchemist: { name: 'Alchemist', wage: 6 },
  researcher: { name: 'Magic researcher', wage: 6 },
} as const;

export type JobId = keyof typeof JOBS;
export const JOB_IDS = Object.keys(JOBS) as JobId[];

export function jobName(id: JobId | null): string {
  return id ? JOBS[id].name : 'Out of work';
}

/** "a guard", "an innkeeper": the job in lower case with its article. */
export function aJob(id: JobId): string {
  const n = JOBS[id].name.toLowerCase();
  return `${/^[aeiou]/.test(n) ? 'an' : 'a'} ${n}`;
}
