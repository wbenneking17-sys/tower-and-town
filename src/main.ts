import Phaser from 'phaser';
import type { AbilityDef, Hero } from './core/hero';
import { CLASSES, MAX_POTIONS, bagLimit, canEquip, equip, hasCurse, heroLevel, setCount, totalStats, unequip, discard } from './core/hero';
import { RARITY_LABEL, SETS, describeCurseGoal, describeEffect, describePenalty, describeTweak, isLocked, rarityOf } from './core/items';
import { uniqueDef } from './core/uniques';
import { Battle, PLATE_TURNS } from './core/battle';
import { HEIGHT, WIDTH, bandOf, difficultyFeel, enemyStats, mitigate } from './core/battle';
import { smartTurn } from './core/autoplay';
import type { Item } from './core/types';
import { INVENTORY_SLOTS, SLOTS, SLOT_LABELS } from './core/types';
import { BattleScene, VIEW_H, VIEW_W, snapshot } from './game/BattleScene';
import { TownScene } from './game/TownScene';
import { audioFrame, mountSoundControls, sfx } from './audio';
import { ageBoost, buildingDef, fanciness, jobSlots } from './world/buildings';
import { jobName } from './world/jobs';
import type { JobId } from './world/jobs';
import { familyLine } from './world/family';
import { feeling, feelingWord, isAdult, moodWord, partnerOf, years } from './world/people';
import type { Assignment, Gender, Person } from './world/people';
import { BESTIARY, CHEST_SLOTS, TOWER_STAGES, WAVE_LEVEL, towerFloor, towerStage, pushRadius, DINNER, MEALS, SOAK_PRICE, SPAR_PRICE, TOWER_CLOSES, World, heroesNeeded, levelThreshold, upkeep, RISK_LABEL, riskStyle } from './world/world';
import type { MealId, OutTown } from './world/world';
import type { Land } from './world/region';

const side = document.getElementById('side')!;
const screen = document.getElementById('screen')!;
const tooltip = document.getElementById('tooltip')!;
mountSoundControls(document.getElementById('stage')!);

const SAVE_KEY = 'tower-and-town-save-v2';

let world: World | null = loadWorld();
let selected: { kind: 'person' | 'building'; id: string } | null = null;
let dialogue: string[] = [];
let learned: string[] = [];
let message = '';
let selectedAbility: AbilityDef | null = null;
let selectedIds = new Set<string>();
let bagOpen = false;
let overlay: 'gear' | 'journal' | 'report' | 'map' | null = null;
/** The place picked on the world map. */
let mapPick: { x: number; y: number } | null = null;
let confirmNewGame = false;
/** A cursed item the player has been warned about once; equipping it again puts it on. */
let cursedWarned: string | null = null;
let tripSummary: string[] = [];

// ---------- saving ----------

/** Saves the world. Mid-climb too: a reload picks the fight up exactly where it was. */
function saveWorld(): void {
  if (!world) return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(world.toSave()));
  } catch {
    // Storage can be unavailable (private mode, sandboxed pages). The game still plays.
  }
}

function loadWorld(): World | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    return World.fromSave(JSON.parse(raw));
  } catch {
    return null;
  }
}

function clearSave(): void {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
}

// ---------- Phaser ----------

const battleScene = new BattleScene();
const townScene = new TownScene();
let scenesReady = false;
new Phaser.Game({
  type: Phaser.AUTO,
  width: VIEW_W,
  height: VIEW_H,
  parent: 'game',
  backgroundColor: '#15171c',
  // All sound comes from src/audio; Phaser doesn't need its own audio context.
  audio: { noAudio: true },
  scene: [],
  callbacks: {
    postBoot: (g) => {
      g.scene.add('town', townScene, true, {
        hooks: {
          getWorld: () => world,
          onPerson: (id: string) => { selectThing({ kind: 'person', id }); },
          onBuilding: (id: string) => {
            if (id === '__fountain') { if (world?.phase === 'town') { overlay = 'gear'; message = 'Select items and deposit them to feed the fountain.'; render(); } return; }
            if (id === '__tower') return;
            selectThing({ kind: 'building', id });
          },
          selected: () => selected,
        },
      });
      g.scene.add('battle', battleScene, true, {
        hooks: {
          getBattle: () => world?.battle ?? null,
          getSelectedAbility: () => selectedAbility,
          onTile,
        },
      });
      scenesReady = true;
      render();
    },
  },
});

function syncScenes(): void {
  if (!scenesReady) return;
  const inTower = world?.phase === 'tower' && !!world.battle;
  battleScene.sys.setVisible(inTower);
  battleScene.input.enabled = inTower;
  townScene.sys.setVisible(!inTower);
  townScene.input.enabled = !inTower;
  if (inTower) battleScene.refresh();
  else townScene.refresh();
}

function selectThing(s: { kind: 'person' | 'building'; id: string }): void {
  if (!world || world.phase !== 'town') return;
  if (selected?.kind !== s.kind || selected.id !== s.id) {
    dialogue = [];
    learned = [];
  }
  selected = s;
  render();
}

// ---------- helpers ----------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
}

function button(label: string, onClick: () => void, opts: { disabled?: boolean; cls?: string; title?: string } = {}): HTMLButtonElement {
  const b = el('button', opts.cls ? { class: opts.cls } : {}, label);
  b.disabled = !!opts.disabled;
  if (opts.title) b.title = opts.title;
  b.addEventListener('click', onClick);
  return b;
}

function bar(kind: 'hp' | 'mp' | 'gold', cur: number, max: number): HTMLElement {
  const inner = el('div');
  inner.style.width = `${Math.max(0, Math.min(100, (cur / Math.max(1, max)) * 100))}%`;
  return el('div', { class: `bar ${kind}` }, inner);
}

function first(p: Person): string {
  return p.name.split(' ')[0];
}

function fmtTime(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}:${m.toString().padStart(2, '0')}`;
}

const STAT_LABELS: Record<string, string> = {
  dmg: 'Damage', def: 'Defense', hp: 'Max HP', mp: 'Max MP', hit: 'Hit Chance', crit: 'Crit Chance',
  dodge: 'Dodge', magic: 'Magic Power', move: 'Movement',
};

function fmtStat(k: string, v: number): string {
  if (k === 'hit' || k === 'crit' || k === 'move') return `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
  return `${v >= 0 ? '+' : ''}${Math.round(v)}`;
}

/** Text colour class for an item's rarity. */
function rc(item: Item | undefined): string {
  return item ? `r-${rarityOf(item)}` : '';
}
/** Slot border class for an item's rarity. */
function rb(item: Item | undefined): string {
  return item ? ` b-${rarityOf(item)}` : '';
}

/** The side panel's line about this floor's puzzle: what to do and how far along you are. */
function puzzleNotice(b: Battle): string {
  const p = b.puzzle!;
  if (p.solved) return 'Puzzle solved. The case stands open.';
  const n = p.pieces.length;
  switch (p.kind) {
    case 'braziers':
      return p.known
        ? `Puzzle: light the braziers by stepping on them, ${b.puzzleOrderText()} (${p.progress} of ${n} lit). A wrong one burns and puts them all out.`
        : `Puzzle: ${n} cold braziers. Stand beside the shrine to read the order on its carving, then step on each in turn. A wrong one burns.`;
    case 'gongs':
      return `Puzzle: step on the gongs from the deepest voice to the highest (biggest to smallest; ${p.progress} of ${n} struck). A wrong one jolts you and silences the rest.`;
    case 'plates':
      return `Puzzle: hold all ${n} pressure plates down at once (${p.pieces.filter((q) => (q.pressed ?? 0) > 0).length} down). A plate stays down for ${PLATE_TURNS - 1} more turns after you step off. Anything standing on one holds it, foes too.`;
    case 'masks':
      return `Puzzle: find the ${n} mask pieces in the dark and bring them to the case (${p.progress} placed${p.carried ? `, ${p.carried} carried` : ''}).`;
  }
}

function itemLines(item: Item): string[] {
  const lines = Object.entries(item.stats).filter(([, v]) => v).map(([k, v]) => `${STAT_LABELS[k]} ${fmtStat(k, v!)}`);
  for (const e of item.effects) lines.push(describeEffect(e));
  return lines;
}

function showTooltip(item: Item, ev: MouseEvent, hero: Hero | null, extra?: string): void {
  tooltip.replaceChildren(
    el('div', { class: `t-name ${rc(item)}` }, item.name),
    el('div', { class: 'muted' }, rarityOf(item) === 'artifact' ? `Artifact | Value ${item.value} | Floor ${item.floor}` : `${RARITY_LABEL[rarityOf(item)]} ${SLOT_LABELS[item.slot].toLowerCase()} | Value ${item.value} | Floor ${item.floor}`),
    ...itemLines(item).map((l) => el('div', {}, l)),
  );
  if (item.set) {
    const def = SETS[item.set];
    const worn = hero && hero.classId === def.classId ? ` (${setCount(hero, def.id)} of 5 worn)` : '';
    tooltip.append(
      el('div', { class: 'r-set' }, `Set piece of ${def.name}${worn}`),
      el('div', { class: 'muted' }, `All five: ${describeTweak(def.full)}. ${def.classId === 'bulwark' ? 'Bulwark' : 'Lumen'} only.`),
    );
  }
  if (item.curse) {
    tooltip.append(el('div', { class: 'r-cursed' }, describePenalty(item.curse.penalty)));
    tooltip.append(el('div', { class: 'muted' }, isLocked(item) ? `Cursed: once on, it won't come off until you ${describeCurseGoal(item.curse)}.` : 'The curse has lifted: it comes off, but the penalty stays while worn.'));
  }
  if (rarityOf(item) === 'artifact') tooltip.append(el('div', { class: 'muted' }, 'Not worn. Its worth seeps into the fountain, a level a day at most.'));
  else if (hero && !canEquip(hero, item)) tooltip.append(el('div', { class: 'muted' }, `Needs level ${item.floor}`));
  const lore = uniqueDef(item.uniqueId)?.lore;
  if (lore) tooltip.append(el('div', { class: 'muted' }, `${lore} One of a kind: found once per game.`));
  if (extra) tooltip.append(el('div', { class: 'muted' }, extra));
  tooltip.hidden = false;
  moveTooltip(ev);
}

function moveTooltip(ev: MouseEvent): void {
  tooltip.style.left = `${ev.clientX + 14}px`;
  tooltip.style.top = `${ev.clientY + 14}px`;
}

function withTooltip(node: HTMLElement, item: Item, hero: Hero | null, extra?: string): HTMLElement {
  node.addEventListener('mouseenter', (e) => showTooltip(item, e, hero, extra));
  node.addEventListener('mousemove', moveTooltip);
  node.addEventListener('mouseleave', () => { tooltip.hidden = true; });
  return node;
}

function bagValue(hero: Hero): number {
  return hero.inventory.reduce((n, i) => n + i.value, 0);
}

function statBlock(s: ReturnType<typeof totalStats>): HTMLElement {
  const grid = el('div', { class: 'stat-grid' });
  const rows: Array<[string, string]> = [
    ['Damage', `${Math.round(s.dmg)}`], ['Defense', `${Math.round(s.def)}`],
    ['Hit', `${Math.round(s.hit * 100)}%`], ['Crit', `${Math.round(s.crit * 100)}%`],
    ['Dodge', `${Math.round(s.dodge)}`], ['Magic', `${Math.round(s.magic)}`],
    ['Max HP', `${Math.round(s.hp)}`], ['Max MP', `${Math.round(s.mp)}`],
  ];
  for (const [k, v] of rows) grid.append(el('span', { class: 'muted' }, k), el('span', {}, v));
  return grid;
}

function roleLine(p: Person): string {
  if (p.role === 'hero') {
    const lvl = p.hero ? heroLevel(p.hero) : 1;
    const cls = p.hero ? CLASSES[p.hero.classId].name : 'Hero';
    return `Hero, ${cls}, level ${lvl}${p.job === 'mayor' ? ', and mayor' : ''}${p.isPlayer ? '' : ` · ${RISK_LABEL[riskStyle(p)].toLowerCase()} in the tower`}`;
  }
  if (p.role === 'bygone') return `Bygone hero${p.hero ? `, once level ${heroLevel(p.hero)}` : ''}`;
  if (!isAdult(p)) return 'Child';
  if (!p.job) return 'Out of work';
  const where = p.workplace ? ` at the ${buildingDef(p.workplace).name.replace(/ \(.*\)/, '').replace(/^The /, '')}` : '';
  return `${jobName(p.job)}${where}`;
}

// ---------- battle input ----------

/** Runs a battle action, then replays what happened step by step before updating the panel. */
function act(fn: () => void): void {
  const b = world?.battle;
  if (!b || battleScene.isPlaying()) return;
  const before = snapshot(b);
  const start = b.log.length;
  fn();
  saveWorld();
  const events = b.log.slice(start);
  for (const btn of side.querySelectorAll('button')) btn.disabled = true;
  battleScene.play(events, before, afterBattleAction);
}

function onTile(x: number, y: number): void {
  const b = world?.battle;
  if (!b || b.phase !== 'player' || battleScene.isPlaying()) return;
  message = '';
  // Clicking another party member takes command of them.
  const u = b.unitAt(x, y);
  if (u && u.kind === 'hero' && u.heroIdx !== b.active && !selectedAbility) {
    b.selectHero(u.heroIdx!);
    render();
    return;
  }
  act(() => tileAction(b, x, y));
}

function tileAction(b: Battle, x: number, y: number): void {
  const name = b.hero.name.split(' ')[0];
  if (selectedAbility?.id === 'attack') {
    selectedAbility = null;
    const t = b.unitAt(x, y);
    if (!t || t.kind !== 'enemy' || !b.heroAttack(t.id)) message = 'Pick an enemy in reach.';
    return;
  }
  if (selectedAbility) {
    const ok = b.useAbility(selectedAbility.id, { x, y });
    if (!ok) message = selectedAbility.target === 'enemy' ? 'Pick an enemy in range.' : 'Pick a tile in range.';
    selectedAbility = null;
    return;
  }
  const u = b.unitAt(x, y);
  if (u && u.kind === 'enemy') {
    if (b.heroActed) message = `${name} already acted this turn.`;
    else if (!b.heroAttack(u.id)) message = 'Out of reach. Move closer first.';
  } else if (!b.heroMoved) {
    if (!b.heroMove(x, y)) message = `${name} can't walk there.`;
  } else {
    message = `${name} already moved this turn.`;
  }
}

/** The free basic attack, shown as the first ability: any enemy within the hero's reach, every turn. */
function attackDef(b: Battle): AbilityDef {
  const h = b.heroUnit();
  return { id: 'attack', name: 'Attack', path: '', target: 'enemy', range: h.range, mana: 0, cooldown: 0,
    description: `Free, every turn: hit an enemy within ${h.range} tile${h.range === 1 ? '' : 's'} for your weapon damage (about ${h.stats.dmg}). You can also just click an enemy in reach.` };
}

function onAbility(a: AbilityDef): void {
  const b = world?.battle;
  if (!b) return;
  message = '';
  if (a.target === 'self') {
    selectedAbility = null;
    act(() => b.useAbility(a.id));
    return;
  }
  selectedAbility = selectedAbility?.id === a.id ? null : a;
  render();
}

function afterBattleAction(): void {
  const b = world?.battle;
  if (b && (b.phase === 'left' || b.phase === 'lost')) finishTrip(b);
  render();
}

/** Leaves the tower and goes home for dinner. */
function finishTrip(b: Battle): void {
  const w = world!;
  if (b.guard && w.watching) {
    w.exitTower();
    tripSummary = [];
    selectedAbility = null;
    selectedIds.clear();
    if (w.phase === 'town') { w.endDay(); overlay = 'report'; }
    saveWorld();
    return;
  }
  const names = b.heroUnits().map((u) => b.heroOf(u).name.split(' ')[0]);
  const fallen = b.heroUnits().filter((u) => u.hp <= 0).map((u) => b.heroOf(u).name.split(' ')[0]);
  const lines: string[] = [];
  if (b.guard) lines.push(b.phase === 'cleared' ? 'You come home from the fight against the corruption.' : b.phase === 'left' ? 'You fall back and walk home.' : 'No one is left standing.');
  else if (b.phase === 'cleared') lines.push(`You walk out of the tower after clearing floor ${b.floor}.`);
  else if (b.phase === 'left') lines.push(`You leave by the start orb on floor ${b.floor}. Everything found today fades.`);
  else lines.push(`No one is left standing on floor ${b.floor}.`);
  if (fallen.length) lines.push(`Lost: ${fallen.join(', ')}.`);
  else if (names.length > 1) lines.push(`${names.join(', ')} come home together.`);
  w.exitTower();
  const me = w.phase === 'town' ? w.player() : null;
  if (me?.hero) lines.push(`You are level ${heroLevel(me.hero)} with ${me.hero.inventory.length} items in your bag (Value ${bagValue(me.hero)}). Deposit what the town needs at the fountain.`);
  tripSummary = lines;
  dialogue = [];
  learned = [];
  selectedAbility = null;
  selectedIds.clear();
  saveWorld();
}

document.addEventListener('keydown', (e) => {
  const b = world?.battle;
  if (!b || b.phase !== 'player' || battleScene.isPlaying()) return;
  if (e.key === 'Escape') { selectedAbility = null; render(); }
  if ((e.key === 'a' || e.key === 'A') && !b.heroActed) onAbility(attackDef(b));
  if (e.key === 'Tab') {
    e.preventDefault();
    const order = b.livingHeroes().map((u) => u.heroIdx!);
    const i = order.indexOf(b.active);
    b.selectHero(order[(i + 1) % order.length]);
    selectedAbility = null;
    render();
  }
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); selectedAbility = null; act(() => b.endTurn()); }
  const n = Number(e.key);
  if (n >= 1 && n <= 4) {
    const a = b.abilities()[n - 1];
    if (a && b.abilityStatus(a).usable) onAbility(a);
  }
});

// ---------- screens ----------

function render(): void {
  tooltip.hidden = true;
  // Every change in a fight (moves, gear, blessings, splitting finds, the next floor) ends in a render.
  if (world?.phase === 'tower') saveWorld();
  syncScenes();
  audioFrame(world, overlay);
  if (!world) return renderTitle();
  const w = world;
  if (!w.openingSeen) return renderOpening();
  if (w.phase === 'chooseHero') return renderChooseHero();
  if (w.phase === 'noHeroes') return renderNoHeroes();
  if (w.phase === 'fallen') return renderFallen();
  if (w.phase === 'tower' && w.battle) return renderBattle();
  if (overlay === 'report') return renderReport();
  if (w.pendingChoice) return renderChoice();
  if (w.election) return renderElection();
  if (overlay === 'gear') return renderGear();
  if (overlay === 'journal') return renderJournal();
  if (overlay === 'map') return renderMap();
  return renderTown();
}

function showScreen(...children: Array<Node | string>): void {
  screen.classList.add('show');
  screen.replaceChildren(...children);
}

function hideScreen(): void {
  screen.classList.remove('show');
  screen.replaceChildren();
}

function renderTitle(): void {
  side.hidden = true;
  let gender: Gender = 'f';
  const nameInput = el('input', { type: 'text', value: 'Wren', maxlength: '20' });
  const pick = el('div', { class: 'row' });
  const drawPick = () => {
    pick.replaceChildren(
      button('Woman', () => { gender = 'f'; drawPick(); }, { cls: gender === 'f' ? 'selected' : '' }),
      button('Man', () => { gender = 'm'; drawPick(); }, { cls: gender === 'm' ? 'selected' : '' }),
    );
  };
  drawPick();
  showScreen(
    el('h1', {}, 'Tower and Town'),
    el('p', { class: 'muted' }, 'Prototype: Larkspan Ford, a small river town, and the tower at its edge.'),
    el('div', { class: 'card stack' },
      el('h3', {}, 'Who comes out of the tower?'),
      nameInput,
      pick,
      el('div', { class: 'small muted' }, 'Your class comes from who you turn out to be. You will find out when you arrive.'),
      button('Begin', () => {
        world = World.create((Date.now() ^ (Math.random() * 1e9)) >>> 0, nameInput.value.trim() || 'Wren', gender);
        saveWorld();
        render();
      }, { cls: 'primary' }),
    ),
    el('div', { class: 'card stack', style: 'margin-top:14px' },
      el('h3', {}, 'How it works'),
      el('p', {}, 'Larkspan Ford lives on its fountain. Heroes climb the tower, bring back gear, and deposit its Value. Each night the fountain pays the town\'s upkeep. Enough left over and the town grows a level: new buildings, new jobs, and a town hall with a mayor at level 2.'),
      el('p', {}, 'You are one hero among the townsfolk. Talk to people, help them at work, and you will learn who they are. Ask other heroes to climb with you: a party is up to four.'),
      el('p', {}, 'Every climb starts at floor 1. Beat the boss and step on the gold orb to clear a floor, then go home with everything or take the door up. The blue start orb lets you walk out any time, but you lose everything found that day. Death is permanent.'),
    ),
  );
}

function renderOpening(): void {
  const w = world!;
  const me = w.player();
  const cls = CLASSES[me.hero!.classId];
  side.hidden = true;
  showScreen(
    el('div', { class: 'story' },
      el('h1', {}, 'The tower flares'),
      el('p', {}, 'It is just past dawn in Larkspan Ford. Mist sits on the river. Cobb is checking the eel weirs, Nell and Sefa are already in the flax, and the inn\'s chimney is smoking.'),
      el('p', {}, 'Then the door at the foot of the tower blazes white. The light rolls across the ford, and when it fades, someone is lying on the stones.'),
      el('p', {}, `That someone is you. Your name is ${me.name}. You remember nothing before the light, but a menu hangs in your mind: you are a ${cls.name}. ${cls.blurb}`),
      el('p', {}, 'Brannoc, the town\'s only climbing hero, reaches you first. He helps you up and looks at you a long moment. "Good," he says. "I was getting tired of doing this alone."'),
      el('p', { class: 'muted' }, 'Everyone here starts at level 1 and can wear level 1 gear. After that, your level is the highest floor you have cleared.'),
      el('p', {}, '"Come up with me today," he says. "Floor 1 is where everyone starts. Stay behind me, and if it goes wrong, run for the blue orb."'),
      button('Get up', () => {
        w.openingSeen = true;
        selected = { kind: 'person', id: 'brannoc' };
        if (w.invite('brannoc').ok) dialogue = ['Brannoc will climb with you today. Eat at the inn first if you can spare the coins, then climb from floor 1.'];
        saveWorld();
        render();
      }, { cls: 'primary' }),
    ),
  );
}

function renderChooseHero(): void {
  const w = world!;
  side.hidden = true;
  const heroes = w.heroes().filter((p) => !p.isPlayer);
  showScreen(
    el('div', { class: 'story' },
      el('h1', {}, 'You have fallen'),
      el('p', {}, `${w.player().name} is gone. ${w.town.name} carries on, and so can you, as one of its heroes.`),
      el('div', { class: 'stack' },
        ...heroes.map((p) => button(`Continue as ${p.name}: ${roleLine(p)}, ${years(p)} years old`, () => {
          w.continueAs(p.id);
          selected = null;
          dialogue = [];
          saveWorld();
          render();
        })),
      ),
    ),
  );
}

function renderFallen(): void {
  const w = world!;
  side.hidden = true;
  showScreen(
    el('div', { class: 'story' },
      el('h1', {}, `${w.town.name} has fallen`),
      el('p', {}, 'The heart over the fountain was never cleared. The corruption took the fountain, and the tower at its base now feeds the corruption instead of the town.'),
      w.notices.length ? el('div', { class: 'stack tight' }, ...w.notices.map((n) => el('div', { class: 'notice' }, n))) : '',
      el('p', { class: 'muted' }, `It lasted ${w.day} days.`),
      button('Start a new world', () => { clearSave(); world = null; selected = null; overlay = null; render(); }, { cls: 'primary' }),
    ),
  );
}

/** The corrupted tower nearby, a heart over our fountain, and what you can do about them. */
function corruptionPanel(w: World): HTMLElement {
  const c = w.corrupt;
  const box = el('div', { class: 'card stack tight' }, el('h3', {}, 'Corruption'));
  const here = w.playerTown();
  const heart = w.heartHere();
  if (heart) {
    const h = heart;
    const days = Math.max(0, h.due - w.day);
    box.append(el('div', { class: 'warn' }, h.down
      ? `The heart over the fountain is dead. Deposit anything at the fountain by day ${h.due} (${days} day${days === 1 ? '' : 's'} left) to take it back, or the town falls. 100 or more keeps the town fed tomorrow.`
      : `A corruption heart grows over the fountain! Kill it, then deposit anything, within ${days} day${days === 1 ? '' : 's'}, or ${w.hereName()} falls.`));
    if (!h.down) {
      const can = w.canAttackHeart();
      box.append(button(can.ok ? 'Attack the heart over the fountain' : can.reason ?? 'Not now', () => { selectedAbility = null; message = ''; tripSummary = []; overlay = null; w.attackHeart(); saveWorld(); render(); }, { cls: 'primary', disabled: !can.ok }));
    }
  }
  if (c.cleansed) {
    const out = w.outposts.find((t) => !t.fallen);
    box.append(el('div', { class: 'good' }, `The last corrupted tower is cleansed${out ? `, and ${out.name} grows around its fountain` : ''}. Only the odd stray comes at night now.`));
    return box;
  }
  const st = towerStage(c.age);
  box.append(el('div', { class: 'small' }, `${c.name}, ${c.hours} hours' walk away: a ${TOWER_STAGES[st]} corrupted tower. Its troops fight like floor ${towerFloor(c.age)}.`));
  if (here) {
    const away = Math.max(0, here.hours - here.slime);
    box.append(el('div', { class: 'tiny' }, away <= 0 ? `The slime is in the lanes of ${here.name}. Anyone who fights here stands in it.` : `Its slime is ${away.toFixed(1)} hours of road from ${here.name}.${here.level > 0 ? ` The fountain holds it ${(0.75 * here.level).toFixed(2).replace(/\.?0+$/, '')} hours out.` : ' Nothing holds it back.'}`));
  } else box.append(slimeRoad(w));
  box.append(el('div', { class: 'tiny' }, here ? 'It sends no waves here yet, only strays at night.' : w.town.level < WAVE_LEVEL
    ? `It ignores a town this small. Only stray corruption beasts reach us at night. From level ${WAVE_LEVEL}, it will send waves.`
    : `It sends waves every week or two, never announced. ${c.lastWaveDay ? `The last came ${w.day - c.lastWaveDay} day${w.day - c.lastWaveDay === 1 ? '' : 's'} ago.` : 'None has come yet.'}${c.stacked ? ` ${c.stacked} got through in a row; the next will be bigger.` : ''}`));
  if (w.canCleanse()) {
    const bag = [...w.playerHero().inventory].sort((a, b) => a.value - b.value);
    const v = bag.reduce((n, i) => n + i.value, 0);
    box.append(el('div', { class: 'notice' }, `Its heart is dead and its fountain lies open in front of you. Deposit anything at all to cleanse it for good: a new town will grow there, its fountain starting with exactly what you put in. Leave without depositing and the heart grows back.`));
    if (bag.length) {
      box.append(el('div', { class: 'row' },
        button(`Deposit your cheapest item (${bag[0].name}, ${bag[0].value})`, () => { const n = w.depositCorrupt([bag[0].id]); if (n) sfx('deposit'); message = n ? `You drop the ${bag[0].name} into the fountain. It runs clear.` : 'Nothing to deposit.'; saveWorld(); render(); }, { cls: 'small' }),
        button(`Deposit your whole bag (${v})`, () => { const n = w.depositCorrupt(bag.map((i) => i.id)); if (n) sfx('deposit'); message = n ? `You pour ${n} Value into the fountain. It runs clear.` : 'Nothing to deposit.'; saveWorld(); render(); }, { cls: 'small' }),
      ));
    } else box.append(el('div', { class: 'warn' }, 'Your bag is empty. Corruption drops nothing, so bring something along to deposit next time.'));
  }
  const can = w.canRaid();
  box.append(button(can.ok ? `Raid ${c.name}` : can.reason ?? 'Not now', () => { selectedAbility = null; message = ''; tripSummary = []; overlay = null; w.startRaid(); saveWorld(); render(); }, { cls: 'small', disabled: !can.ok, title: 'A day trip with your party. Fight through the outskirts, then push on to the heart. The slime there drains HP every turn, harder where it is thick. Corruption drops nothing, so carry something to deposit: once the heart is dead, anything in its fountain cleanses it and founds a new town.' }));
  return box;
}

/** How far off the purple slime is, with a link to the map. */
function slimeRoad(w: World): HTMLElement {
  const mapBtn = button('See it on the map', () => { overlay = 'map'; mapPick = null; render(); }, { cls: 'small' });
  const away = w.slimeFromTown();
  const band = w.slimeBand();
  const text = band === 'inTown' ? 'The slime is in the streets. Anyone who fights here stands in it.'
    : band === 'doorstep' ? `The slime covers the fields ${away.toFixed(1)} hours from the walls. Folk feel queasy; the air feels wrong.`
    : band === 'horizon' ? `A thin purple sheen on the far fields and trees, ${away.toFixed(1)} hours out.`
    : `The slime covers the land around the Spire, ${away.toFixed(1)} hours from town.`;
  const hold = w.town.level > 0 ? ` The fountain holds it ${pushRadius(w.town.level).toFixed(2).replace(/\.?0+$/, '')} hours out.` : w.heart ? '' : ` Nothing holds it back: the fountain in about ${w.slimeNightsToFountain()} night${w.slimeNightsToFountain() === 1 ? '' : 's'}.`;
  const flee = w.anyoneFleesTonight();
  const fear = flee > 0 ? el('div', { class: 'warn' }, `Folk are frightened: about a ${Math.max(1, Math.round(flee * 100))}% chance a household flees tonight.`) : '';
  return el('div', { class: 'stack tight' }, el('div', { class: 'tiny' }, text + hold + ' It drains HP from any hero who fights inside it, harder where it is thick.'), fear, mapBtn);
}

function renderNoHeroes(): void {
  const w = world!;
  side.hidden = true;
  let gender: Gender = 'f';
  const nameInput = el('input', { type: 'text', value: 'Ash', maxlength: '20' });
  const pick = el('div', { class: 'row' });
  const drawPick = () => {
    pick.replaceChildren(
      button('Woman', () => { gender = 'f'; drawPick(); }, { cls: gender === 'f' ? 'selected' : '' }),
      button('Man', () => { gender = 'm'; drawPick(); }, { cls: gender === 'm' ? 'selected' : '' }),
    );
  };
  drawPick();
  showScreen(
    el('div', { class: 'story' },
      el('h1', {}, 'No heroes left'),
      el('p', {}, `${w.town.name} has no one left to climb. About a week will pass with nothing in the fountain but what is already there. Then the tower will flare again.`),
      el('div', { class: 'card stack' },
        el('h3', {}, 'Who comes out next?'),
        nameInput,
        pick,
        button('Wait for the tower', () => {
          w.awaitNewHero(nameInput.value.trim() || 'Ash', gender);
          overlay = 'report';
          saveWorld();
          render();
        }, { cls: 'primary' }),
      ),
    ),
  );
}

function renderReport(): void {
  const w = world!;
  const r = w.lastReport;
  side.hidden = true;
  const parts: Array<Node | string> = [el('h1', {}, `Night falls on day ${r?.day ?? w.day - 1}`)];
  if (r) {
    parts.push(el('p', {}, r.short ? `The fountain could not cover the ${r.upkeep} Value of upkeep.` : `The fountain paid ${r.upkeep} Value of upkeep.`));
    if (r.night) parts.push(el('div', { class: r.night.through ? 'card warn' : 'card' }, el('h3', {}, 'At the palisade'), ...r.night.lines.map((l) => el('p', { class: 'small' }, l))));
    for (const l of r.ledger) parts.push(el('p', { class: 'muted' }, l));
    if (r.change) {
      const c = r.change;
      const box = el('div', { class: c.to > c.from ? 'levelup' : 'card warn' });
      box.append(el('h2', {}, c.to > c.from ? `${w.town.name} grows to level ${c.to}!` : `${w.town.name} falls to level ${c.to}`));
      if (c.looks) box.append(el('p', {}, c.looks));
      if (c.added.length) box.append(el('p', {}, `New: ${c.added.map((id) => buildingDef(id).name).join(', ')}.`));
      if (c.lost.length) box.append(el('p', {}, `Lost: ${c.lost.map((id) => buildingDef(id).name).join(', ')}.`));
      if (c.promoted.length) box.append(el('p', {}, `New heroes: ${c.promoted.map((id) => w.person(id).name).join(', ')}.`));
      if (c.to > c.from) box.append(el('p', { class: 'small' }, 'Every building grows a level and gains a little age: fancier, and a small boost to the work done there.'));
      parts.push(box);
    }
    for (const d of r.departures) parts.push(el('p', { class: 'warn' }, d));
  }
  if (w.notices.length) parts.push(el('div', { class: 'stack tight' }, ...w.notices.map((n) => el('div', { class: 'notice' }, n))));
  parts.push(button(`Wake up: day ${w.day}`, () => {
    overlay = null;
    w.notices = [];
    tripSummary = [];
    saveWorld();
    render();
  }, { cls: 'primary' }));
  showScreen(el('div', { class: 'story' }, ...parts));
}

function renderElection(): void {
  const w = world!;
  const e = w.election!;
  side.hidden = true;
  if (!e.open) {
    const ranked = Object.entries(e.votes).sort((a, b) => b[1] - a[1]);
    showScreen(
      el('div', { class: 'story' },
        el('h1', {}, 'The votes are counted'),
        ...ranked.map(([id, n]) => el('p', {}, `${w.person(id).name}: ${n} vote${n === 1 ? '' : 's'}`)),
        el('p', { class: 'good' }, `${e.winner === w.playerId ? 'You are' : `${w.person(e.winner!).name} is`} the mayor of ${w.town.name}.`),
        el('p', { class: 'muted' }, 'The mayor runs the town hall, makes the town a little more efficient, and picks between two buildings at levels 5, 10, 15 and 20.'),
        button('Continue', () => { w.election = null; w.notices = []; saveWorld(); render(); }, { cls: 'primary' }),
      ),
    );
    return;
  }
  const cands = e.candidates.map((id) => w.person(id));
  showScreen(
    el('div', { class: 'story' },
      el('h1', {}, 'An election at the new town hall'),
      el('p', {}, `${w.town.name} has a town hall now, and it needs a mayor. Every adult may stand. Your vote is private.`),
      el('div', { class: 'stack tight' },
        ...cands.map((p) => button(`${p.isPlayer ? 'Yourself' : p.name}: ${roleLine(p)}${p.isPlayer ? '' : `, ${feelingWord(feeling(p, w.playerId))} you`}`, () => {
          w.castVote(p.id);
          saveWorld();
          render();
        })),
      ),
    ),
  );
}

function renderChoice(): void {
  const w = world!;
  const c = w.pendingChoice!;
  side.hidden = true;
  showScreen(
    el('div', { class: 'story' },
      el('h1', {}, `Level ${c.level}: the mayor's choice`),
      el('p', {}, 'As mayor, you choose which of these two buildings the town raises. The other one won\'t come this time. You can also put it to a vote.'),
      button('Put it to a town vote', () => { w.putChoiceToVote(); saveWorld(); render(); }),
      el('div', { class: 'stack' },
        ...c.options.map((id) => {
          const d = buildingDef(id);
          const jobs = Object.entries(d.jobs[0] ?? {}).map(([j, n]) => `${n} ${jobName(j as JobId).toLowerCase()}`).join(', ');
          const b = button('', () => { w.choose(id); w.notices.push(`You choose the ${buildingDef(id).name}.`); saveWorld(); render(); });
          b.append(el('h2', {}, d.name), el('p', {}, d.description), el('div', { class: 'small muted' }, jobs ? `Jobs: ${jobs}` : 'No jobs'));
          return b;
        }),
      ),
    ),
  );
}

// ---------- gear ----------

function renderGear(): void {
  const w = world!;
  const me = w.player();
  const hero = w.playerHero();
  side.hidden = false;
  selectedIds = new Set([...selectedIds].filter((id) => hero.inventory.some((i) => i.id === id)));
  const bag = el('div', { class: 'bag' });
  for (let i = 0; i < Math.max(INVENTORY_SLOTS, hero.inventory.length); i++) {
    const item = hero.inventory[i];
    if (!item) { bag.append(el('div', { class: 'slot empty' }, '')); continue; }
    const locked = !canEquip(hero, item) && rarityOf(item) !== 'artifact';
    const node = el('div', { class: `slot${rb(item)}${locked ? ' locked' : ''}${selectedIds.has(item.id) ? ' sel' : ''}` },
      el('div', { class: 'name' }, item.name),
      el('div', { class: 'muted' }, `F${item.floor} · V${item.value}`),
    );
    withTooltip(node, item, hero);
    node.addEventListener('click', () => {
      if (selectedIds.has(item.id)) selectedIds.delete(item.id); else selectedIds.add(item.id);
      render();
    });
    bag.append(node);
  }
  const sel = hero.inventory.filter((i) => selectedIds.has(i.id));
  const selValue = sel.reduce((n, i) => n + i.value, 0);
  const one = sel.length === 1 ? sel[0] : null;
  const actions = el('div', { class: 'row', style: 'margin-top:8px' },
    button('Select all', () => { selectedIds = new Set(hero.inventory.map((i) => i.id)); render(); }, { cls: 'small', disabled: !hero.inventory.length }),
    button(sel.length ? `Deposit ${sel.length} at the fountain (Value ${selValue})` : 'Deposit', () => {
      const v = w.deposit(sel.map((i) => i.id));
      if (v) sfx('deposit');
      message = `You deposit ${v} Value. The fountain brightens.`;
      selectedIds.clear();
      saveWorld();
      render();
    }, { cls: 'small primary', disabled: !sel.length }),
    button('Equip', () => {
      if (one!.curse && isLocked(one!) && cursedWarned !== one!.id) {
        cursedWarned = one!.id;
        message = `${one!.name} is cursed: ${describePenalty(one!.curse.penalty).toLowerCase()}, and once on it won't come off until you ${describeCurseGoal(one!.curse)}. Press Equip again to put it on.`;
        render();
        return;
      }
      cursedWarned = null;
      const res = equip(hero, one!.id);
      message = res.ok ? `Equipped ${one!.name}.` : res.reason;
      selectedIds.clear();
      saveWorld();
      render();
    }, { cls: 'small', disabled: !one || !canEquip(hero, one), title: 'Select one item you can wear' }),
    button(sel.length ? `Sell (${sel.reduce((n, i) => n + Math.max(1, Math.round(i.value * 0.6)), 0)} coins)` : 'Sell', () => {
      let coins = 0;
      for (const i of sel) coins += w.sell(i.id);
      message = `Sold for ${coins} coins.`;
      selectedIds.clear();
      saveWorld();
      render();
    }, { cls: 'small', disabled: !sel.length || !w.canSell(), title: w.canSell() ? 'Coins for you, nothing for the fountain.' : 'Selling needs a market or a blacksmith.' }),
    button('Discard', () => {
      for (const i of sel) discard(hero, i.id);
      selectedIds.clear();
      saveWorld();
      render();
    }, { cls: 'small', disabled: !sel.length }),
  );
  const equipList = el('div', { class: 'equip-list' },
    ...SLOTS.map((slot) => {
      const item = hero.equipment[slot];
      const node = el('div', { class: `slot${rb(item)}${item ? '' : ' empty'}` },
        el('span', { class: 'muted' }, SLOT_LABELS[slot]),
        el('span', { class: 'name' }, item ? item.name : '(empty)'),
      );
      if (item) {
        withTooltip(node, item, hero, isLocked(item) ? 'Cursed: it won\'t come off yet' : 'Click to unequip');
        node.addEventListener('click', () => {
          const res = unequip(hero, slot);
          message = res.ok ? '' : res.reason;
          saveWorld();
          render();
        });
      }
      return node;
    }),
  );
  showScreen(
    el('div', { class: 'row spread' },
      el('h1', {}, `${me.name}'s gear`),
      button('Back to town', () => { overlay = null; render(); }),
    ),
    message ? el('p', { class: 'note' }, message) : '',
    el('div', { class: 'cols' },
      el('div', { class: 'card' },
        el('h3', {}, `Bag ${hero.inventory.length}/${INVENTORY_SLOTS} · Value ${bagValue(hero)}`),
        hero.inventory.length > INVENTORY_SLOTS ? el('div', { class: 'warn' }, `The pack horse carried ${hero.inventory.length - INVENTORY_SLOTS} extra. Deposit, sell, stash or discard down to ${INVENTORY_SLOTS} before your next climb.`) : '',
        bag,
        actions,
        hero.potions && hero.potions.heal + hero.potions.mana > 0 ? el('div', { class: 'small' }, `Potions: ${hero.potions.heal} healing, ${hero.potions.mana} mana.`) : '',
        el('p', { class: 'tiny', style: 'margin-top:6px' }, 'Click items to select them. Hover for details. Depositing feeds the fountain and pleases the town.'),
      ),
      el('div', { class: 'stack' },
        el('div', { class: 'card' }, el('h3', {}, 'Equipped'), equipList),
        w.hasBuilding('armory') && !w.playerTown() ? chestCard(w, hero, sel) : '',
        el('div', { class: 'card' }, el('h3', {}, `${CLASSES[hero.classId].name}, level ${heroLevel(hero)}`), statBlock(totalStats(hero))),
      ),
    ),
  );
  renderTownSide();
}

/** The armory's town chest: stash selected bag items, take items back. */
function chestCard(w: World, hero: Hero, sel: Item[]): HTMLElement {
  const card = el('div', { class: 'card stack tight' }, el('h3', {}, `Town chest ${w.chest.length}/${CHEST_SLOTS}`));
  card.append(button(sel.length ? `Stash ${sel.length} selected` : 'Stash (select items in your bag)', () => {
    let n = 0;
    for (const i of sel) if (w.stash(i.id)) n++;
    message = n ? `You stash ${n} item${n === 1 ? '' : 's'} in the armory.` : 'The chest is full.';
    selectedIds.clear();
    saveWorld();
    render();
  }, { cls: 'small', disabled: !sel.length }));
  for (const item of w.chest) {
    card.append(itemRow(item, hero, 'Take', () => { message = w.unstash(item.id) ? '' : 'Your bag is full.'; saveWorld(); render(); }, { disabled: hero.inventory.length >= INVENTORY_SLOTS }));
  }
  if (!w.chest.length) card.append(el('div', { class: 'tiny' }, 'Empty. Any hero of the town can use it.'));
  return card;
}

// ---------- world map ----------

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const LAND_COLOR: Record<Land, string> = { meadow: '#5d7a45', hills: '#9a8a5a', forest: '#2f5a3a', marsh: '#4f6a5e', river: '#4f86b8' };

function renderMap(): void {
  const w = world!;
  side.hidden = false;
  const r = w.region();
  const S = 22;
  const cv = el('canvas', { width: String(r.w * S), height: String(r.h * S), class: 'world-map' });
  const g = cv.getContext('2d')!;
  const slime = w.slimeMap();
  const c = w.corrupt;
  const towns: Array<{ id: string | null; name: string; level: number; pos: { x: number; y: number }; fallen?: boolean }> = [
    { id: null, name: w.town.name, level: w.town.level, pos: r.home },
    ...w.outposts.filter((t) => t.pos).map((t) => ({ id: t.id, name: t.name, level: t.level, pos: t.pos!, fallen: t.fallen })),
  ];
  const here = w.player().townId ?? null;
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const i = y * r.w + x;
    g.fillStyle = LAND_COLOR[r.land[i]];
    g.fillRect(x * S, y * S, S, S);
    if (r.land[i] === 'forest') { g.fillStyle = '#244a2e'; g.beginPath(); g.arc(x * S + S * 0.35, y * S + S * 0.45, S * 0.22, 0, 7); g.arc(x * S + S * 0.68, y * S + S * 0.62, S * 0.18, 0, 7); g.fill(); }
    if (r.land[i] === 'hills') { g.fillStyle = '#b5a46c'; g.beginPath(); g.moveTo(x * S + 3, y * S + S - 5); g.lineTo(x * S + S / 2, y * S + 5); g.lineTo(x * S + S - 3, y * S + S - 5); g.fill(); }
    if (r.land[i] === 'marsh') { g.fillStyle = '#6f9aa0'; g.fillRect(x * S + 4, y * S + 8, S - 10, 3); g.fillRect(x * S + 8, y * S + 14, S - 12, 3); }
  }
  // roads: join neighbouring road squares
  g.strokeStyle = '#c9b88a'; g.lineWidth = 4; g.lineCap = 'round';
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    if (!r.road[y * r.w + x]) continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx >= r.w || ny < 0 || ny >= r.h || !r.road[ny * r.w + nx]) continue;
      if (dx && dy && (r.road[y * r.w + nx] || r.road[ny * r.w + x])) continue;
      g.beginPath(); g.moveTo(x * S + S / 2, y * S + S / 2); g.lineTo(nx * S + S / 2, ny * S + S / 2); g.stroke();
    }
  }
  // the purple slime
  for (let i = 0; i < slime.length; i++) {
    if (slime[i] <= 0) continue;
    const x = i % r.w, y = (i - x) / r.w;
    g.fillStyle = `rgba(138, 63, 181, ${(0.3 + slime[i] * 0.45).toFixed(2)})`;
    g.fillRect(x * S, y * S, S, S);
  }
  // fountains' clear circles
  for (const t of towns) {
    if (t.fallen || t.level <= 0) continue;
    g.strokeStyle = 'rgba(191, 224, 255, 0.45)'; g.lineWidth = 2;
    g.beginPath(); g.arc(t.pos.x * S + S / 2, t.pos.y * S + S / 2, 0.75 * t.level * S, 0, 7); g.stroke();
  }
  // the corrupted tower
  if (c.pos && !c.cleansed) {
    const X = c.pos.x * S + S / 2, Y = c.pos.y * S + S / 2;
    g.fillStyle = '#2a1636'; g.beginPath(); g.moveTo(X - 6, Y + 9); g.lineTo(X, Y - 11); g.lineTo(X + 6, Y + 9); g.fill();
    g.strokeStyle = '#c07ae0'; g.lineWidth = 1.5; g.stroke();
  }
  // towns
  g.font = 'bold 12px system-ui, sans-serif'; g.textAlign = 'center';
  for (const t of towns) {
    const X = t.pos.x * S + S / 2, Y = t.pos.y * S + S / 2;
    g.fillStyle = t.fallen ? '#555' : '#e2b45a';
    g.fillRect(X - 7, Y - 7, 14, 14);
    g.strokeStyle = t.id === here ? '#fff3d0' : '#2a2210'; g.lineWidth = t.id === here ? 3 : 1.5; g.strokeRect(X - 7, Y - 7, 14, 14);
    g.fillStyle = '#1a1408'; g.fillText(String(t.level), X, Y + 4);
    g.fillStyle = '#f4ecd8'; g.fillText(t.name, X, Y - 11);
  }
  if (c.pos && !c.cleansed) { g.fillStyle = '#e8c8f4'; g.fillText(cap(c.name), c.pos.x * S + S / 2, c.pos.y * S - 6); }
  if (mapPick) { g.strokeStyle = '#fff3d0'; g.lineWidth = 2; g.strokeRect(mapPick.x * S + 1, mapPick.y * S + 1, S - 2, S - 2); }
  cv.addEventListener('click', (e) => {
    const b = cv.getBoundingClientRect();
    const x = Math.floor(((e.clientX - b.left) / b.width) * r.w), y = Math.floor(((e.clientY - b.top) / b.height) * r.h);
    mapPick = { x, y };
    render();
  });
  // what's at the picked square
  const card = el('div', { class: 'card stack tight' });
  if (mapPick) {
    const p = mapPick;
    const i = p.y * r.w + p.x;
    const t = towns.find((q) => Math.abs(q.pos.x - p.x) <= 0 && Math.abs(q.pos.y - p.y) <= 0);
    const landName: Record<Land, string> = { meadow: 'River meadow', hills: 'Hills', forest: 'Forest', marsh: 'Marsh', river: 'The river' };
    if (t) {
      card.append(el('h3', {}, `${t.name} · level ${t.level}${t.fallen ? ' (fallen)' : ''}`));
      if (t.id === here) card.append(el('div', { class: 'small' }, 'You are here.'));
      else if (!t.fallen) {
        const can = w.canTravel();
        const hrs = w.legHours(here, t.id), days = w.legDays(here, t.id);
        card.append(el('div', { class: 'small' }, `${hrs} hours away: ${days > 1 ? 'two days on the road, with a night camped by the way' : 'a day on the road'}.`));
        card.append(button(can.ok ? `Travel to ${t.name}` : can.reason ?? 'Not now', () => { w.travelTo(t.id); overlay = null; selected = null; message = ''; tripSummary = []; saveWorld(); render(); }, { cls: 'small', disabled: !can.ok }));
      }
    } else if (c.pos && !c.cleansed && c.pos.x === p.x && c.pos.y === p.y) {
      card.append(el('h3', {}, cap(c.name)), el('div', { class: 'small' }, `A ${TOWER_STAGES[towerStage(c.age)]} corrupted tower, ${c.hours} hours of slime from ${w.town.name}. Its troops fight like floor ${towerFloor(c.age)}. Raid it from town.`));
    } else {
      card.append(el('h3', {}, `${landName[r.land[i]]}${r.road[i] ? ', on the road' : ''}`));
      if (slime[i] > 0) card.append(el('div', { class: 'small' }, 'Purple slime lies over the land here. Anyone who fights in it loses HP each turn.'));
    }
  } else card.append(el('div', { class: 'tiny' }, 'Click a town, the corrupted tower or any square of land.'));
  showScreen(
    el('div', { class: 'row spread' }, el('h1', {}, 'The region'), button('Back to town', () => { overlay = null; render(); })),
    el('p', { class: 'muted' }, 'Each square is about an hour of road. The slime spreads from the corrupted tower: quicker through forest and marsh, slower over hills, and the river holds it back. Each fountain keeps it off in a circle that widens with the town\'s level.'),
    cv,
    card,
  );
  renderTownSide();
}

// ---------- journal ----------

function renderJournal(): void {
  const w = world!;
  side.hidden = false;
  const known = w.people.filter((p) => !p.isPlayer && (w.journal[p.id]?.length ?? 0) > 0);
  showScreen(
    el('div', { class: 'row spread' },
      el('h1', {}, 'Journal'),
      button('Back to town', () => { overlay = null; render(); }),
    ),
    el('p', { class: 'muted' }, 'What you have learned about people. Talk to them, help them at work, and watch what happens around town.'),
    el('div', { class: 'journal' },
      ...(known.length ? known.map((p) => el('div', { class: 'card stack tight' },
        el('h2', {}, `${p.name}${p.gone ? ` (${p.gone === 'left' ? 'left town' : 'gone'})` : ''}`),
        el('div', { class: 'small muted' }, roleLine(p)),
        el('ul', { class: 'facts' }, ...w.journal[p.id].map((e) => el('li', {}, `${e.text} `, el('span', { class: 'tiny' }, `(day ${e.day})`)))),
      )) : [el('p', {}, 'Nothing yet.')]),
    ),
  );
  renderTownSide();
}

// ---------- town ----------

function renderTown(): void {
  hideScreen();
  side.hidden = false;
  renderTownSide();
}

function renderTownSide(): void {
  const w = world!;
  const me = w.player();
  const hero = w.playerHero();
  const L = w.town.level;
  const dues = upkeep(L);
  const next = levelThreshold(L + 1);
  const floor = levelThreshold(L);
  const parts: Array<Node | string> = [];
  const out = w.playerTown();

  if (out) parts.push(outpostHeader(w, out));
  else parts.push(el('div', { class: 'stack tight' },
    el('div', { class: 'row spread' },
      el('h2', {}, `${w.town.name} · level ${L}`),
      el('span', { class: 'pill' }, `Day ${w.day} · ${w.clock()}`),
    ),
    el('div', { class: 'small' }, `Fountain ${w.town.reserve} Value${w.town.seeping ? ` (+${w.town.seeping} from an Artifact, seeping in)` : ''} · upkeep ${dues} a night`),
    bar('gold', Math.max(0, w.town.reserve - floor), next - floor),
    el('div', { class: 'tiny' }, `Level ${L + 1} at ${next} Value in the fountain${L > 1 ? `; it falls to level ${L - 1} below ${floor}` : L === 1 ? '; it falls to level 0 only if the fountain empties' : ''}. Heroes: ${w.heroes().length} (the town needs more than ${L}).`),
    L > 0 && w.town.reserve - dues < floor ? el('div', { class: 'warn' }, L === 1 ? `Tonight's upkeep empties the fountain. Deposit before night or the town falls to level 0.` : `Tonight's upkeep takes the fountain below ${floor}. Deposit before night or the town drops to level ${L - 1}.`) : '',
    L === 0 && !w.heart ? el('div', { class: 'warn' }, `The fountain is empty and the corruption is creeping in${w.slimeBand() === 'inTown' ? ' (it is in the streets)' : ` (about ${w.slimeNightsToFountain()} night${w.slimeNightsToFountain() === 1 ? '' : 's'} away)`}. Deposit anything to bring the town back to level 1.`) : '',
    w.heroes().length < heroesNeeded(L) ? el('div', { class: 'warn' }, `Only ${w.heroes().length} hero${w.heroes().length === 1 ? '' : 'es'}. The town needs at least ${heroesNeeded(L)}.`) : '',
  ));

  parts.push(el('div', { class: 'row spread' },
    el('div', { class: 'small' }, el('b', {}, me.name), ` · ${CLASSES[hero.classId].name} ${heroLevel(hero)} · ${me.coins} coins · bag ${hero.inventory.length}/${INVENTORY_SLOTS}`),
  ));
  parts.push(el('div', { class: 'row' },
    button('Gear and bag', () => { overlay = overlay === 'gear' ? null : 'gear'; message = ''; render(); }, { cls: `small${overlay === 'gear' ? ' selected' : ''}` }),
    button('Journal', () => { overlay = overlay === 'journal' ? null : 'journal'; render(); }, { cls: `small${overlay === 'journal' ? ' selected' : ''}` }),
    button('Map', () => { overlay = overlay === 'map' ? null : 'map'; mapPick = null; render(); }, { cls: `small${overlay === 'map' ? ' selected' : ''}` }),
  ));

  if (w.notices.length) {
    parts.push(el('div', { class: 'stack tight' },
      ...w.notices.map((n) => el('div', { class: 'notice' }, n)),
      button('OK', () => { w.notices = []; saveWorld(); render(); }, { cls: 'small' }),
    ));
  }
  if (tripSummary.length) {
    parts.push(el('div', { class: 'notice' }, ...tripSummary.map((l) => el('div', {}, l))));
  }

  if (selected?.kind === 'person') {
    const p = w.people.find((x) => x.id === selected!.id);
    if (p && !p.gone) parts.push(personPanel(w, p));
  } else if (selected?.kind === 'building' && !out && w.hasBuilding(selected.id)) {
    parts.push(buildingPanel(w, selected.id));
  } else if (selected?.kind === 'building' && out) {
    parts.push(el('div', { class: 'tiny' }, selected.id === '__fountain' ? `The fountain of ${out.name}: ${out.reserve} Value.` : `${buildingDef(selected.id)?.name ?? 'A building'} stands empty for now: nobody works here yet.`));
  } else {
    parts.push(el('div', { class: 'tiny' }, 'Click a person on the map to talk to them, or a building to see who works there.'));
  }

  parts.push(corruptionPanel(w));
  parts.push(todayPanel(w));
  if (w.outposts.length) parts.push(townsCard(w));

  parts.push(el('div', { style: 'margin-top:auto' },
    button(confirmNewGame ? 'Click again to erase this world' : 'New game', () => {
      if (!confirmNewGame) { confirmNewGame = true; render(); return; }
      confirmNewGame = false;
      clearSave();
      world = null;
      selected = null;
      overlay = null;
      render();
    }, { cls: confirmNewGame ? 'small warn-btn' : 'small' }),
  ));
  side.replaceChildren(...parts);
  if (confirmNewGame) setTimeout(() => { if (confirmNewGame) { confirmNewGame = false; render(); } }, 4000);
}

function personPanel(w: World, p: Person): HTMLElement {
  const me = w.player();
  const f = feeling(p, me.id);
  const partner = partnerOf(p);
  const bond = p.bonds[me.id];
  const box = el('div', { class: 'card stack tight' });
  box.append(
    el('div', { class: 'row spread' }, el('h2', {}, p.name), el('span', { class: 'tiny' }, `${years(p)} years`)),
    el('div', { class: 'small' }, roleLine(p)),
    el('div', { class: 'small muted' }, `Looks ${moodWord(p.mood)}. ${first(p)} ${feelingWord(f)} you.${bond ? ` ${bond === 'spouse' ? 'Your spouse.' : bond === 'engaged' ? 'Engaged to you.' : 'Courting you.'}` : partner && partner !== me.id ? ` ${p.bonds[partner] === 'spouse' ? 'Married' : 'Spoken for'}.` : ''}`),
  );
  const fam = familyLine(w.people, p);
  if (fam) box.append(el('div', { class: 'small muted' }, fam));
  const court = w.canCourt(p.id);
  box.append(el('div', { class: 'row' },
    button('Talk (30m)', () => {
      const r = w.talkTo(p.id);
      dialogue = r.lines;
      learned = r.facts;
      saveWorld();
      render();
    }, { cls: 'small', disabled: !w.canAct(30) }),
    button('Help at work (1h)', () => {
      const r = w.helpWork(p.id);
      dialogue = r.lines;
      learned = r.facts;
      saveWorld();
      render();
    }, { cls: 'small', disabled: !w.canAct(60) || !w.atWork(p), title: !p.job || p.job === 'hero' ? 'No work to help with.' : w.atWork(p) ? 'Working beside someone shows how good they are at it.' : 'Work runs from 7:00 to 17:00.' }),
    button('Give 5 coins', () => {
      dialogue = [w.gift(p.id, { coins: 5 })];
      learned = [];
      saveWorld();
      render();
    }, { cls: 'small', disabled: me.coins < 5 || !w.canAct(15) }),
    court.ok || bond
      ? button(bond === 'courting' ? 'Spend time (1h)' : bond === 'engaged' ? 'Spend time (1h)' : 'Court (1h)', () => {
        dialogue = [w.court(p.id)];
        learned = [];
        saveWorld();
        render();
      }, { cls: 'small', disabled: !court.ok || !w.canAct(60) || bond === 'spouse', title: court.reason ?? '' })
      : '',
  ));
  if (w.hasBuilding('bathhouse') && !p.isPlayer && w.time >= 17 * 60 && w.workerSkill('bathhouse', 'attendant') !== null) {
    box.append(button(`Soak at the bathhouse together (1h, ${SOAK_PRICE * 2}c)`, () => { dialogue = [w.soak(p.id)]; learned = []; saveWorld(); render(); }, { cls: 'small', disabled: me.coins < SOAK_PRICE * 2 || !w.canAct(60) }));
  }
  const hero = w.playerHero();
  if (hero.inventory.length) {
    const sel = el('select', { class: 'small' }, ...hero.inventory.map((i) => el('option', { value: i.id }, `${i.name} (V${i.value})`)));
    box.append(el('div', { class: 'row' }, sel, button('Give item', () => {
      dialogue = [w.gift(p.id, { itemId: sel.value })];
      learned = [];
      saveWorld();
      render();
    }, { cls: 'small', disabled: !w.canAct(15) })));
  }
  if (p.role === 'hero' && !p.isPlayer) {
    const inParty = w.party.includes(p.id);
    const assign = el('select', { class: 'small' }, ...(['climb', 'rest', 'guard'] as Assignment[]).map((a) => {
      const o = el('option', { value: a }, a === 'climb' ? 'Climb on their own' : a === 'rest' ? 'Rest today' : 'Guard the town');
      if (p.assignment === a) o.selected = true;
      return o;
    }));
    assign.addEventListener('change', () => { w.setAssignment(p.id, assign.value as Assignment); saveWorld(); render(); });
    box.append(el('div', { class: 'row' },
      inParty
        ? button(`${first(p)} climbs with you. Leave them behind`, () => { w.uninvite(p.id); render(); }, { cls: 'small' })
        : button(`Ask ${first(p)} to climb with you`, () => {
          const r = w.invite(p.id);
          dialogue = [r.ok ? `${first(p)} nods. "Floor 1, then. Let's go."` : r.reason ?? 'Not now.'];
          render();
        }, { cls: 'small', disabled: w.climbedToday || w.time >= TOWER_CLOSES }),
      el('span', { class: 'tiny' }, 'Otherwise:'),
      assign,
    ));
  }
  if (dialogue.length) box.append(el('div', { class: 'dialogue' }, ...dialogue.map((l) => el('p', {}, l))));
  if (learned.length) box.append(el('div', { class: 'good' }, `New in your journal: ${learned.join(' ')}`));
  const known = w.journal[p.id] ?? [];
  if (known.length) {
    box.append(el('details', {}, el('summary', { class: 'small' }, `What you know (${known.length})`), el('ul', { class: 'facts' }, ...known.map((e) => el('li', {}, e.text)))));
  }
  return box;
}

function buildingPanel(w: World, defId: string): HTMLElement {
  const b = w.building(defId)!;
  const d = buildingDef(defId);
  const board = w.jobBoard().filter((s) => s.building === defId);
  const boost = Math.round((ageBoost(b) - 1) * 100);
  return el('div', { class: 'card stack tight' },
    el('h2', {}, d.name),
    el('div', { class: 'small muted' }, `Level ${b.level} · ${fanciness(b)}${boost ? ` · +${boost}% from age` : ''}`),
    el('div', { class: 'small' }, d.description),
    ...(board.length
      ? board.map((s) => el('div', { class: 'small' },
        `${jobName(s.job)}: ${s.workers.length}/${s.slots} `,
        ...s.workers.map((p) => {
          const a = el('a', { class: 'plink', href: '#' }, first(p));
          a.addEventListener('click', (e) => { e.preventDefault(); selectThing({ kind: 'person', id: p.id }); });
          return el('span', {}, a, ' ');
        }),
      ))
      : [el('div', { class: 'tiny' }, 'No jobs here.')]),
    Object.keys(jobSlots(b)).length ? el('div', { class: 'tiny' }, 'Job slots grow as the building levels up with the town.') : '',
    services(w, defId),
  );
}

/** Shows a service result and redraws. */
function serviceDone(text: string): void {
  message = text;
  saveWorld();
  render();
}

function itemRow(item: Item, hero: Hero, label: string, onClick: () => void, opts: { disabled?: boolean; title?: string } = {}): HTMLElement {
  const name = withTooltip(el('span', { class: `small ${rc(item)}` }, `${item.name} (${SLOT_LABELS[item.slot]}, F${item.floor})`), item, hero);
  return el('div', { class: 'row spread' }, name, button(label, onClick, { cls: 'small', ...opts }));
}

/** What you can do at a building. Every service needs someone working there. */
function services(w: World, defId: string): HTMLElement | string {
  const me = w.player();
  const hero = w.playerHero();
  const box = el('div', { class: 'stack tight service' });
  const closed = (job: string) => box.append(el('div', { class: 'tiny' }, `Nobody works here as ${job} yet, so it's closed.`));
  switch (defId) {
    case 'inn': {
      box.append(el('div', { class: 'tiny' }, `Breakfast for your party is in the Today panel. The cook's skill, smoked eel, goat cheese and honey all make meals stronger.`));
      break;
    }
    case 'market': {
      if (w.workerSkill('market', 'stallkeeper') === null) { closed('a stallkeeper'); break; }
      box.append(el('h3', {}, 'For sale today'));
      if (!w.marketStock.length) box.append(el('div', { class: 'tiny' }, 'Sold out until tomorrow.'));
      for (const item of w.marketStock) {
        const price = w.buyPrice(item);
        box.append(itemRow(item, hero, `Buy ${price}c`, () => { const r = w.buy(item.id); serviceDone(r.ok ? `Bought the ${item.name}.` : r.reason ?? ''); }, { disabled: me.coins < price }));
      }
      box.append(el('div', { class: 'tiny' }, 'Sell gear from your bag (Gear and bag) for 60% of its Value in coins.'));
      break;
    }
    case 'blacksmith': {
      if (w.workerSkill('blacksmith', 'smith') === null) { closed('a smith'); break; }
      box.append(el('h3', {}, 'Improve gear (once per item, 1h)'));
      const items = [...SLOTS.map((sl) => hero.equipment[sl]), ...hero.inventory].filter((i): i is Item => !!i && !i.improved && i.rarity !== 'artifact');
      if (!items.length) box.append(el('div', { class: 'tiny' }, 'Nothing left to improve.'));
      for (const item of items.slice(0, 10)) {
        const cost = w.improveCost(item);
        box.append(itemRow(item, hero, `${cost}c`, () => { const r = w.improve(item.id); serviceDone(r.ok ? r.text ?? '' : r.reason ?? ''); }, { disabled: me.coins < cost || !w.canAct(60) }));
      }
      break;
    }
    case 'armory': {
      box.append(el('div', { class: 'tiny' }, `The town chest holds ${w.chest.length}/${CHEST_SLOTS}. Use it from Gear and bag.`));
      break;
    }
    case 'alchemist': {
      if (w.workerSkill('alchemist', 'alchemist') === null) { closed('an alchemist'); break; }
      const pot = hero.potions ?? { heal: 0, mana: 0 };
      const price = w.potionPrice();
      box.append(el('div', { class: 'small' }, `You carry ${pot.heal} healing and ${pot.mana} mana (at most ${MAX_POTIONS}). Each restores 40% in the tower and uses your Action.`));
      box.append(el('div', { class: 'row' },
        button(`Healing potion ${price}c`, () => { const r = w.buyPotion('heal'); serviceDone(r.ok ? 'You tuck a healing potion into your belt.' : r.reason ?? ''); }, { cls: 'small', disabled: me.coins < price }),
        button(`Mana potion ${price}c`, () => { const r = w.buyPotion('mana'); serviceDone(r.ok ? 'You tuck a mana potion into your belt.' : r.reason ?? ''); }, { cls: 'small', disabled: me.coins < price }),
      ));
      if (w.workerSkill('herbalistGarden', 'herbalist') !== null) box.append(el('div', { class: 'tiny' }, 'Herbs from the garden make potions cheaper.'));
      break;
    }
    case 'herbalistGarden': {
      box.append(el('div', { class: 'tiny' }, 'Supplies the alchemist: potions cost less while someone tends the garden.'));
      break;
    }
    case 'palisade': {
      const c = w.canSpar();
      box.append(el('h3', {}, 'Training yard'));
      box.append(button(`Spar before climbing (1h, ${SPAR_PRICE}c)`, () => serviceDone(w.spar()), { cls: 'small', disabled: !c.ok, title: c.reason ?? 'A damage bonus until you leave the tower.' }));
      if (!c.ok && c.reason) box.append(el('div', { class: 'tiny' }, c.reason));
      break;
    }
    case 'bathhouse': {
      if (w.workerSkill('bathhouse', 'attendant') === null) { closed('an attendant'); break; }
      box.append(button(`Soak alone (1h, ${SOAK_PRICE}c)`, () => serviceDone(w.soak(null)), { cls: 'small', disabled: w.time < 17 * 60 || me.coins < SOAK_PRICE }));
      box.append(el('div', { class: 'tiny' }, 'Open from 17:00. To bring someone, use their panel.'));
      break;
    }
    case 'library': {
      if (w.workerSkill('library', 'librarian') === null) { closed('a librarian'); break; }
      box.append(button('Read the town records (1h)', () => serviceDone(w.readRecords()), { cls: 'small', disabled: w.usedToday.includes('library') || !w.canAct(60), title: 'Learn one person\'s hidden best job. Once a day.' }));
      box.append(el('h3', {}, 'Bestiary'));
      if (!w.seenEnemies.length) box.append(el('div', { class: 'tiny' }, 'Nothing yet. Climb, and the librarian writes down what you meet.'));
      for (const id of w.seenEnemies) box.append(el('div', { class: 'tiny' }, BESTIARY[id] ?? id));
      break;
    }
    case 'arcaneStudy': {
      if (w.workerSkill('arcaneStudy', 'researcher') === null) { closed('a researcher'); break; }
      box.append(el('div', { class: 'tiny' }, `Lumens gain +${2 * Math.max(1, w.town.level)} Magic Power in the tower while someone researches here.`));
      box.append(button('Study the lenses (1h)', () => serviceDone(w.study()), { cls: 'small', disabled: w.usedToday.includes('arcane') || !w.canAct(60), title: 'Reveals something hidden about someone. Once a day.' }));
      break;
    }
    case 'stables': {
      box.append(el('div', { class: 'tiny' }, w.workerSkill('stables', 'stablehand') !== null ? 'A pack horse waits at the tower door: 4 extra bag slots while you climb. Unload down to 16 before your next climb.' : 'No stablehand yet, so no pack horse.'));
      break;
    }
    case 'ferryLanding': {
      box.append(el('div', { class: 'tiny' }, 'Now and then a travelling trader comes over with something rare. Watch the Today panel.'));
      break;
    }
    case 'chalkQuarry': box.append(el('div', { class: 'tiny' }, 'Quarried stone: buildings age twice as fast with each town level, and age means a bigger work boost.')); break;
    case 'greatWatermill': box.append(el('div', { class: 'tiny' }, `Its grain deal adds ${15 * Math.max(1, w.town.level)} Value to the fountain every night while a miller works it.`)); break;
    case 'eelSmokehouse': box.append(el('div', { class: 'tiny' }, 'Smoked eel lets the inn serve a hearty meal with a bigger Rest Bonus.')); break;
    case 'watermill': box.append(el('div', { class: 'tiny' }, 'Flaxseed bread: every inn meal costs 1 coin less per person.')); break;
    case 'goatPens': case 'beehives': box.append(el('div', { class: 'tiny' }, 'Adds to the inn\'s table: meals give 10% more Rest Bonus.')); break;
    case 'rettingPond': case 'linenWeavery': case 'linenHall': box.append(el('div', { class: 'tiny' }, 'Padded linen armor shows up at the market: solid, cheap, never the best.')); break;
    default: return '';
  }
  return box;
}

/** The top of the side panel in a town grown from a cleansed tower. */
function outpostHeader(w: World, t: OutTown): HTMLElement {
  const L = t.level;
  const next = levelThreshold(L + 1);
  const floor = levelThreshold(L);
  const dues = upkeep(L);
  const folk = w.residents(t.id).filter((p) => !p.isPlayer);
  const heroes = folk.filter((p) => p.role === 'hero');
  return el('div', { class: 'stack tight' },
    el('div', { class: 'row spread' }, el('h2', {}, `${t.name} · level ${L}`), el('span', { class: 'pill' }, `Day ${w.day} · ${w.clock()}`)),
    el('div', { class: 'small' }, `Fountain ${t.reserve} Value · upkeep ${dues} a night`),
    bar('gold', Math.max(0, t.reserve - floor), Math.max(1, next - floor)),
    el('div', { class: 'tiny' }, `${L === 0 ? 'The fountain is empty: deposit anything to bring it back to level 1.' : `Level ${L + 1} at ${next} Value.`} Its own fountain, its own level and upkeep: Value can't be moved between towns, but your bag comes with you. ${folk.length ? `${folk.length} live here, ${heroes.length} of them heroes.` : 'Nobody lives here yet.'}`),
    L > 0 && t.reserve - dues < floor ? el('div', { class: 'warn' }, L === 1 ? `Tonight's upkeep empties the fountain. Deposit before night or ${t.name} falls to level 0.` : `Tonight's upkeep takes the fountain below ${floor}. Deposit before night or it drops to level ${L - 1}.`) : '',
    !heroes.length ? el('div', { class: 'tiny' }, 'No hero lives here to guard it. While you are here and stay out of the tower, nothing dares come in at night.') : '',
  );
}

/** Your towns: travel between them, and townsfolk asking to move. */
function townsCard(w: World): HTMLElement {
  const box = el('div', { class: 'card stack tight' }, el('h3', {}, 'Your towns'));
  const here = w.player().townId ?? null;
  const can = w.canTravel();
  const row = (name: string, id: string | null, line: string) => el('div', { class: 'stack tight' },
    el('div', { class: 'small' }, el('b', {}, name), id === here ? ' (you are here)' : '', ` · ${line}`),
    id !== here ? button(can.ok ? `Travel to ${name} (${w.legHours(here, id)} hours, ${w.legDays(here, id) > 1 ? 'two days' : 'a day'})` : can.reason ?? 'Not now', () => { w.travelTo(id); selected = null; overlay = null; message = ''; tripSummary = []; saveWorld(); render(); }, { cls: 'small', disabled: !can.ok }) : '');
  box.append(row(w.town.name, null, `level ${w.town.level}, fountain ${w.town.reserve}, ${w.living().filter((p) => !p.isPlayer).length} people`));
  for (const t of w.outposts) {
    if (t.fallen) { box.append(el('div', { class: 'tiny warn' }, `${t.name} fell to the corruption.`)); continue; }
    const n = w.residents(t.id).filter((p) => !p.isPlayer).length;
    box.append(row(t.name, t.id, `level ${t.level}, fountain ${t.reserve}, ${n ? `${n} people` : 'empty'}${t.heart ? ', a heart grows over its fountain!' : ''}`));
    if (t.id !== here && t.news?.length) box.append(el('div', { class: 'tiny' }, 'Last night there: ' + t.news.join(' ')));
  }
  if (w.settlerOffers.length) {
    box.append(el('div', { class: 'small' }, 'Asking to move:'));
    for (const o of w.settlerOffers) {
      const p = w.person(o.personId);
      const fam = w.household(p).slice(1);
      const t = w.outposts.find((x) => x.id === o.townId);
      if (!t) continue;
      box.append(el('div', { class: 'stack tight' },
        el('div', { class: 'tiny' }, `${p.name}${p.role === 'hero' ? ' (a hero)' : p.job ? `, ${p.job}` : ''}${fam.length ? `, with ${fam.map(first).join(' and ')}` : ''}, wants to move to ${t.name}. They will leave ${w.town.name}. Offer stands until day ${o.until}.`),
        el('div', { class: 'row' },
          button('Let them go', () => { message = w.acceptSettler(p.id); saveWorld(); render(); }, { cls: 'small' }),
          button('Ask them to stay', () => { w.declineSettler(p.id); saveWorld(); render(); }, { cls: 'small' }),
        )));
    }
  }
  return box;
}

function todayPanel(w: World): HTMLElement {
  const box = el('div', { class: 'card stack tight' });
  box.append(el('h3', {}, 'Today'));
  const party = w.partyPeople();
  const out = w.playerTown();
  // breakfast
  if (!out && w.hasBuilding('inn') && !w.climbedToday) {
    if (w.ateToday) {
      const rb = w.restBonus();
      box.append(el('div', { class: 'good' }, `Ate the ${MEALS[w.ateToday].name.toLowerCase()}: +${rb.hp} HP, +${rb.mp} MP, +${rb.def} Def until you leave the tower.`));
    } else {
      box.append(el('div', { class: 'row' }, ...w.meals().map((m: MealId) => button(`${MEALS[m].name.replace(/ \(.*\)/, '')}: ${w.mealPrice(m)}c`, () => {
        const r = w.eat(m);
        message = r.ok ? '' : r.reason ?? '';
        saveWorld();
        render();
      }, { cls: 'small', disabled: !w.canEat() || w.player().coins < w.mealPrice(m), title: `Breakfast at the inn for the party (${party.length}). Rest Bonus until you leave the tower.` }))));
    }
  }
  // a travelling trader
  if (w.trader && !out) {
    const t = w.trader;
    const price = w.traderPrice(t);
    box.append(el('div', { class: 'notice' }, 'A trader off the ferry is selling: ', itemRow(t, w.playerHero(), `Buy ${price}c`, () => { const r = w.buy(t.id, 'trader'); message = r.ok ? `You buy the ${t.name}.` : r.reason ?? ''; saveWorld(); render(); }, { disabled: w.player().coins < price })));
  }
  if (w.sparBonus()) box.append(el('div', { class: 'good' }, `Sparred: +${w.sparBonus()} Damage until you leave the tower.`));
  // the climb
  const can = w.canEnterTower();
  box.append(el('div', { class: 'small' }, `Party: ${party.map((p) => (p.isPlayer ? 'you' : first(p))).join(', ')}${party.length < 4 ? ' (ask heroes to join from their panel)' : ''}`));
  box.append(button(can.ok ? 'Climb from floor 1' : can.reason ?? 'Not now', () => {
    selectedAbility = null;
    message = '';
    tripSummary = [];
    overlay = null;
    dialogue = [];
    learned = [];
    w.enterTower();
    saveWorld();
    render();
  }, { cls: 'primary', disabled: !can.ok }));
  // the night watch
  w.pickGuardDuty();
  const guards = w.guards().filter((p) => !w.party.includes(p.id));
  if (out) {
    const hs = w.residents(out.id).filter((p) => p.role === 'hero' && !p.isPlayer && p.assignment === 'guard');
    box.append(el('div', { class: 'small' }, hs.length ? `On guard tonight: ${hs.map(first).join(' and ')}.` : w.climbedToday ? `No hero is on guard in ${out.name} tonight.` : `You are here: if you stay out of the tower today, nothing dares come in tonight.`));
  } else box.append(guards.length
    ? el('div', { class: 'small' }, `On guard tonight: ${guards.map(first).join(' and ')}.`)
    : el('div', { class: 'warn' }, `No hero is on guard tonight${w.nightsUnguarded ? ` (${w.nightsUnguarded} night${w.nightsUnguarded === 1 ? '' : 's'} in a row)` : ''}. Things leak out of the tower at night.`));
  if (!w.climbedToday && !out) {
    box.append(button('Stand watch tonight', () => {
      selectedAbility = null;
      message = '';
      overlay = null;
      const b = w.standWatch();
      if (!b) { w.endDay(); overlay = 'report'; }
      saveWorld();
      render();
    }, { cls: 'small', title: 'Skip sleep and guard the palisade yourself. If something comes, you fight it. Only on a day you did not climb.' }));
  }
  // heroes
  const others = (out ? w.residents(out.id).filter((p) => p.role === 'hero') : w.heroes()).filter((p) => !p.isPlayer);
  if (others.length) {
    box.append(el('div', { class: 'tiny' }, 'Heroes: ', ...others.map((p) => {
      const a = el('a', { class: 'plink', href: '#' }, `${first(p)} (${p.hero ? heroLevel(p.hero) : 1}, ${w.party.includes(p.id) ? 'with you' : p.assignment})`);
      a.addEventListener('click', (e) => { e.preventDefault(); selectThing({ kind: 'person', id: p.id }); });
      return el('span', {}, a, ' ');
    })));
  }
  if (w.npcClimbsDone && w.climbReports.length) {
    box.append(el('div', { class: 'stack tight' }, ...w.climbReports.map((r) => el('div', { class: r.fell ? 'warn' : 'small' }, r.text))));
  }
  if (message) box.append(el('div', { class: 'note' }, message));
  // sleep
  const dues = upkeep(out ? out.level : w.town.level);
  box.append(button(w.time >= DINNER ? `Sleep (upkeep ${dues})` : `Skip to dinner and sleep (upkeep ${dues})`, () => {
    w.endDay();
    overlay = 'report';
    selected = selected?.kind === 'building' ? selected : null;
    dialogue = [];
    learned = [];
    message = '';
    saveWorld();
    render();
  }, { cls: 'small' }));
  // around town
  const recent = out ? [] : w.moments.filter((m) => m.day >= w.day - 1).slice(-6).reverse();
  if (recent.length) {
    box.append(el('h3', { style: 'margin-top:6px' }, 'Around town'));
    for (const m of recent) box.append(el('div', { class: `tiny${m.big ? ' good' : ''}` }, `${m.day === w.day ? '' : 'Yesterday '}${fmtTime(m.time)}: ${m.text}`));
  }
  return box;
}

// ---------- battle ----------

function battleBag(b: Battle): HTMLElement {
  const hero = b.hero;
  const st = b.equipStatus();
  const wearable = hero.inventory.filter((i) => canEquip(hero, i));
  const box = el('details', { class: 'battle-bag' });
  if (bagOpen) box.setAttribute('open', '');
  box.addEventListener('toggle', () => { bagOpen = box.open; });
  box.append(el('summary', {}, `${hero.name.split(' ')[0]}'s bag: ${hero.inventory.length}/${bagLimit(hero)}, ${wearable.length} wearable`));
  if (!hero.inventory.length) box.append(el('div', { class: 'muted' }, 'Empty.'));
  else box.append(el('div', { class: 'kbd' }, st.usable ? (st.costsAction ? 'Equipping takes this hero\'s action while enemies hunt you.' : 'No one is hunting you, so equipping is free.') : (st.reason ?? '')));
  const list = el('div', { class: 'bag-list' });
  for (const item of hero.inventory) {
    const ok = canEquip(hero, item);
    const cur = hero.equipment[item.slot];
    const btn = button(`${item.name} · ${SLOT_LABELS[item.slot]}`, () => {
      message = '';
      if (item.curse && isLocked(item) && cursedWarned !== item.id) {
        cursedWarned = item.id;
        message = `${item.name} is cursed (${describePenalty(item.curse.penalty).toLowerCase()}) and won't come off until you ${describeCurseGoal(item.curse)}. Click it again to put it on.`;
        render();
        return;
      }
      cursedWarned = null;
      act(() => {
        const res = b.heroEquip(item.id);
        if (!res.ok) message = res.reason;
      });
    }, { cls: `small ${rc(item)}`, disabled: !ok || !st.usable });
    withTooltip(btn, item, hero, ok ? (cur ? `Replaces ${cur.name}` : 'Fills an empty slot') : undefined);
    list.append(btn);
  }
  box.append(list);
  return box;
}

/** How hard the next floor's gloops would hit each living hero, so nobody walks up blind. */
function doorWarning(b: Battle): HTMLElement {
  const raw = enemyStats('gloop', b.floor + 1).stats.dmg;
  const parts = b.livingHeroes().map((u) => {
    const hit = mitigate(raw, u.stats.def);
    const share = hit / Math.max(1, u.maxHp);
    return { name: b.heroOf(u).name.split(' ')[0], hit, share, hp: u.hp };
  });
  const worst = parts.sort((a, c) => c.share - a.share)[0];
  const text = `On a usual floor ${b.floor + 1}, a gloop hits ${parts.map((x) => `${x.name} for about ${x.hit}`).join(', ')}. Each visit can be easier or harder (x0.5 to x1.25).`;
  const danger = worst && (worst.share >= 0.2 || worst.hit * 3 >= worst.hp);
  return el('div', { class: danger ? 'warn' : 'tiny', style: 'flex-basis:100%' }, danger ? `${text} ${worst.name} would not last long. Equip what you found, or go home.` : text);
}

/** When a hero is hurt on a tower floor: how far the blue orb is, against how close the nearest foe is. */
function runWarning(b: Battle): HTMLElement | string {
  if (b.guard || b.phase !== 'player' || b.bossDefeated) return '';
  const hurt = b.livingHeroes().filter((u) => u.hp < u.maxHp * 0.6);
  if (!hurt.length) return '';
  const foes = b.enemies().filter((e) => e.hp > 0);
  if (!foes.length) return '';
  // Steps to the orb around walls (other units ignored).
  const steps = new Map<string, number>();
  const q: Array<[number, number]> = [[b.startOrb.x, b.startOrb.y]];
  steps.set(`${b.startOrb.x},${b.startOrb.y}`, 0);
  while (q.length) {
    const [x, y] = q.shift()!;
    const d = steps.get(`${x},${y}`)!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, k = `${nx},${ny}`;
      if (nx < 0 || ny < 0 || nx >= WIDTH || ny >= HEIGHT || steps.has(k) || b.isWall(nx, ny)) continue;
      steps.set(k, d + 1);
      q.push([nx, ny]);
    }
  }
  const lines = hurt.map((u) => {
    const s = steps.get(`${u.x},${u.y}`) ?? 99;
    const turns = Math.max(1, Math.ceil(s / Math.max(1, u.stats.move)));
    const near = Math.min(...foes.map((e) => Math.abs(e.x - u.x) + Math.abs(e.y - u.y)));
    return `${b.heroOf(u).name.split(' ')[0]} is at ${Math.round((u.hp / u.maxHp) * 100)}% HP${s === 0 ? ', standing on the blue orb' : `: the blue orb is ${s} step${s === 1 ? '' : 's'} away (${turns} turn${turns === 1 ? '' : 's'})`}, the nearest foe ${near} tile${near === 1 ? '' : 's'}.`;
  });
  return el('div', { class: 'warn' }, `Time to think about running. ${lines.join(' ')} The longer you wait, the harder the run.`);
}

function potionRow(b: Battle): HTMLElement | string {
  const pot = b.hero.potions;
  if (!pot || pot.heal + pot.mana === 0) return '';
  const h = b.heroUnit();
  return el('div', { class: 'row' },
    pot.heal ? button(`Healing potion (${pot.heal})`, () => { message = ''; act(() => b.drinkPotion('heal')); }, { cls: 'small', disabled: h.acted || hasCurse(b.hero, 'noPotions'), title: hasCurse(b.hero, 'noPotions') ? 'A curse keeps you from drinking.' : 'Restore 40% HP. Uses your Action.' }) : '',
    pot.mana ? button(`Mana potion (${pot.mana})`, () => { message = ''; act(() => b.drinkPotion('mana')); }, { cls: 'small', disabled: h.acted || hasCurse(b.hero, 'noPotions'), title: hasCurse(b.hero, 'noPotions') ? 'A curse keeps you from drinking.' : 'Restore 40% MP. Uses your Action.' }) : '',
  );
}

function renderBattle(): void {
  const w = world!;
  const b = w.battle!;
  const h = b.heroUnit();
  hideScreen();
  side.hidden = false;

  const rows = el('div', { class: 'stack tight' },
    ...b.heroUnits().map((u) => {
      const hero = b.heroOf(u);
      const fallen = u.hp <= 0;
      const row = el('div', { class: `party-row${u.heroIdx === b.active ? ' active' : ''}${fallen ? ' fallen' : u.moved && u.acted ? ' spent' : ''}` },
        el('div', { class: 'row spread small' },
          el('b', {}, `${hero.name.split(' ')[0]} · ${CLASSES[hero.classId].name} ${heroLevel(hero)}`),
          fallen
            ? el('span', { class: 'tiny' }, 'fallen')
            : u.moved && u.acted
              ? el('span', { class: 'chip done' }, 'Done')
              : el('span', { class: 'row' }, el('span', { class: `chip move${u.moved ? ' used' : ''}` }, 'Move'), el('span', { class: `chip act${u.acted ? ' used' : ''}` }, 'Action')),
        ),
        el('div', { class: 'row spread tiny' }, el('span', {}, `HP ${u.hp}/${u.maxHp}`), el('span', {}, `MP ${u.mp}/${u.maxMp}`)),
        bar('hp', u.hp, u.maxHp),
        bar('mp', u.mp, u.maxMp),
      );
      if (!fallen) row.addEventListener('click', () => { if (b.selectHero(u.heroIdx!)) { selectedAbility = null; render(); } });
      return row;
    }),
  );

  let status = '';
  if (b.guard && b.phase === 'cleared' && w.raid === 'outskirts') status = 'The outskirts are clear. Push on to the heart, or go home.';
  else if (b.guard && b.phase === 'cleared' && w.raid) status = 'The heart is dead.';
  else if (b.guard && b.phase === 'cleared') status = 'The night is quiet again. The town will hear about this.';
  else if (b.phase === 'cleared') status = `Floor ${b.floor} cleared. Go home with everything, or take the door up. You recover 30% HP and MP on the stairs.`;
  else if (b.bossOrb) status = 'The boss is down. Open the chest, then step on the gold orb to clear the floor.';
  else status = `Turn ${b.turn}. Every hero gets one Move and one Action each turn, in either order (attack, then step back is fine). Commanding ${b.hero.name.split(' ')[0]}${b.heroUnits().length > 1 ? ': Tab or click to switch' : ''}. Space ends the turn for everyone.`;

  const atk = attackDef(b);
  const atkUsable = b.phase === 'player' && !b.heroActed && h.hp > 0;
  const atkBtn = button('', () => onAbility(atk), { disabled: !atkUsable, cls: selectedAbility?.id === 'attack' ? 'selected' : '', title: atk.description });
  atkBtn.append(el('span', {}, 'A. Attack'), el('small', {}, atkUsable ? `free · range ${atk.range}` : 'Already acted'));
  const abil = el('div', { class: 'abilities' },
    atkBtn,
    ...b.abilities().map((a, i) => {
      const st = b.abilityStatus(a);
      const btn = button('', () => onAbility(a), { disabled: !st.usable, cls: selectedAbility?.id === a.id ? 'selected' : '', title: `${a.description}${st.reason ? `\n${st.reason}` : ''}` });
      const cost = [a.mana ? `${a.mana} MP` : '', a.oncePerFloor ? 'once/floor' : a.cooldown ? `cd ${a.cooldown}` : '', a.target !== 'self' ? `range ${a.range}` : ''].filter(Boolean).join(' · ');
      btn.append(el('span', {}, `${i + 1}. ${a.name}`), el('small', {}, st.usable ? cost : st.reason ?? cost));
      return btn;
    }),
  );

  const log = el('div', { class: 'log' },
    ...b.log.filter((e) => e.text).slice(-40).map((e) => el('div', { class: e.kind }, e.text)),
  );

  const controls = el('div', { class: 'row' });
  if (b.phase === 'player') {
    controls.append(button('End turn (Space)', () => { selectedAbility = null; act(() => b.endTurn()); }, { cls: 'primary' }));
    if (b.onStartOrb()) {
      controls.append(b.guard
        ? button(w.raid ? 'Fall back and go home' : 'Fall back behind the palisade', () => { b.leave(); afterBattleAction(); }, { cls: 'warn-btn', title: w.raid ? 'Give up the fight and walk home.' : 'Give up the fight. What you found tonight is lost, and the rest of them get in.' })
        : button('Leave by the start orb', () => { b.leave(); afterBattleAction(); }, { cls: 'warn-btn', title: 'The whole party walks out. Everything found in the tower today is lost, even gear someone put on.' }));
    }
  } else if (b.phase === 'cleared' && b.guard && w.raid) {
    controls.append(button('Go home', () => { finishTrip(b); render(); }, { cls: 'primary' }));
    if (w.raid === 'outskirts') controls.append(button('Push on to the heart', () => { selectedAbility = null; message = ''; w.raidOn(); render(); }, { cls: 'warn-btn', title: 'The slime is thickest at the heart and drains harder. You recover 30% HP and MP on the way.' }));
  } else if (b.phase === 'cleared' && b.guard) {
    controls.append(button('Go back inside and sleep', () => { finishTrip(b); render(); }, { cls: 'primary' }));
  } else if (b.phase === 'cleared') {
    controls.append(
      button('Leave the tower with everything', () => { finishTrip(b); render(); }, { cls: 'primary' }),
      b.livingHeroes().length > 1 && !w.splitToday
        ? button("Split today's finds evenly", () => { const r = w.splitFinds(); message = r.text ?? r.reason ?? ''; render(); }, { title: 'Share everything found today by Value across the party. Keeping most of it yourself sours your companions.' })
        : '',
      doorWarning(b),
      button(`Take the door to floor ${b.floor + 1}`, () => {
        selectedAbility = null;
        message = '';
        w.climbOn();
        render();
      }),
    );
  }

  side.replaceChildren(
    el('div', {},
      el('h2', {}, w.raid === 'outskirts' ? `${w.corrupt.name}: the outskirts` : w.raid === 'heart' ? `${w.corrupt.name}: the heart` : w.raid === 'fountainHeart' ? 'The heart over the fountain' : b.guard ? 'Night watch at the palisade' : `Floor ${b.floor}${b.floor >= 5 ? `: ${bandOf(b.floor).name}` : ''}`),
      !b.guard && b.event ? el('div', { class: 'notice' }, { shrine: 'A shrine glows here. Stand beside it to take a blessing for the rest of the climb.', swarm: 'Swarm: many foes, each weaker than usual.', dark: 'Dark floor: you see only 3 tiles around your heroes.', vault: 'A vault stands here. Beat its elite guardian, then stand beside it to open it.' }[b.event]) : '',
      !b.guard && b.puzzle ? el('div', { class: 'notice' }, puzzleNotice(b)) : '',
      b.guard
        ? el('div', { class: 'small' }, w.raid ? `Beat every one of them. The blue orb is the way back.${b.aura ? ` You stand in the purple slime: it drains ${(b.aura.drain * 100).toFixed(1)}% HP each turn.` : ''}` : `Beat every one of them to keep the town safe. The blue orb is the gate: fall back there and they get in.${b.aura ? ` The slime is in the streets: it drains ${(b.aura.drain * 100).toFixed(1)}% HP each turn.` : ''}`)
        : el('div', { class: b.difficulty > 1.1 ? 'warn' : 'small' }, `This floor feels ${difficultyFeel(b.difficulty)} (x${b.difficulty.toFixed(2)}).`),
      b.guard ? '' : el('div', { class: 'tiny' }, `Tower time so far: ${w.tripHours.toFixed(1)} hours. Outside, it is ${w.clock()}.`),
    ),
    rows,
    el('div', { class: 'small muted' }, status),
    message ? el('div', { class: 'small', style: 'color:#ffcf7a' }, message) : '',
    selectedAbility ? el('div', { class: 'small', style: 'color:#e2b45a' }, `Choose a target for ${selectedAbility.name} (Esc to cancel).`) : '',
    h.hp > 0 && b.phase === 'player' ? abil : '',
    h.hp > 0 && b.phase === 'player' ? potionRow(b) : '',
    runWarning(b),
    b.shrineReady() ? el('div', { class: 'row' }, el('span', { class: 'small' }, 'The shrine offers:'), ...b.shrine!.options.map((o, i) => button(o.label, () => { b.takeBlessing(i); render(); }, { cls: 'small' }))) : '',
    battleBag(b),
    controls,
    b.traps.length ? el('div', { class: 'tiny' }, 'Faint squares are traps (spikes, snares, mana-draining glyphs). A lumen within 2 tiles shows them clearly.') : '',
    b.guard ? '' : el('div', { class: 'tiny' }, 'Blue orb: the way out, losing today\'s finds. Gold orb: appears when the boss falls; step on it to clear the floor.'),
    log,
  );
  log.scrollTop = log.scrollHeight;
}

// Test hook for automated browser checks.
(window as unknown as Record<string, unknown>).__tt = { world: () => world, render, smartTurn, finishTrip, Battle };

// Saved in the moment a fight ended (walked out, or everyone fell): go home as usual.
if (world?.phase === 'tower' && world.battle && (world.battle.phase === 'left' || world.battle.phase === 'lost')) finishTrip(world.battle);
render();
