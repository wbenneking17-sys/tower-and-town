import Phaser from 'phaser';
import { CLASSES, canEquip, discard, equip, heroLevel, totalStats, unequip } from './core/hero';
import type { AbilityDef, HeroClassId } from './core/hero';
import { describeEffect } from './core/items';
import { Game } from './core/game';
import type { Item } from './core/types';
import { INVENTORY_SLOTS, SLOTS, SLOT_LABELS } from './core/types';
import { BattleScene, VIEW_H, VIEW_W, snapshot } from './game/BattleScene';

const side = document.getElementById('side')!;
const screen = document.getElementById('screen')!;
const tooltip = document.getElementById('tooltip')!;

let game: Game | null = null;
let selectedAbility: AbilityDef | null = null;
let selectedItemId: string | null = null;
let message = '';
let fallen: { name: string; level: number } | null = null;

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

function bar(kind: 'hp' | 'mp', cur: number, max: number): HTMLElement {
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

function showTooltip(item: Item, ev: MouseEvent): void {
  tooltip.replaceChildren(
    el('div', { class: item.rarity === 'rare' ? 't-name t-rare' : 't-name' }, item.name),
    el('div', { class: 'muted' }, `${SLOT_LABELS[item.slot]} | Value ${item.value} | Floor ${item.floor}${item.rarity === 'rare' ? ' | Rare' : ''}`),
    ...itemLines(item).map((l) => el('div', {}, l)),
  );
  if (game && !canEquip(game.hero, item)) tooltip.append(el('div', { class: 'muted' }, `Needs level ${item.floor}`));
  tooltip.hidden = false;
  moveTooltip(ev);
}

function moveTooltip(ev: MouseEvent): void {
  tooltip.style.left = `${ev.clientX + 14}px`;
  tooltip.style.top = `${ev.clientY + 14}px`;
}

function withTooltip(node: HTMLElement, item: Item): HTMLElement {
  node.addEventListener('mouseenter', (e) => showTooltip(item, e));
  node.addEventListener('mousemove', moveTooltip);
  node.addEventListener('mouseleave', () => { tooltip.hidden = true; });
  return node;
}

// ---------- input ----------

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
  const b = game?.battle;
  if (b?.phase === 'lost' && game) {
    fallen = { name: game.hero.name, level: heroLevel(game.hero) };
  }
  if (b?.phase === 'left' && game) {
    game.exitTower();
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
  if (fallen) return renderFallen();
  if (!game) return renderTitle();
  if (game.battle) return renderBattle();
  return renderCamp();
}

function renderTitle(): void {
  screen.classList.add('show');
  side.hidden = true;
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
  screen.replaceChildren(
    el('h1', {}, 'Tower and Town'),
    el('p', { class: 'muted' }, 'Prototype, milestone 1: tower combat, loot and gear. The town arrives in milestone 2.'),
    el('div', { class: 'card' },
      el('h3', {}, 'Your hero'),
      nameInput,
      pick,
      button('Begin', () => {
        const name = nameInput.value.trim() || 'Wren';
        game = new Game(name, picked, (Date.now() ^ (Math.random() * 1e9)) >>> 0);
        render();
      }, { cls: 'primary' }),
    ),
    el('div', { class: 'card', style: 'margin-top:14px' },
      el('h3', {}, 'How to play'),
      el('p', {}, 'Each turn you may move once and act once (attack or use an ability), in any order. Click a blue tile to move, click an enemy to attack. Abilities: click one, then click a target. Space ends your turn.'),
      el('p', {}, 'Your level is your highest floor cleared, and you can only wear gear from floors up to your level. Your bag holds 16 items. If your hero dies, they are gone for good.'),
    ),
  );
}

function renderFallen(): void {
  screen.classList.add('show');
  side.hidden = true;
  const f = fallen!;
  screen.replaceChildren(
    el('h1', {}, `${f.name} has fallen`),
    el('p', {}, `They reached level ${f.level}. In the full game, a new hero arrives later and finds the town as ${f.name} left it.`),
    button('Start a new hero', () => { fallen = null; game = null; render(); }, { cls: 'primary' }),
  );
}

function renderCamp(): void {
  const g = game!;
  const hero = g.hero;
  screen.classList.add('show');
  side.hidden = false;
  const stats = totalStats(hero);

  // equipment + bag on the main screen
  const equipList = el('div', { class: 'equip-list' },
    ...SLOTS.map((slot) => {
      const item = hero.equipment[slot];
      const node = el('div', { class: `slot${item?.rarity === 'rare' ? ' rare' : ''}${item ? '' : ' empty'}` },
        el('span', { class: 'muted' }, SLOT_LABELS[slot]),
        el('span', { class: 'name' }, item ? item.name : '(empty)'),
      );
      if (item) {
        withTooltip(node, item);
        node.title = 'Click to unequip';
        node.addEventListener('click', () => {
          const r = unequip(hero, slot);
          message = r.ok ? '' : r.reason;
          tooltip.hidden = true;
          render();
        });
      }
      return node;
    }),
  );

  const bag = el('div', { class: 'bag' });
  for (let i = 0; i < INVENTORY_SLOTS; i++) {
    const item = hero.inventory[i];
    if (!item) { bag.append(el('div', { class: 'slot empty' }, '')); continue; }
    const locked = !canEquip(hero, item);
    const node = el('div', { class: `slot${item.rarity === 'rare' ? ' rare' : ''}${locked ? ' locked' : ''}${selectedItemId === item.id ? ' sel' : ''}` },
      el('div', { class: 'name' }, item.name),
      el('div', { class: 'muted' }, `F${item.floor} · V${item.value}`),
    );
    withTooltip(node, item);
    node.addEventListener('click', () => { selectedItemId = selectedItemId === item.id ? null : item.id; render(); });
    bag.append(node);
  }

  const sel = hero.inventory.find((i) => i.id === selectedItemId);
  const selActions = sel
    ? el('div', { class: 'row' },
        button(`Equip ${sel.name}`, () => {
          const r = equip(hero, sel.id);
          message = r.ok ? `Equipped ${sel.name}.` : r.reason;
          selectedItemId = null;
          tooltip.hidden = true;
          render();
        }, { disabled: !canEquip(hero, sel) }),
        button('Discard', () => { discard(hero, sel.id); selectedItemId = null; tooltip.hidden = true; render(); }),
      )
    : el('p', { class: 'muted' }, 'Click an item in your bag to equip or discard it. Hover for details.');

  const bagValue = hero.inventory.reduce((n, i) => n + i.value, 0);
  screen.replaceChildren(
    el('h1', {}, 'Outside the tower'),
    el('p', { class: 'muted' }, 'The town and its fountain arrive in milestone 2. For now, sort your gear and pick a floor.'),
    message ? el('p', {}, message) : '',
    el('div', { class: 'cols' },
      el('div', { class: 'card' }, el('h3', {}, 'Equipped'), equipList),
      el('div', { class: 'card' },
        el('h3', {}, `Bag ${hero.inventory.length}/${INVENTORY_SLOTS} · total Value ${bagValue}`),
        bag,
        el('div', { style: 'margin-top:8px' }, selActions),
      ),
    ),
  );

  // side panel: hero summary + floor select
  const maxF = g.maxEnterableFloor();
  side.replaceChildren(
    el('div', {},
      el('h2', {}, `${hero.name}, ${CLASSES[hero.classId].name}`),
      el('div', { class: 'muted' }, `Level ${heroLevel(hero)} · Coins ${hero.coins}`),
    ),
    statBlock(stats),
    el('div', {},
      el('h3', {}, 'Enter the tower'),
      el('div', { class: 'floors' },
        ...Array.from({ length: maxF }, (_, i) => i + 1).map((f) =>
          button(`${f}`, () => { message = ''; selectedAbility = null; g.enterFloor(f); screen.classList.remove('show'); render(); },
            { cls: f === maxF ? 'primary' : '', title: f === maxF ? 'New floor' : 'Replay a cleared floor' })),
      ),
      el('p', { class: 'kbd', style: 'margin-top:6px' }, `Floor ${maxF} is new. Clearing it raises you to level ${maxF}.`),
    ),
  );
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

/** While a turn replays: same panel, buttons off. */
function renderBattleBusy(): void {
  for (const btn of side.querySelectorAll('button')) btn.disabled = true;
}

function renderBattle(): void {
  const g = game!;
  const b = g.battle!;
  const h = b.heroUnit();
  screen.classList.remove('show');
  side.hidden = false;

  const status = b.phase !== 'player'
    ? ''
    : b.bossDefeated
      ? 'Floor cleared. Walk next to the chest to open it, then take the exit.'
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

  const bagValue = g.hero.inventory.reduce((n, i) => n + i.value, 0);
  side.replaceChildren(
    el('div', {},
      el('h2', {}, `Floor ${b.floor}`),
      el('div', { class: 'muted' }, `${g.hero.name} · Level ${heroLevel(g.hero)} · Bag ${g.hero.inventory.length}/${INVENTORY_SLOTS} (Value ${bagValue}) · Coins ${g.hero.coins}`),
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
    el('div', { class: 'row' },
      button('End turn (Space)', () => { selectedAbility = null; act(() => b.endTurn()); }, { disabled: b.phase !== 'player', cls: 'primary' }),
      button(b.bossDefeated ? 'Exit the tower' : 'Leave early', () => { b.leave(); afterBattleAction(); }, {
        disabled: !b.canLeave(),
        title: b.canLeave() ? (b.bossDefeated ? 'Head home with your loot.' : 'Keep your loot, but this floor resets.') : "You can't leave while enemies are hunting you.",
      }),
    ),
    log,
  );
  log.scrollTop = log.scrollHeight;
}

render();
