// Circuit-generation menu: a post-vehicle-selection screen that lets the room
// (solo) or the server-designated player (mp) pick the circuit's biome(s),
// seed + length, decoration density and difficulty. The server validates and
// re-broadcasts the config; the client only renders and edits it.
//
// Passive module driven by the game loop: update(input) -> action
// ('confirm' | 'back' | null), draw(ctx, w, h), handleClick(x, y) for mouse
// nav, and a `config` getter. MP: `setDecider(bool)` toggles editability and
// sets the synced countdown deadline (ms since epoch) for the top banner.
//
// Pure view + navigation logic; no world construction.
import { BIOMES, BIOME_NAMES, BIOME_SHORT, LENGTHS, chainBiomes, difficultyParams, makeConfig, randomConfig } from './circuitgen.js';
import { roundRectPath } from './utils.js';
import { fmtTime } from './records.js';
import { RepeatTracker, holdSteps } from './repeat.js';

// Field indices.
const FIELDS = ['biome', 'length', 'seed', 'density', 'difficulty'];
const FIELD_LABELS = {
  biome: 'Biome',
  length: 'Longueur',
  seed: 'Seed',
  density: 'Densité décor',
  difficulty: 'Difficulté',
};

const LENGTH_NAMES = ['court', 'moyen', 'long'];
const LENGTH_VALUES = [LENGTHS.short, LENGTHS.medium, LENGTHS.long];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class CircuitMenu {
  constructor() {
    this.mode = 'solo'; // 'solo' | 'mp'
    this.isDecider = true;       // mp: am I the server-designated decider?
    this.deadline = 0;           // mp: absolute countdown deadline (ms), 0 = none
    this.editable = true;        // mp spectators: false
    this.cursor = 0;             // selected field index
    // M2 : auto-répétition — curseur de champ (↑/W, ↓/S) et ajustement de
    // valeur (←/A, →/D). Tab reste front-only (il partage la branche ↑).
    this._repCursorUp = new RepeatTracker();
    this._repCursorDown = new RepeatTracker();
    this._repAdjustL = new RepeatTracker();
    this._repAdjustR = new RepeatTracker();

    // Live config being edited. All values are plain data; the caller reads
    // `config` and hands it to the server (mp) or creates the world (solo).
    this.config = makeConfig({ seed: (Math.random() * 0x7fffffff) | 0 });

    // Existing records for the displayed circuit (read-only card). Filled by
    // setRecords() — localStorage in solo, the server store in mp.
    this.records = null;

    // Mouse hit regions, rebuilt on each draw.
    this.hitZones = [];
  }

  // Records list for the current circuit (entries best-first: {name, time, date}).
  setRecords(entries) {
    this.records = Array.isArray(entries) ? entries : null;
  }

  // ---- state -------------------------------------------------------------------

  setConfig(config) {
    this.config = makeConfig(config);
  }

  // MP: mark this client as the decider (editable) or a spectator (read-only).
  setDecider(isDecider, deadline) {
    this.isDecider = !!isDecider;
    this.editable = !!isDecider;
    this.deadline = deadline || 0;
  }

  setMode(mode) {
    this.mode = mode === 'mp' ? 'mp' : 'solo';
  }

  // Randomize all four knobs from a fresh RNG draw.
  randomize() {
    this.setConfig(randomConfig(Math.random));
  }

  // Read the current chained biomes for display.
  chain() {
    return this.config.biomes;
  }

  // Length index 0..2 for display.
  lengthIndex() {
    const l = this.config.length;
    if (l < 8500) return 0;
    if (l < 11500) return 1;
    return 2;
  }

  // ---- values -------------------------------------------------------------------

  _setLength(idx) {
    this.config.length = LENGTH_VALUES[clamp(idx, 0, LENGTH_VALUES.length - 1)];
    this.config.biomes = chainBiomes(this.config.length, this.config.seed);
  }

  _setDensity(v) { this.config.density = clamp(v, 0, 1); }
  _setDifficulty(v) { this.config.difficulty = clamp(v, 0, 1); }

  // ---- navigation ---------------------------------------------------------------

  update(input, now = performance.now()) {
    if (input.wasPressed('Escape')) return 'back';
    if (input.wasPressed('Enter')) return this.editable ? 'confirm' : null;
    if (input.wasPressed('KeyR') && this.editable) return 'randomize';

    // M2 : auto-répétition — on évalue tous les trackers chaque frame pour que
    // l'état de maintien reste juste, même si une branche en déclenche une autre.
    const upSteps = holdSteps(this._repCursorUp, input, now, ['ArrowUp', 'KeyW']);
    const downSteps = holdSteps(this._repCursorDown, input, now, ['ArrowDown', 'KeyS']);
    const leftSteps = this.editable ? holdSteps(this._repAdjustL, input, now, ['ArrowLeft', 'KeyA']) : 0;
    const rightSteps = this.editable ? holdSteps(this._repAdjustR, input, now, ['ArrowRight', 'KeyD']) : 0;

    if (upSteps > 0) {
      this.cursor = ((this.cursor - upSteps) % FIELDS.length + FIELDS.length) % FIELDS.length;
      return null;
    }
    if (downSteps > 0) {
      this.cursor = (this.cursor + downSteps) % FIELDS.length;
      return null;
    }

    if (input.wasPressed('ArrowUp') || input.wasPressed('KeyW') || input.wasPressed('Tab')) {
      this.cursor = (this.cursor + FIELDS.length - 1) % FIELDS.length;
      return null;
    }
    if (input.wasPressed('ArrowDown') || input.wasPressed('KeyS') || input.wasPressed('Tab')) {
      // Prefer Down; Tab handled by branch above only when arrow keys absent.
      if (input.wasPressed('ArrowDown') || input.wasPressed('KeyS')) {
        this.cursor = (this.cursor + 1) % FIELDS.length;
      }
      return null;
    }
    if (!this.editable) return null;

    const field = FIELDS[this.cursor];
    if (leftSteps > 0) { for (let i = 0; i < leftSteps; i++) this._adjust(field, -1); return 'edited'; }
    if (rightSteps > 0) { for (let i = 0; i < rightSteps; i++) this._adjust(field, +1); return 'edited'; }

    if (input.wasPressed('ArrowLeft') || input.wasPressed('KeyA')) return this._adjust(field, -1);
    if (input.wasPressed('ArrowRight') || input.wasPressed('KeyD')) return this._adjust(field, +1);
    return null;
  }

  _adjust(field, dir) {
    if (field === 'biome') {
      // Cycle the primary biome; keep the chain distinct and length-appropriate.
      const cur = BIOMES.indexOf(this.config.biomes[0]);
      const next = (cur + dir + BIOMES.length) % BIOMES.length;
      const base = chainBiomes(this.config.length, this.config.seed);
      const chain = [BIOMES[next]];
      for (const b of base) { if (b !== BIOMES[next] && !chain.includes(b)) chain.push(b); }
      while (chain.length < base.length) {
        const cand = BIOMES.find((b) => !chain.includes(b));
        if (!cand) break;
        chain.push(cand);
      }
      this.config.biomes = chain;
      return 'edited';
    }
    if (field === 'length') {
      const idx = this.lengthIndex() + dir;
      this._setLength(idx);
      return 'edited';
    }
    if (field === 'seed') {
      this.config.seed = (this.config.seed + dir * 7919) >>> 0;
      this.config.biomes = chainBiomes(this.config.length, this.config.seed);
      return 'edited';
    }
    if (field === 'density') {
      this._setDensity(this.config.density + dir * 0.1);
      return 'edited';
    }
    if (field === 'difficulty') {
      this._setDifficulty(this.config.difficulty + dir * 0.1);
      return 'edited';
    }
    return null;
  }

  // ---- mouse ---------------------------------------------------------------------

  handleClick(x, y) {
    // Priority: buttons first (confirm/back/randomize), then fields, then value arrows.
    for (const zone of this.hitZones) {
      if (zone.type === 'back' && x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h) return 'back';
      if (zone.type === 'confirm' && this.editable && x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h) return 'confirm';
      if (zone.type === 'randomize' && this.editable && x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h) return 'randomize';
    }
    for (const zone of this.hitZones) {
      if (zone.type === 'field' && x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h) {
        this.cursor = zone.index;
        return null;
      }
    }
    for (const zone of this.hitZones) {
      if (zone.type === 'value' && this.editable && x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h) {
        return this._adjust(zone.field, zone.dir);
      }
    }
    return null;
  }

  // ---- render -------------------------------------------------------------------

  draw(ctx, w, h) {
    this.hitZones = [];
    // Backdrop over the (already drawn) track.
    ctx.save();
    ctx.fillStyle = 'rgba(6,8,12,0.86)';
    ctx.fillRect(0, 0, w, h);
    this._drawBackdrop(ctx, w, h);

    // Synced countdown at the top (mp only, while the window is open).
    const mp = this.mode === 'mp';
    if (mp && this.deadline > 0) {
      const left = Math.max(0, this.deadline - Date.now());
      if (left > 0) {
        ctx.fillStyle = 'rgba(245,166,35,0.14)';
        ctx.fillRect(0, 0, w, 46);
        ctx.fillStyle = '#f5a623';
        ctx.font = 'bold 22px "Courier New", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const secs = Math.ceil(left / 1000);
        ctx.fillText(
          this.editable
            ? `SÉLECTE DU CIRCUIT — tu es le maître du circuit — ${secs}s`
            : `SÉLECTION DU CIRCUIT — en cours — ${secs}s`,
          w / 2, 23
        );
      }
    }

    // Title
    const titleY = mp && this.deadline > 0 ? 78 : 64;
    ctx.fillStyle = '#f5a623';
    ctx.font = 'bold 30px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('CIRCUIT', w / 2, titleY);
    ctx.fillStyle = '#8b93a7';
    ctx.font = '13px "Courier New", monospace';
    ctx.fillText(this.editable ? 'choisis le circuit à partir des réglages' : 'choix en cours par le maître du circuit', w / 2, titleY + 22);

    // Field cards. On short screens (phone landscape) the fixed 74px cards
    // overflow past the bottom — compact them so everything fits.
    const cardW = Math.min(520, w * 0.62);
    const cardX = (w - cardW) / 2;
    const cardY = titleY + 42;
    const fieldH = h < 560 ? 52 : 74;
    const gap = h < 560 ? 6 : 10;

    for (let i = 0; i < FIELDS.length; i++) {
      const y = cardY + i * (fieldH + gap);
      const selected = i === this.cursor;
      ctx.fillStyle = selected ? 'rgba(245,166,35,0.10)' : 'rgba(255,255,255,0.035)';
      roundRectPath(ctx, cardX, y, cardW, fieldH, 10);
      ctx.fill();
      ctx.strokeStyle = selected ? '#f5a623' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = selected ? 2 : 1;
      ctx.stroke();
      this.hitZones.push({ type: 'field', index: i, x: cardX, y, w: cardW, h: fieldH });

      // label
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = selected ? '#f5a623' : '#aeb6c6';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillText(FIELD_LABELS[FIELDS[i]].toUpperCase(), cardX + 18, y + 18);

      // value (or read-only text)
      this._drawValue(ctx, FIELDS[i], cardX, y, cardW, fieldH, selected);
    }

    // Records card (read-only, all modes): the existing records for the
    // configured circuit. The caller keeps it in sync with the config.
    {
      const y = cardY + FIELDS.length * (fieldH + gap);
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      roundRectPath(ctx, cardX, y, cardW, fieldH, 10);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#aeb6c6';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillText('RECORDS CIRCUIT', cardX + 18, y + 18);
      const recs = this.records || [];
      if (recs.length === 0) {
        ctx.fillStyle = '#8b93a7';
        ctx.font = '13px "Courier New", monospace';
        ctx.fillText('aucun record pour ce circuit — sois le premier !', cardX + 18, y + 46);
      } else {
        ctx.fillStyle = '#cfd6e6';
        ctx.font = '13px "Courier New", monospace';
        // Never index past the array: with exactly 1 record recs[1] is
        // undefined and the throw would kill the game loop (see frame guard).
        for (let i = 0; i < Math.min(2, recs.length); i++) {
          const r = recs[i];
          const extra = recs.length > 2 && i === 1 ? `  (+${recs.length - 2})` : '';
          ctx.fillText(`${i + 1}. ${fmtTime(r.time)} — ${r.name} · ${r.date}${extra}`, cardX + 18, y + 38 + i * 18);
        }
      }
    }

    // Buttons: randomize (solo + decider), back, confirm. Anchored to the
    // bottom of the screen on short viewports so they are always reachable.
    const flowBtnY = cardY + (FIELDS.length + 1) * (fieldH + gap) + 14;
    const btnY = Math.min(flowBtnY, h - 58);
    if (this.editable) {
      const randBtn = { x: cardX, y: btnY, w: 140, h: 44 };
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      roundRectPath(ctx, randBtn.x, randBtn.y, randBtn.w, randBtn.h, 8); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#cfd6e6'; ctx.font = 'bold 13px "Courier New", monospace'; ctx.textAlign = 'center';
      ctx.fillText('🎲 Aléatoire', randBtn.x + randBtn.w / 2, randBtn.y + randBtn.h / 2 + 1);
      this.hitZones.push({ type: 'randomize', x: randBtn.x, y: randBtn.y, w: randBtn.w, h: randBtn.h });
    }
    const confBtn = { x: cardX + cardW - 150, y: btnY, w: 150, h: 44 };
    ctx.fillStyle = this.editable ? '#f5a623' : 'rgba(255,255,255,0.10)';
    roundRectPath(ctx, confBtn.x, confBtn.y, confBtn.w, confBtn.h, 8); ctx.fill();
    ctx.fillStyle = this.editable ? '#1a1206' : '#8b93a7';
    ctx.font = 'bold 14px "Courier New", monospace'; ctx.textAlign = 'center';
    ctx.fillText(this.editable ? 'CONFIRMER ✓' : 'EN COURS…', confBtn.x + confBtn.w / 2, confBtn.y + confBtn.h / 2 + 1);
    this.hitZones.push({ type: 'confirm', x: confBtn.x, y: confBtn.y, w: confBtn.w, h: confBtn.h });

    // Back button (bottom-left corner) — solo only; in MP the window is server-side
    if (!mp) {
      const backBtn = { x: 18, y: h - 62, w: 96, h: 40 };
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      roundRectPath(ctx, backBtn.x, backBtn.y, backBtn.w, backBtn.h, 8); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#cfd6e6'; ctx.font = 'bold 13px "Courier New", monospace'; ctx.textAlign = 'center';
      ctx.fillText('← Retour', backBtn.x + backBtn.w / 2, backBtn.y + backBtn.h / 2 + 1);
      this.hitZones.push({ type: 'back', x: backBtn.x, y: backBtn.y, w: backBtn.w, h: backBtn.h });
    }

    ctx.restore();
  }

  // Read-only/read-only value column
  _drawValue(ctx, field, cardX, y, cardW, fieldH, selected) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 18px "Courier New", monospace';

    const chain = this.chain();
    let text = '';
    if (field === 'biome') text = chain.map((b) => BIOME_SHORT[b] || b).join(' → ');
    else if (field === 'length') text = `${LENGTH_NAMES[this.lengthIndex()]}  ·  ${this.config.length}u`;
    else if (field === 'seed') text = `#${this.config.seed}`;
    else if (field === 'density') text = `${Math.round(this.config.density * 100)}%`;
    else if (field === 'difficulty') {
      const d = this.config.difficulty;
      text = `${d.toFixed(2)}  ·  ${d < 0.34 ? 'facile' : d < 0.67 ? 'moyen' : 'dur'}`;
    }

    const labelX = cardX + 18;
    const valueY = y + fieldH / 2 + 8;
    ctx.fillStyle = selected ? '#f5a623' : '#cfd6e6';
    ctx.fillText(text, labelX, valueY);

    // Arrows for the active field (editable only)
    if (selected && this.editable) {
      const arrowY = valueY;
      const leftBtn = { x: cardX + cardW - 118, y: arrowY - 14, w: 44, h: 28 };
      const rightBtn = { x: cardX + cardW - 66, y: arrowY - 14, w: 44, h: 28 };
      ctx.fillStyle = 'rgba(245,166,35,0.16)';
      roundRectPath(ctx, leftBtn.x, leftBtn.y, leftBtn.w, leftBtn.h, 6); ctx.fill();
      roundRectPath(ctx, rightBtn.x, rightBtn.y, rightBtn.w, rightBtn.h, 6); ctx.fill();
      ctx.fillStyle = '#f5a623'; ctx.font = 'bold 15px "Courier New", monospace'; ctx.textAlign = 'center';
      ctx.fillText('‹', leftBtn.x + leftBtn.w / 2, arrowY + 1);
      ctx.fillText('›', rightBtn.x + rightBtn.w / 2, arrowY + 1);
      this.hitZones.push({ type: 'value', field, dir: -1, x: leftBtn.x, y: leftBtn.y, w: leftBtn.w, h: leftBtn.h });
      this.hitZones.push({ type: 'value', field, dir: +1, x: rightBtn.x, y: rightBtn.y, w: rightBtn.w, h: rightBtn.h });
    }
  }

  // Decorative backdrop + difficulty hint bar under the title.
  _drawBackdrop(ctx, w, h) {
    // Faint vertical grid + a small "circuit" glyph
    ctx.strokeStyle = 'rgba(255,255,255,0.03)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  }
}

