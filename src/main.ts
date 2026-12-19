import Phaser from 'phaser';
import { CLASSES, canEquip, equip, heroLevel, totalStats, unequip, discard } from './core/hero';
import type { AbilityDef, Hero, HeroClassId } from './core/hero';
import { describeEffect } from './core/items';
import { Game } from './core/game';
import type { SaveData } from './core/game';
import { BUILDINGS, hasBuilding, heartyMealPrice, levelCost, restBonus, upkeep } from './core/town';
import type { Item } from './core/types';
import { INVENTORY_SLOTS, SLOTS, SLOT_LABELS } from './core/types';
import { BattleScene, VIEW_H, VIEW_W, snapshot } from './game/BattleScene';

const side = document.getElementById('side')!;
const screen = document.getElementById('screen')!;
const tooltip = document.getElementById('tooltip')!;

const SAVE_KEY = 'tower-and-town-save-v1';

let game: Game | null = loadGame();
let selectedAbility: AbilityDef | null = null;
let selectedIds = new Set<string>();
let message = '';
let confirmNewGame = false;
let bagOpen = false;

// ---------- saving ----------

function saveGame(): void {
  if (!game) return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(game.toSave()));
  } catch {
    // Storage can be unavailable (private mode, sandboxed pages). The game still plays.
  }
}

function loadGame(): Game | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    return Game.fromSave(JSON.parse(raw) as SaveData);
  } catch {
    return null;
  }
}

function clearSave(): void {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
}

// ---------- Phaser ----------

const scene = new BattleScene();
new Phaser.Game({
  type: Phaser.AUTO,
  width: VIEW_W,
  height: VIEW_H,
  parent: 'game',
  backgroundColor: '#15171c',
  scene: [],
  callbacks: {
    postBoot: (g) => {
      g.scene.add('battle', scene, true, {
        hooks: {
          getBattle: () => game?.battle ?? null,
          getSelectedAbility: () => selectedAbility,
          onTile,
        },
      });
    },
  },
});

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

const STAT_LABELS: Record<string, string> = {
  dmg: 'Damage', def: 'Defense', hp: 'Max HP', mp: 'Max MP', hit: 'Hit Chance', crit: 'Crit Chance',
  dodge: 'Dodge', magic: 'Magic Power', move: 'Movement',
};

function fmtStat(k: string, v: number): string {
  if (k === 'hit' || k === 'crit' || k === 'move') return `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
  return `${v >= 0 ? '+' : ''}${Math.round(v)}`;
}

function itemLines(item: Item): string[] {
  const lines = Object.entries(item.stats).filter(([, v]) => v).map(([k, v]) => `${STAT_LABELS[k]} ${fmtStat(k, v!)}`);
  for (const e of item.effects) lines.push(describeEffect(e));
  return lines;
}

function showTooltip(item: Item, ev: MouseEvent, extra?: string): void {
  tooltip.replaceChildren(
    el('div', { class: item.rarity === 'rare' ? 't-name t-rare' : 't-name' }, item.name),
    el('div', { class: 'muted' }, `${SLOT_LABELS[item.slot]} | Value ${item.value} | Floor ${item.floor}${item.rarity === 'rare' ? ' | Rare' : ''}`),
    ...itemLines(item).map((l) => el('div', {}, l)),
  );
  if (game?.hero && !canEquip(game.hero, item)) tooltip.append(el('div', { class: 'muted' }, `Needs level ${item.floor}`));
  if (extra) tooltip.append(el('div', { class: 'muted' }, extra));
  tooltip.hidden = false;
  moveTooltip(ev);
}

function moveTooltip(ev: MouseEvent): void {
  tooltip.style.left = `${ev.clientX + 14}px`;
  tooltip.style.top = `${ev.clientY + 14}px`;
}

function withTooltip(node: HTMLElement, item: Item, extra?: string): HTMLElement {
  node.addEventListener('mouseenter', (e) => showTooltip(item, e, extra));
  node.addEventListener('mousemove', moveTooltip);
  node.addEventListener('mouseleave', () => { tooltip.hidden = true; });
  return node;
}

function hideTooltip(): void { tooltip.hidden = true; }

function bagValue(hero: Hero): number {
  return hero.inventory.reduce((n, i) => n + i.value, 0);
}

// ---------- battle input ----------

/** Runs a battle action, then replays what happened step by step before updating the panel. */
function act(fn: () => void): void {
  const b = game?.battle;
  if (!b || scene.isPlaying()) return;
  const before = snapshot(b);
  const start = b.log.length;
  fn();
  const events = b.log.slice(start);
  renderBattleBusy();
  scene.play(events, before, afterBattleAction);
}

function onTile(x: number, y: number): void {
  const b = game?.battle;
  if (!b || b.phase !== 'player' || scene.isPlaying()) return;
  message = '';
  act(() => tileAction(b, x, y));
}

function tileAction(b: NonNullable<Game['battle']>, x: number, y: number): void {
  if (selectedAbility) {
    const ok = b.useAbility(selectedAbility.id, { x, y });
    if (!ok) message = selectedAbility.target === 'enemy' ? 'Pick an enemy in range.' : 'Pick a tile in range.';
    selectedAbility = null;
  } else {
    const u = b.unitAt(x, y);
    if (u && u.kind === 'enemy') {
      if (b.heroActed) message = 'You already acted this turn.';
      else if (!b.heroAttack(u.id)) message = 'Out of reach. Move closer first.';
    } else if (!b.heroMoved) {
      if (!b.heroMove(x, y)) message = "You can't walk there.";
    } else {
      message = 'You already moved this turn.';
    }
  }
}

function onAbility(a: AbilityDef): void {
  const b = game?.battle;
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
  if (game?.battle && (game.battle.phase === 'left' || game.battle.phase === 'lost')) {
    game.settleBattle();
    selectedIds.clear();
    saveGame();
  }
  render();
}

document.addEventListener('keydown', (e) => {
  const b = game?.battle;
  if (!b || b.phase !== 'player') return;
  if (e.key === 'Escape') { selectedAbility = null; render(); }
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); selectedAbility = null; act(() => b.endTurn()); }
  const n = Number(e.key);
  if (n >= 1 && n <= 4) {
    const a = b.abilities()[n - 1];
    if (a && b.abilityStatus(a).usable) onAbility(a);
  }
});

// ---------- screens ----------

function render(): void {
  scene.refresh();
  hideTooltip();
  if (!game) return renderTitle();
  if (game.phase === 'fallen') return renderFallen();
  if (game.battle) return renderBattle();
  return renderTown();
}

/** Name + class picker, used for the first hero and for every hero after. */
function heroForm(cta: string, onDone: (name: string, cls: HeroClassId) => void): HTMLElement {
  let picked: HeroClassId = 'bulwark';
  const nameInput = el('input', { type: 'text', value: 'Wren', maxlength: '20' });
  const pick = el('div', { class: 'class-pick' });
  const drawPick = () => {
    pick.replaceChildren(
      ...(Object.keys(CLASSES) as HeroClassId[]).map((id) => {
        const c = CLASSES[id];
        const b = button('', () => { picked = id; drawPick(); }, { cls: picked === id ? 'selected' : '' });
        b.append(el('h2', {}, c.name), el('p', {}, c.blurb), el('div', { class: 'muted' }, `Paths: ${c.paths.join(', ')}`));
        return b;
      }),
    );
  };
  drawPick();
  return el('div', { class: 'card' },
    el('h3', {}, 'Your hero'),
    nameInput,
    pick,
    button(cta, () => onDone(nameInput.value.trim() || 'Wren', picked), { cls: 'primary' }),
  );
}

function renderTitle(): void {
  screen.classList.add('show');
  side.hidden = true;
  screen.replaceChildren(
    el('h1', {}, 'Tower and Town'),
    el('p', { class: 'muted' }, 'Prototype, milestone 2: the town, its fountain, and heroes who come and go.'),
    heroForm('Begin', (name, cls) => {
      game = new Game(name, cls, (Date.now() ^ (Math.random() * 1e9)) >>> 0);
      saveGame();
      render();
    }),
    el('div', { class: 'card', style: 'margin-top:14px' },
      el('h3', {}, 'How to play'),
      el('p', {}, 'Each day: eat at the inn, climb the tower, then come home and donate loot to the fountain. At night the town pays upkeep from the fountain. Enough Value levels the town up and unlocks buildings. Too little and it slips a level.'),
      el('p', {}, 'In the tower you may move once and act once each turn, in any order. Click a blue tile to move, click an enemy to attack. Abilities: click one, then a target. Space ends your turn.'),
      el('p', {}, 'Your level is your highest floor cleared, and you can only wear gear from floors up to your level. Your bag holds 16 items. If your hero dies, they are gone for good, and the town carries on.'),
    ),
  );
}

function renderFallen(): void {
  const g = game!;
  screen.classList.add('show');
  side.hidden = true;
  const f = g.fallen[g.fallen.length - 1];
  screen.replaceChildren(
    el('h1', {}, `${f.name} has fallen`),
    el('p', {}, `${f.name} reached level ${f.level} and died on day ${f.day}. Everything they carried is lost with them.`),
    el('p', { class: 'muted' }, `${g.town.name} stands at level ${g.town.level} with ${g.town.reserve} Value in the fountain. About a week will pass before someone new arrives.`),
    heroForm('A new hero arrives', (name, cls) => {
      g.startNewHero(name, cls);
      message = `Day ${g.day}. ${name} arrives in ${g.town.name}.`;
      saveGame();
      render();
    }),
  );
}

function renderTown(): void {
  const g = game!;
  const hero = g.requireHero();
  const town = g.town;
  screen.classList.add('show');
  side.hidden = false;
  // Drop selections for items no longer in the bag.
  selectedIds = new Set([...selectedIds].filter((id) => hero.inventory.some((i) => i.id === id)));

  const isMorning = g.phase === 'morning';
  const nextCost = levelCost(town.level + 1);
  const dues = upkeep(town.level);

  // --- fountain ---
  const fountain = el('div', { class: 'card stack' },
    el('h3', {}, 'Fountain'),
    el('div', {}, `Reserve ${town.reserve} Value · upkeep ${dues} a night`),
    el('div', { class: 'muted' }, `Level ${town.level + 1} needs ${nextCost} left over after upkeep`),
    bar('gold', Math.max(0, town.reserve - dues), nextCost),
    town.reserve < dues ? el('div', { class: 'warn' }, `Short by ${dues - town.reserve}. Donate before nightfall or the town drops to level ${town.level - 1}.`) : '',
  );
  const r = g.lastReport;
  if (r) {
    const lines: string[] = [];
    if (r.short) lines.push(`Last night the fountain ran dry. The town fell to level ${r.levelAfter}.`);
    else lines.push(`Last night the town paid ${r.upkeepPaid} Value in upkeep.`);
    if (r.levelAfter > r.levelBefore) lines.push(`The town grew to level ${r.levelAfter}!`);
    if (r.gained.length) lines.push(`New: ${r.gained.join(', ')}.`);
    if (r.lost.length) lines.push(`Lost: ${r.lost.join(', ')}.`);
    fountain.append(el('div', { class: r.short || r.lost.length ? 'warn' : r.gained.length ? 'good' : 'note' }, lines.join(' ')));
  }

  // --- buildings ---
  const buildings = el('div', { class: 'card stack' },
    el('h3', {}, 'Buildings'),
    ...BUILDINGS.map((b) => el('div', { class: `building${town.level >= b.level ? '' : ' locked'}` },
      el('span', { class: 'pill' }, `L${b.level}`),
      el('span', {}, el('b', {}, b.name), ` · ${b.description}`),
    )),
  );

  // --- inn ---
  const cards: HTMLElement[] = [];
  if (hasBuilding(town, 'inn')) {
    const plain = restBonus(town, false);
    const hearty = restBonus(town, true);
    const fmt = (s: typeof plain) => `+${s.hp ?? 0} HP, +${s.mp ?? 0} MP, +${s.def ?? 0} Def`;
    const price = heartyMealPrice(town);
    const inn = el('div', { class: 'card stack' }, el('h3', {}, 'Inn'));
    if (g.ateToday) {
      inn.append(el('div', { class: 'good' }, `You ate a ${g.heartyToday ? 'hearty meal' : 'meal'}. Rest Bonus ${fmt(g.currentRestBonus())} until you exit the tower.`));
    } else if (!isMorning) {
      inn.append(el('div', { class: 'muted' }, 'The kitchen is closed until morning.'));
    } else {
      inn.append(
        el('div', { class: 'muted' }, 'A meal gives a Rest Bonus that lasts until you exit the tower. One meal a day.'),
        el('div', { class: 'row' },
          button(`Meal (free): ${fmt(plain)}`, () => { g.eat(false); saveGame(); render(); }, { cls: 'small' }),
          hasBuilding(town, 'market')
            ? button(`Hearty meal (${price} coins): ${fmt(hearty)}`, () => { g.eat(true); saveGame(); render(); }, { cls: 'small', disabled: hero.coins < price })
            : '',
        ),
      );
    }
    cards.push(inn);
  }

  // --- market ---
  if (hasBuilding(town, 'market')) {
    const mk = el('div', { class: 'card stack' }, el('h3', {}, 'Market'));
    if (!g.market.length) mk.append(el('div', { class: 'muted' }, 'Sold out until tomorrow.'));
    for (const item of g.market) {
      const price = g.marketPrice(item);
      const row = el('div', { class: 'row', style: 'align-items:center;justify-content:space-between' },
        withTooltip(el('span', { class: item.rarity === 'rare' ? 'rare-text' : '' }, `${item.name} (${SLOT_LABELS[item.slot]}, F${item.floor})`), item),
        button(`Buy ${price}c`, () => {
          const res = g.buy(item.id);
          message = res.ok ? `Bought ${item.name}.` : res.reason ?? '';
          saveGame();
          render();
        }, { cls: 'small', disabled: hero.coins < price }),
      );
      mk.append(row);
    }
    mk.append(el('div', { class: 'muted' }, 'Selling pays 60% of Value in coins, but feeds the fountain nothing.'));
    cards.push(mk);
  }

  // --- bag ---
  const bag = el('div', { class: 'bag' });
  for (let i = 0; i < INVENTORY_SLOTS; i++) {
    const item = hero.inventory[i];
    if (!item) { bag.append(el('div', { class: 'slot empty' }, '')); continue; }
    const locked = !canEquip(hero, item);
    const node = el('div', { class: `slot${item.rarity === 'rare' ? ' rare' : ''}${locked ? ' locked' : ''}${selectedIds.has(item.id) ? ' sel' : ''}` },
      el('div', { class: 'name' }, item.name),
      el('div', { class: 'muted' }, `F${item.floor} · V${item.value}`),
    );
    withTooltip(node, item);
    node.addEventListener('click', () => {
      if (selectedIds.has(item.id)) selectedIds.delete(item.id); else selectedIds.add(item.id);
      render();
    });
    bag.append(node);
  }

  const sel = hero.inventory.filter((i) => selectedIds.has(i.id));
  const selValue = sel.reduce((n, i) => n + i.value, 0);
  const one = sel.length === 1 ? sel[0] : null;
  const bagActions = el('div', { class: 'row', style: 'margin-top:8px' },
    button('Select all', () => { selectedIds = new Set(hero.inventory.map((i) => i.id)); render(); }, { cls: 'small', disabled: !hero.inventory.length }),
    button(sel.length ? `Donate ${sel.length} (Value ${selValue})` : 'Donate', () => {
      const v = g.depositItems(sel.map((i) => i.id));
      message = `Donated ${v} Value to the fountain.`;
      selectedIds.clear();
      saveGame();
      render();
    }, { cls: 'small primary', disabled: !sel.length }),
    button('Equip', () => {
      const res = equip(hero, one!.id);
      message = res.ok ? `Equipped ${one!.name}.` : res.reason;
      selectedIds.clear();
      saveGame();
      render();
    }, { cls: 'small', disabled: !one || !canEquip(hero, one), title: 'Select one item you can wear' }),
    hasBuilding(town, 'market')
      ? button(sel.length ? `Sell (${sel.reduce((n, i) => n + Math.max(1, Math.round(i.value * 0.6)), 0)}c)` : 'Sell', () => {
        let coins = 0;
        for (const i of sel) coins += g.sell(i.id);
        message = `Sold for ${coins} coins.`;
        selectedIds.clear();
        saveGame();
        render();
      }, { cls: 'small', disabled: !sel.length })
      : '',
    button('Discard', () => {
      for (const i of sel) discard(hero, i.id);
      selectedIds.clear();
      saveGame();
      render();
    }, { cls: 'small', disabled: !sel.length }),
  );

  const equipList = el('div', { class: 'equip-list' },
    ...SLOTS.map((slot) => {
      const item = hero.equipment[slot];
      const node = el('div', { class: `slot${item?.rarity === 'rare' ? ' rare' : ''}${item ? '' : ' empty'}` },
        el('span', { class: 'muted' }, SLOT_LABELS[slot]),
        el('span', { class: 'name' }, item ? item.name : '(empty)'),
      );
      if (item) {
        withTooltip(node, item, 'Click to unequip');
        node.addEventListener('click', () => {
          const res = unequip(hero, slot);
          message = res.ok ? '' : res.reason;
          saveGame();
          render();
        });
      }
      return node;
    }),
  );

  const remembered = g.fallen.length
    ? el('div', { class: 'card stack' },
      el('h3', {}, 'Remembered'),
      ...g.fallen.map((f) => el('div', { class: 'muted' }, `${f.name}, ${CLASSES[f.classId].name}, level ${f.level}, fell on day ${f.day}`)),
    )
    : '';

  screen.replaceChildren(
    el('div', { class: 'town-head' },
      el('h1', {}, `${town.name}`),
      el('span', { class: 'pill' }, `Town level ${town.level}`),
      el('span', { class: 'muted' }, `Day ${g.day} · ${isMorning ? 'Morning' : 'Evening'}`),
    ),
    message ? el('p', { class: 'note' }, message) : '',
    el('div', { class: 'cols' },
      el('div', { class: 'stack' }, fountain, ...cards, buildings),
      el('div', { class: 'stack' },
        el('div', { class: 'card' },
          el('h3', {}, `Bag ${hero.inventory.length}/${INVENTORY_SLOTS} · Value ${bagValue(hero)}`),
          bag,
          bagActions,
          el('p', { class: 'muted', style: 'margin-top:6px;font-size:12px' }, 'Click items to select them. Hover for details.'),
        ),
        el('div', { class: 'card' }, el('h3', {}, 'Equipped'), equipList),
        remembered,
      ),
    ),
  );

  // --- side panel ---
  const best = hero.highestCleared;
  const sidebits: Array<HTMLElement | string> = [
    el('div', {},
      el('h2', {}, `${hero.name}, ${CLASSES[hero.classId].name}`),
      el('div', { class: 'muted' }, `Level ${heroLevel(hero)} · Coins ${hero.coins}`),
    ),
    statBlock(totalStats(hero)),
  ];
  if (isMorning) {
    sidebits.push(el('div', {},
      el('h3', {}, 'Enter the tower'),
      button('Climb from floor 1', () => {
        message = '';
        selectedAbility = null;
        g.enterTower();
        saveGame();
        render();
      }, { cls: 'primary' }),
      el('p', { class: 'kbd', style: 'margin-top:6px' },
        `Every climb starts at floor 1. After each boss, climb on (you recover 30% HP and MP on the stairs) or head home. ${best ? `Your best is floor ${best}; clearing floor ${best + 1} raises you to level ${best + 1}.` : 'Clearing a floor sets your level.'} One trip a day.`),
      hasBuilding(town, 'inn') && !g.ateToday ? el('p', { class: 'kbd' }, 'Tip: eat at the inn first.') : '',
    ));
    sidebits.push(button(`Skip the tower and end the day (upkeep ${dues})`, () => {
      g.endDay();
      message = '';
      saveGame();
      render();
    }, { cls: 'small' }));
  } else {
    sidebits.push(el('div', { class: 'stack' },
      el('h3', {}, 'Evening'),
      el('div', { class: 'muted' }, 'Donate what you can spare. When you sleep, the fountain pays upkeep.'),
      button(`End the day (upkeep ${dues})`, () => {
        g.endDay();
        message = '';
        saveGame();
        render();
      }, { cls: 'primary' }),
    ));
  }
  sidebits.push(el('div', { style: 'margin-top:auto' },
    button(confirmNewGame ? 'Click again to erase this world' : 'New game', () => {
      if (!confirmNewGame) { confirmNewGame = true; render(); return; }
      confirmNewGame = false;
      clearSave();
      game = null;
      message = '';
      render();
    }, { cls: confirmNewGame ? 'small warn-btn' : 'small' }),
  ));
  side.replaceChildren(...sidebits);
  if (confirmNewGame) setTimeout(() => { if (confirmNewGame) { confirmNewGame = false; render(); } }, 4000);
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

/** Your bag during a climb: click gear you can wear to put it on. */
function battleBag(b: NonNullable<Game['battle']>): HTMLElement {
  const hero = b.hero;
  const st = b.equipStatus();
  const wearable = hero.inventory.filter((i) => canEquip(hero, i));
  const box = el('details', { class: 'battle-bag' });
  if (bagOpen) box.setAttribute('open', '');
  box.addEventListener('toggle', () => { bagOpen = box.open; });
  box.append(el('summary', {}, `Bag: ${wearable.length} item${wearable.length === 1 ? '' : 's'} you can wear`));
  if (!hero.inventory.length) box.append(el('div', { class: 'muted' }, 'Empty.'));
  else box.append(el('div', { class: 'kbd' }, st.usable ? (st.costsAction ? 'Equipping takes your action while enemies hunt you.' : 'No one is hunting you, so equipping is free.') : (st.reason ?? '')));
  const list = el('div', { class: 'bag-list' });
  for (const item of hero.inventory) {
    const ok = canEquip(hero, item);
    const cur = hero.equipment[item.slot];
    const btn = button(`${item.name} · ${SLOT_LABELS[item.slot]}`, () => {
      message = '';
      act(() => {
        const res = b.heroEquip(item.id);
        if (!res.ok) message = res.reason;
      });
    }, { cls: `small${item.rarity === 'rare' ? ' rare-text' : ''}`, disabled: !ok || !st.usable });
    withTooltip(btn, item, ok ? (cur ? `Replaces ${cur.name}` : 'Fills an empty slot') : undefined);
    list.append(btn);
  }
  box.append(list);
  return box;
}

/** While a turn replays: same panel, buttons off. */
function renderBattleBusy(): void {
  for (const btn of side.querySelectorAll('button')) btn.disabled = true;
}

function renderBattle(): void {
  const g = game!;
  const b = g.battle!;
  const hero = g.requireHero();
  const h = b.heroUnit();
  screen.classList.remove('show');
  side.hidden = false;

  const status = b.phase !== 'player'
    ? ''
    : b.bossDefeated
      ? 'Floor cleared. Walk next to the chest to open it, then climb on or head home.'
      : `Turn ${b.turn} · ${b.heroMoved ? 'moved' : 'move available'} · ${b.heroActed ? 'acted' : 'action available'}`;

  const abil = el('div', { class: 'abilities' },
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

  const bonus = b.bonus;
  const bonusText = [bonus.hp ? `+${bonus.hp} HP` : '', bonus.mp ? `+${bonus.mp} MP` : '', bonus.def ? `+${bonus.def} Def` : ''].filter(Boolean).join(', ');
  const bagFull = hero.inventory.length >= INVENTORY_SLOTS;

  side.replaceChildren(
    el('div', {},
      el('h2', {}, `Floor ${b.floor}`),
      el('div', { class: 'muted' }, `${hero.name} · Level ${heroLevel(hero)} · Bag ${hero.inventory.length}/${INVENTORY_SLOTS} (Value ${bagValue(hero)}) · Coins ${hero.coins}`),
      bonusText ? el('div', { class: 'good', style: 'font-size:12px' }, `Trip bonus: ${bonusText}`) : '',
      bagFull ? el('div', { class: 'warn', style: 'font-size:12px' }, 'Your bag is full. New loot will be left behind.') : '',
    ),
    el('div', {},
      el('div', { class: 'row', style: 'justify-content:space-between;font-size:13px' }, el('span', {}, 'HP'), el('span', {}, `${h.hp}/${h.maxHp}`)),
      bar('hp', h.hp, h.maxHp),
      el('div', { class: 'row', style: 'justify-content:space-between;font-size:13px;margin-top:4px' }, el('span', {}, 'MP'), el('span', {}, `${h.mp}/${h.maxMp}`)),
      bar('mp', h.mp, h.maxMp),
    ),
    el('div', { class: 'muted', style: 'font-size:13px' }, status),
    message ? el('div', { style: 'font-size:13px;color:#ffcf7a' }, message) : '',
    selectedAbility ? el('div', { style: 'font-size:13px;color:#e2b45a' }, `Choose a target for ${selectedAbility.name} (Esc to cancel).`) : '',
    abil,
    battleBag(b),
    el('div', { class: 'row' },
      button('End turn (Space)', () => { selectedAbility = null; act(() => b.endTurn()); }, { disabled: b.phase !== 'player', cls: 'primary' }),
      b.bossDefeated
        ? button(`Climb to floor ${b.floor + 1}`, () => {
          selectedAbility = null;
          message = '';
          g.climb();
          render();
        }, { disabled: b.phase !== 'player', title: 'Keep going. You recover 30% of your HP and MP on the stairs.' })
        : '',
      button(b.bossDefeated ? 'Exit, head home' : 'Leave early', () => { b.leave(); afterBattleAction(); }, {
        disabled: !b.canLeave(),
        title: b.canLeave() ? (b.bossDefeated ? 'Head home with your loot.' : 'Keep your loot, but this floor stays uncleared.') : "You can't leave while enemies are hunting you.",
      }),
    ),
    log,
  );
  log.scrollTop = log.scrollHeight;
}


render();
