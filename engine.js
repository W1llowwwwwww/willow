/*
 * Furnace · 核心引擎
 * ------------------------------------------------------------------
 * 纯逻辑、无 DOM / Canvas 依赖：浏览器与 Node 模拟器运行同一份代码。
 *  - 浏览器：new EmberEngine.Run({ seed, fx: true })
 *  - Node ：const { Run } = require('../js/engine.js')
 *
 * 所有随机行为都来自 this._rand()（由 seed 决定），其余随机只用于视觉，
 * 因此给定 seed + 输入序列 + 升级选择，模拟结果可完全复现。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'));
  } else {
    root.EmberEngine = factory(root.EMBER_CONFIG);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (CONFIG) {
  'use strict';

  const TAU = Math.PI * 2;

  /* ============================ 工具函数 ============================ */

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 升到下一级所需经验（level 为当前等级） */
  function xpNeed(level) {
    const L = CONFIG.leveling;
    const n = level - 1;
    return Math.round(L.xpBase + L.xpSlope * n + L.xpQuad * n * n);
  }

  /** 敌人生命倍率：t 为秒 */
  function hpMultAt(tSec) {
    const t = tSec / 60;
    const S = CONFIG.scaling;
    return 1 + S.hpLin * t + S.hpQuad * t * t;
  }

  /** 敌人伤害倍率：t 为秒 */
  function dmgMultAt(tSec) {
    const S = CONFIG.scaling;
    return 1 + S.dmgLin * (tSec / 60);
  }

  /** 当前生效的波次 */
  function waveAt(tSec) {
    let cur = CONFIG.waves[0];
    for (let i = 0; i < CONFIG.waves.length; i++) {
      if (CONFIG.waves[i].from <= tSec) cur = CONFIG.waves[i]; else break;
    }
    return cur;
  }

  function damageReduction(armor) {
    return armor / (armor + CONFIG.stats.armorK);
  }

  function weightedKeys(weights) {
    const ks = Object.keys(weights);
    let total = 0;
    for (let i = 0; i < ks.length; i++) total += weights[ks[i]];
    return { keys: ks, total };
  }

  const WEAPON_BY_ID = {};
  CONFIG.weapons.forEach(function (w) { WEAPON_BY_ID[w.id] = w; });
  const PASSIVE_BY_ID = {};
  CONFIG.passives.forEach(function (p) { PASSIVE_BY_ID[p.id] = p; });

  /** 武器等级面板的文字摘要（供 UI 与数值表共用） */
  function statText(weaponId, level) {
    const w = WEAPON_BY_ID[weaponId];
    const st = w.levels[level - 1];
    switch (w.kind) {
      case 'dart':
        return '伤害 ' + st.dmg + ' · 间隔 ' + st.cd.toFixed(2) + 's · 弹体 ' + st.count + (st.pierce > 0 ? ' · 穿透 ' + st.pierce : '');
      case 'halo':
        return '每跳 ' + st.dmg + ' · 间隔 ' + st.tick.toFixed(2) + 's · 半径 ' + st.radius + ' · 焚弹 ' + st.burnMax;
      case 'orbit':
        return '伤害 ' + st.dmg + ' · 星体 ' + st.count + ' · 半径 ' + st.radius + ' · 触发间隔 ' + st.hitCd.toFixed(2) + 's';
      case 'chain':
        return '伤害 ' + st.dmg + ' · 间隔 ' + st.cd.toFixed(2) + 's · 目标 ' + st.targets + ' · 跳跃 ' + st.jump;
      default:
        return '';
    }
  }

  /* ============================ Run ============================ */

  class Run {
    constructor(options) {
      options = options || {};
      this.cfg = CONFIG;
      this.seed = (options.seed === undefined ? 1 : options.seed) >>> 0;
      this.rng = mulberry32(this.seed);
      this.fxOn = options.fx !== false;
      this.timelineOn = options.timeline !== false;
      this.nextId = 1;
      this.eventIndex = 0;

      const P = CONFIG.player;
      const s = {
        seed: this.seed,
        time: 0,
        tick: 0,
        ended: false,
        result: null,
        endTime: 0,
        player: {
          x: 0, y: 0, r: P.radius,
          hp: P.maxHp, maxHp: P.maxHp,
          level: 1, xp: 0, xpNeed: xpNeed(1),
          pendingLevelUps: 0,
          iframe: 0, hurt: 0
        },
        weapons: {},
        passives: {},
        derived: null,
        enemies: [],
        shots: [],
        eShots: [],
        pickups: [],
        pendingChoices: null,
        fx: [],
        notice: { seq: 0, text: '', sub: '' },
        levelTimes: [],
        choiceLog: [],
        spawnBudget: 0,
        nextSampleTime: 1,
        timeline: [],
        flags: { bossSpawned: false, bossDead: false, eliteSpawned: false, eliteDead: false },
        bossId: null,
        stats: {
          kills: 0, eliteKills: 0,
          damageDealt: 0, damageTaken: 0, healed: 0, xpCollected: 0,
          byWeapon: {},
          damageBySource: {},
          shotsBurned: 0,
          lastHitSource: null,
          bossSpawnTime: null, bossDownTime: null, eliteSpawnTime: null
        }
      };
      CONFIG.weapons.forEach(function (w) {
        s.stats.byWeapon[w.id] = { dmg: 0, kills: 0 };
      });
      CONFIG.passives.forEach(function (p) { s.passives[p.id] = 0; });
      this.state = s;
      this._recompute();
      this._addWeapon(CONFIG.rules.startingWeapon, 1);
    }

    /* ------------------------- 基础访问 ------------------------- */

    _rand() { return this.rng(); }
    _randRange(a, b) { return a + (b - a) * this.rng(); }

    _recompute() {
      const s = this.state;
      const st = CONFIG.stats;
      const might = 1 + st.mightPerLevel * s.passives.might + st.magnetMight * s.passives.magnet;
      const haste = 1 + st.hastePerLevel * s.passives.haste;
      const armor = st.armorPerLevel * s.passives.armor;
      const speed = CONFIG.player.speed * (1 + st.swiftPerLevel * s.passives.swift);
      const pickupRadius = CONFIG.player.pickupRadius * (1 + st.magnetPerLevel * s.passives.magnet);
      s.derived = {
        might: might,
        haste: haste,
        armor: armor,
        speed: speed,
        pickupRadius: pickupRadius,
        damageReduction: damageReduction(armor)
      };
    }

    _addWeapon(id, level) {
      this.state.weapons[id] = { level: level || 1, cd: 0 };
    }

    _notice(text, sub) {
      const s = this.state;
      s.notice = { seq: s.notice.seq + 1, text: text, sub: sub || '' };
    }

    _fx(obj) {
      if (this.fxOn) this.state.fx.push(obj);
    }

    /* ------------------------- 升级选项 ------------------------- */

    getChoices() {
      const s = this.state;
      if (s.player.pendingLevelUps <= 0) return [];
      if (s.pendingChoices) return s.pendingChoices;

      const pool = [];
      const held = Object.keys(s.weapons).length;
      for (let i = 0; i < CONFIG.weapons.length; i++) {
        const w = CONFIG.weapons[i];
        const have = s.weapons[w.id];
        if (!have) {
          if (held < CONFIG.player.maxWeapons) {
            pool.push({ key: 'weapon-new:' + w.id, kind: 'weapon-new', id: w.id, level: 1 });
          }
        } else if (have.level < w.levels.length) {
          pool.push({ key: 'weapon-up:' + w.id, kind: 'weapon-up', id: w.id, level: have.level + 1 });
        }
      }
      for (let i = 0; i < CONFIG.passives.length; i++) {
        const ps = CONFIG.passives[i];
        const lv = s.passives[ps.id] || 0;
        if (lv < ps.max) pool.push({ key: 'passive:' + ps.id, kind: 'passive', id: ps.id, level: lv + 1 });
      }

      // Fisher-Yates 洗牌后取前 3 个 → 等价于均匀无放回抽样
      const arr = pool.slice();
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(this._rand() * (i + 1));
        const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      }
      const picked = arr.slice(0, 3);
      let healN = 0;
      while (picked.length < 3) {
        picked.push({ key: 'heal:' + (++healN), kind: 'heal', id: 'heal', level: 1 });
      }

      const choices = picked.map(function (o) { return decorateChoice(s, o); });
      s.pendingChoices = choices;
      return choices;
    }

    applyChoice(choiceOrKey) {
      const s = this.state;
      if (!s.pendingChoices) return false;
      let opt = choiceOrKey;
      if (typeof choiceOrKey === 'string') {
        opt = null;
        for (let i = 0; i < s.pendingChoices.length; i++) {
          if (s.pendingChoices[i].key === choiceOrKey) { opt = s.pendingChoices[i]; break; }
        }
      }
      if (!opt || opt.key === undefined) return false;

      const p = s.player;
      if (opt.kind === 'weapon-new') {
        if (!s.weapons[opt.id] && Object.keys(s.weapons).length < CONFIG.player.maxWeapons) {
          this._addWeapon(opt.id, 1);
        } else {
          return false;
        }
      } else if (opt.kind === 'weapon-up') {
        const w = s.weapons[opt.id];
        if (!w || opt.level !== w.level + 1) return false;
        w.level = opt.level;
      } else if (opt.kind === 'passive') {
        const def = PASSIVE_BY_ID[opt.id];
        if (!def || s.passives[opt.id] >= def.max) return false;
        s.passives[opt.id] += 1;
        if (opt.id === 'vigor') {
          p.maxHp = CONFIG.player.maxHp + CONFIG.stats.vigorHpPerLevel * s.passives.vigor;
          this._heal(CONFIG.stats.vigorHpPerLevel);
        }
      } else if (opt.kind === 'heal') {
        this._heal(p.maxHp * 0.30);
      } else {
        return false;
      }

      s.choiceLog.push({
        t: Math.round(s.time * 100) / 100,
        key: opt.key,
        kind: opt.kind,
        id: opt.id,
        level: opt.level,
        title: opt.title || ''
      });
      s.player.pendingLevelUps = Math.max(0, s.player.pendingLevelUps - 1);
      s.pendingChoices = null;
      this._recompute();
      return true;
    }

    /* ------------------------- 主更新 ------------------------- */

    update(dt, input) {
      const s = this.state;
      if (s.ended) return;
      if (s.player.pendingLevelUps > 0) return;
      if (!(dt > 0)) return;
      if (dt > 0.05) dt = 0.05;

      s.time += dt;
      s.tick += 1;
      const p = s.player;
      if (p.iframe > 0) p.iframe = Math.max(0, p.iframe - dt);
      if (p.hurt > 0) p.hurt = Math.max(0, p.hurt - dt);

      // 玩家移动
      let ix = input && input.x ? input.x : 0;
      let iy = input && input.y ? input.y : 0;
      const il = Math.sqrt(ix * ix + iy * iy);
      if (il > 1) { ix /= il; iy /= il; }
      p.x += ix * s.derived.speed * dt;
      p.y += iy * s.derived.speed * dt;

      this._updateSpawns(dt);
      this._updateWeapons(dt);
      if (!s.ended) this._updateShots(dt);
      if (!s.ended) this._updateEnemies(dt);
      if (!s.ended) this._updateEnemyShots(dt);
      if (!s.ended) this._updatePickups(dt);
      this._cleanup();
      this._sampleTimeline();
      if (!s.ended && s.time >= CONFIG.rules.maxTime) this._end('timeout');
      if (s.ended && !s.summary) this._end(s.result || 'timeout');
    }

    _end(result) {
      const s = this.state;
      if (s.ended && s.summary) return;
      s.ended = true;
      s.result = result;
      s.endTime = s.time;
      s.summary = this.getSummary();
    }

    /* ------------------------- 刷怪 / 事件 ------------------------- */

    _updateSpawns(dt) {
      const s = this.state;
      // 剧本事件（精英 / 首领）
      while (this.eventIndex < CONFIG.events.length && s.time >= CONFIG.events[this.eventIndex].t) {
        const ev = CONFIG.events[this.eventIndex++];
        for (let k = 0; k < ev.count; k++) {
          const ang = -Math.PI / 2 + (k - (ev.count - 1) / 2) * 0.5;
          this._spawnEnemy(ev.enemy, s.player.x + Math.cos(ang) * ev.dist, s.player.y + Math.sin(ang) * ev.dist);
        }
        this._notice(ev.label, ev.sub || '');
      }

      const wave = waveAt(s.time);
      let rate = wave.rate;
      if (s.flags.bossSpawned && !s.flags.bossDead) rate *= CONFIG.rules.bossRateMul;
      s.spawnBudget += rate * dt;
      if (s.spawnBudget > 6) s.spawnBudget = 6;
      while (s.spawnBudget >= 1) {
        s.spawnBudget -= 1;
        if (s.enemies.length >= CONFIG.rules.maxEnemies) continue;
        const wk = weightedKeys(wave.weights);
        let r = this._rand() * wk.total;
        let type = wk.keys[wk.keys.length - 1];
        for (let i = 0; i < wk.keys.length; i++) {
          r -= wave.weights[wk.keys[i]];
          if (r <= 0) { type = wk.keys[i]; break; }
        }
        const ang = this._rand() * TAU;
        const dist = CONFIG.rules.spawnMin + this._rand() * (CONFIG.rules.spawnMax - CONFIG.rules.spawnMin);
        this._spawnEnemy(type, s.player.x + Math.cos(ang) * dist, s.player.y + Math.sin(ang) * dist);
      }
    }

    _spawnEnemy(typeId, x, y) {
      const s = this.state;
      const def = CONFIG.enemies[typeId];
      const hpMul = def.scales ? hpMultAt(s.time) : 1;
      const dmgMul = def.scales ? dmgMultAt(s.time) : 1;
      if (this.fxOn && def.boss) {
        this._notice(def.name + ' 降临', '击败首领即可完成试炼');
      }
      const e = {
        id: this.nextId++,
        type: typeId,
        x: x, y: y,
        hp: def.hp * hpMul, maxHp: def.hp * hpMul,
        r: def.r, speed: def.speed,
        dmg: def.dmg * dmgMul,
        xp: def.xp,
        atkCd: 0,
        orbitCd: 0,
        hitFlash: 0,
        dead: false,
        isElite: !!def.elite,
        isBoss: !!def.boss
      };
      if (def.ranged) e.shootCd = 0.6 + this._rand() * 1.8;
      if (def.boss) {
        e.shootCd = 2.8;
        e.summonCd = 7.0;
        e.bossT = 0;
        e.enraged = false;
        s.bossId = e.id;
        s.flags.bossSpawned = true;
        s.stats.bossSpawnTime = s.time;
      }
      if (def.elite) {
        s.flags.eliteSpawned = true;
        s.stats.eliteSpawnTime = s.time;
      }
      s.enemies.push(e);
      return e;
    }

    /* ------------------------- 武器 ------------------------- */

    _nearestEnemy(x, y, maxDist) {
      const es = this.state.enemies;
      let best = null, bestD = maxDist ? maxDist * maxDist : Infinity;
      for (let i = 0; i < es.length; i++) {
        const e = es[i];
        if (e.dead) continue;
        const dx = e.x - x, dy = e.y - y;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = e; }
      }
      return best;
    }

    _updateWeapons(dt) {
      const s = this.state, p = s.player;
      const might = s.derived.might, haste = s.derived.haste;

      // 1) 灰烬飞刃：直线弹道
      const dartW = s.weapons.dart;
      if (dartW) {
        const def = WEAPON_BY_ID.dart;
        const st = def.levels[dartW.level - 1];
        dartW.cd -= dt * haste;
        let guard = 0;
        while (dartW.cd <= 0 && guard++ < 4) {
          const target = this._nearestEnemy(p.x, p.y, 1300);
          if (!target) { dartW.cd = 0.12; break; }
          const baseAng = Math.atan2(target.y - p.y, target.x - p.x);
          const speed = 860;
          for (let i = 0; i < st.count; i++) {
            const off = i - (st.count - 1) / 2;
            const ang = baseAng + off * 0.035;
            const perp = baseAng + Math.PI / 2;
            s.shots.push({
              id: this.nextId++,
              kind: 'dart',
              x: p.x + Math.cos(perp) * off * 10,
              y: p.y + Math.sin(perp) * off * 10,
              vx: Math.cos(ang) * speed,
              vy: Math.sin(ang) * speed,
              r: 5,
              dmg: st.dmg * might,
              pierce: st.pierce,
              life: 1.15,
              hit: [],
              dead: false
            });
          }
          dartW.cd += st.cd;
        }
      }

      // 2) 灼烧光环：周期 AOE
      const haloW = s.weapons.halo;
      if (haloW) {
        const def = WEAPON_BY_ID.halo;
        const st = def.levels[haloW.level - 1];
        haloW.cd -= dt * haste;
        let guard = 0;
        while (haloW.cd <= 0 && guard++ < 4) {
          haloW.cd += st.tick;
          this._fx({ kind: 'halo', x: p.x, y: p.y, r: st.radius, color: def.color });
          for (let i = 0; i < s.enemies.length; i++) {
            const e = s.enemies[i];
            if (e.dead) continue;
            const dx = e.x - p.x, dy = e.y - p.y;
            const rr = st.radius + e.r;
            if (dx * dx + dy * dy <= rr * rr) {
              this._damageEnemy(e, st.dmg * might, 'halo');
              if (s.ended) return;
            }
          }
          // 光环脉冲焚尽少量进入范围的敌方弹幕
          let burned = 0;
          for (let i = 0; i < s.eShots.length && burned < st.burnMax; i++) {
            const sh = s.eShots[i];
            if (sh.dead) continue;
            const bx = sh.x - p.x, by = sh.y - p.y;
            if (bx * bx + by * by <= st.radius * st.radius) {
              sh.dead = true;
              burned += 1;
              s.stats.shotsBurned += 1;
              this._fx({ kind: 'burn', x: sh.x, y: sh.y });
            }
          }
        }
      }

      // 3) 星轨回旋：环绕星体
      const orbitW = s.weapons.orbit;
      if (orbitW) {
        const def = WEAPON_BY_ID.orbit;
        const st = def.levels[orbitW.level - 1];
        const theta = s.time * st.omega;
        for (let k = 0; k < st.count; k++) {
          const a = theta + (k * TAU) / st.count;
          const ox = p.x + Math.cos(a) * st.radius;
          const oy = p.y + Math.sin(a) * st.radius;
          for (let i = 0; i < s.enemies.length; i++) {
            const e = s.enemies[i];
            if (e.dead || e.orbitCd > 0) continue;
            const dx = e.x - ox, dy = e.y - oy;
            const rr = def.orbRadius + e.r;
            if (dx * dx + dy * dy <= rr * rr) {
              e.orbitCd = st.hitCd / haste;
              this._damageEnemy(e, st.dmg * might, 'orbit');
              if (s.ended) return;
            }
          }
        }
      }

      // 4) 连锁雷火：自动索敌 + 跳跃
      const chainW = s.weapons.chain;
      if (chainW) {
        const def = WEAPON_BY_ID.chain;
        const st = def.levels[chainW.level - 1];
        chainW.cd -= dt * haste;
        let guard = 0;
        while (chainW.cd <= 0 && guard++ < 3) {
          const first = this._nearestEnemy(p.x, p.y, st.range);
          if (!first) { chainW.cd = 0.15; break; }
          chainW.cd += st.cd;
          const pts = [{ x: p.x, y: p.y }];
          const hit = {};
          let cur = first;
          let jumps = st.targets;
          while (cur && jumps-- > 0) {
            hit[cur.id] = true;
            pts.push({ x: cur.x, y: cur.y });
            this._damageEnemy(cur, st.dmg * might, 'chain');
            if (s.ended) return;
            // 找下一个未命中的最近敌人
            let next = null, best = st.jump * st.jump;
            for (let i = 0; i < s.enemies.length; i++) {
              const e = s.enemies[i];
              if (e.dead || hit[e.id]) continue;
              const dx = e.x - cur.x, dy = e.y - cur.y;
              const d = dx * dx + dy * dy;
              if (d < best) { best = d; next = e; }
            }
            cur = next;
          }
          this._fx({ kind: 'chain', pts: pts, color: def.color });
        }
      }
    }

    _updateShots(dt) {
      const s = this.state;
      for (let i = 0; i < s.shots.length; i++) {
        const sh = s.shots[i];
        if (sh.dead) continue;
        sh.life -= dt;
        if (sh.life <= 0) { sh.dead = true; continue; }
        sh.x += sh.vx * dt;
        sh.y += sh.vy * dt;
        for (let j = 0; j < s.enemies.length; j++) {
          const e = s.enemies[j];
          if (e.dead) continue;
          const dx = e.x - sh.x, dy = e.y - sh.y;
          const rr = e.r + sh.r;
          if (dx * dx + dy * dy > rr * rr) continue;
          if (sh.hit.indexOf(e.id) !== -1) continue;
          sh.hit.push(e.id);
          this._damageEnemy(e, sh.dmg, sh.kind);
          if (s.ended) return;
          if (sh.pierce > 0) sh.pierce -= 1;
          else { sh.dead = true; break; }
        }
      }
    }

    /* ------------------------- 敌人 ------------------------- */

    _updateEnemies(dt) {
      const s = this.state, p = s.player;
      const count = s.enemies.length;
      for (let i = 0; i < count; i++) {
        const e = s.enemies[i];
        if (e.dead) continue;
        const def = CONFIG.enemies[e.type];
        if (e.orbitCd > 0) e.orbitCd -= dt;
        if (e.hitFlash > 0) e.hitFlash -= dt;
        if (e.atkCd > 0) e.atkCd -= dt;

        const dx = p.x - e.x, dy = p.y - e.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.000001;

        if (def.ranged) {
          // 术士：保持距离并射击
          if (d > def.range) { e.x += dx / d * e.speed * dt; e.y += dy / d * e.speed * dt; }
          else if (d < def.keepMin) { e.x -= dx / d * e.speed * 0.9 * dt; e.y -= dy / d * e.speed * 0.9 * dt; }
          else { e.x += -dy / d * e.speed * 0.55 * dt; e.y += dx / d * e.speed * 0.55 * dt; }
          e.shootCd -= dt;
          if (e.shootCd <= 0 && d < 480) {
            e.shootCd = def.shootInterval;
            const ang = Math.atan2(dy, dx) + (this._rand() - 0.5) * 0.06;
            s.eShots.push({
              id: this.nextId++, kind: 'wisp',
              x: e.x + Math.cos(ang) * e.r, y: e.y + Math.sin(ang) * e.r,
              vx: Math.cos(ang) * def.shotSpeed, vy: Math.sin(ang) * def.shotSpeed,
              r: def.shotRadius, dmg: e.dmg, life: 5, color: def.color, dead: false
            });
          }
        } else if (def.boss) {
          e.bossT += dt;
          const chase = e.enraged ? 1.15 : 1;
          e.x += dx / d * e.speed * chase * dt;
          e.y += dy / d * e.speed * chase * dt;
          if (!e.enraged && e.bossT >= def.enrageAt) {
            e.enraged = true;
            this._notice(def.name + ' · 狂暴', '弹幕更密，召唤更快');
            this._fx({ kind: 'enrage', x: e.x, y: e.y });
          }
          e.shootCd -= dt;
          if (e.shootCd <= 0) {
            const n = def.bullets;
            const base = e.bossT * 0.55;
            for (let k = 0; k < n; k++) {
              const ang = base + (k * TAU) / n;
              s.eShots.push({
                id: this.nextId++, kind: 'boss',
                x: e.x + Math.cos(ang) * e.r, y: e.y + Math.sin(ang) * e.r,
                vx: Math.cos(ang) * def.shotSpeed, vy: Math.sin(ang) * def.shotSpeed,
                r: 8, dmg: def.shotDmg, life: 7, color: def.color, dead: false
              });
            }
            e.shootCd = def.shootInterval * (e.enraged ? def.enrageShootMul : 1);
            this._fx({ kind: 'ring', x: e.x, y: e.y, r: e.r });
          }
          e.summonCd -= dt;
          if (e.summonCd <= 0) {
            for (let k = 0; k < def.summonCount; k++) {
              const ang = this._rand() * TAU;
              const rr = e.r + 20 + this._rand() * 80;
              const pool = def.summonPool;
              const type = pool[Math.floor(this._rand() * pool.length)];
              this._spawnEnemy(type, e.x + Math.cos(ang) * rr, e.y + Math.sin(ang) * rr);
            }
            e.summonCd = def.summonInterval * (e.enraged ? def.enrageSummonMul : 1);
          }
        } else {
          e.x += dx / d * e.speed * dt;
          e.y += dy / d * e.speed * dt;
        }

        // 近战接触伤害
        if (!def.ranged) {
          const cdx = p.x - e.x, cdy = p.y - e.y;
          const rr = e.r + p.r + 2;
          if (cdx * cdx + cdy * cdy <= rr * rr && e.atkCd <= 0) {
            e.atkCd = 0.8;
            this._hurtPlayer(e.dmg, 'melee:' + e.type);
            if (s.ended) return;
          }
        }

        // 远离战场的敌人回收
        const ex = p.x - e.x, ey = p.y - e.y;
        const despawn = CONFIG.rules.despawnRadius;
        if (!def.boss && ex * ex + ey * ey > despawn * despawn) e.dead = true;
      }
    }

    _updateEnemyShots(dt) {
      const s = this.state, p = s.player;
      const orbitW = s.weapons.orbit;
      const orbitSt = orbitW ? WEAPON_BY_ID.orbit.levels[orbitW.level - 1] : null;
      const orbitTheta = orbitSt ? s.time * orbitSt.omega : 0;
      for (let i = 0; i < s.eShots.length; i++) {
        const sh = s.eShots[i];
        if (sh.dead) continue;
        sh.life -= dt;
        if (sh.life <= 0) { sh.dead = true; continue; }
        sh.x += sh.vx * dt;
        sh.y += sh.vy * dt;
        const dx = p.x - sh.x, dy = p.y - sh.y;
        // 星轨的防御价值：星体撞毁接触到的弹幕（光环的焚弹在脉冲时结算）
        let burned = false;
        if (orbitSt) {
          const rr = orbitSt.radius;
          const orbR = WEAPON_BY_ID.orbit.orbRadius;
          for (let k = 0; k < orbitSt.count; k++) {
            const a = orbitTheta + (k * TAU) / orbitSt.count;
            const ox = p.x + Math.cos(a) * rr, oy = p.y + Math.sin(a) * rr;
            const bx = sh.x - ox, by = sh.y - oy;
            const rr2 = orbR + sh.r + WEAPON_BY_ID.orbit.bulletBlockPadding;
            if (bx * bx + by * by <= rr2 * rr2) { burned = true; break; }
          }
        }
        if (burned) {
          sh.dead = true;
          s.stats.shotsBurned += 1;
          this._fx({ kind: 'burn', x: sh.x, y: sh.y });
          continue;
        }
        const rr = sh.r + p.r;
        if (dx * dx + dy * dy <= rr * rr) {
          if (p.iframe <= 0) {
            this._hurtPlayer(sh.dmg, sh.kind === 'boss' ? 'boss-bullet' : 'wisp-bullet');
            sh.dead = true;
            if (s.ended) return;
          }
        }
      }
    }

    _damageEnemy(e, amount, weaponId) {
      const s = this.state;
      if (e.dead || s.ended) return;
      const dealt = Math.min(amount, e.hp);
      e.hp -= amount;
      e.hitFlash = 0.12;
      s.stats.damageDealt += dealt;
      if (s.stats.byWeapon[weaponId]) s.stats.byWeapon[weaponId].dmg += dealt;
      if (this.fxOn) {
        const def = CONFIG.enemies[e.type];
        const jitter = ((e.id * 37) % 11 - 5) * e.r * 0.16;
        s.fx.push({
          kind: 'hit',
          x: e.x + jitter, y: e.y - e.r * 0.8,
          amount: Math.round(amount), color: def.color, weapon: weaponId, big: !!def.boss || !!def.elite
        });
      }
      if (e.hp <= 0) {
        e.dead = true;
        s.stats.kills += 1;
        if (s.stats.byWeapon[weaponId]) s.stats.byWeapon[weaponId].kills += 1;
        s.pickups.push({ id: this.nextId++, x: e.x, y: e.y, value: e.xp, age: 0, pulled: false, taken: false });
        this._fx({ kind: 'kill', x: e.x, y: e.y, color: CONFIG.enemies[e.type].color, r: e.r, elite: !!e.isElite, boss: !!e.isBoss });
        if (e.isElite) {
          s.stats.eliteKills += 1;
          s.flags.eliteDead = true;
          const heal = CONFIG.enemies[e.type].healOnDeath || 0;
          if (heal > 0) this._heal(heal);
          this._notice(CONFIG.enemies[e.type].name + ' 已击败', '回复 ' + heal + ' 生命 · 拾取掉落的经验');
        }
        if (e.isBoss) {
          s.stats.bossDownTime = s.time;
          s.flags.bossDead = true;
          this._end('victory');
        }
      }
    }

    _hurtPlayer(raw, source) {
      const s = this.state, p = s.player;
      if (s.ended || p.iframe > 0) return;
      const dmg = Math.max(1, raw * (1 - s.derived.damageReduction));
      p.hp -= dmg;
      if (p.hp < 0) p.hp = 0;
      p.iframe = CONFIG.player.iframeSeconds + CONFIG.stats.armorGuardFrames * CONFIG.rules.fixedStep * s.passives.armor;
      p.hurt = 0.35;
      s.stats.damageTaken += dmg;
      s.stats.damageBySource[source] = (s.stats.damageBySource[source] || 0) + dmg;
      s.stats.lastHitSource = source;
      this._fx({ kind: 'hurt', x: p.x, y: p.y, amount: Math.round(dmg) });
      if (p.hp <= 0) this._end('defeat');
    }

    _heal(amount) {
      const s = this.state, p = s.player;
      const actual = Math.min(amount, p.maxHp - p.hp);
      if (actual > 0) {
        p.hp += actual;
        s.stats.healed += actual;
        this._fx({ kind: 'heal', x: p.x, y: p.y, amount: Math.round(actual) });
      }
      return actual;
    }

    /* ------------------------- 经验 / 拾取 ------------------------- */

    _updatePickups(dt) {
      const s = this.state, p = s.player;
      const pb = s.derived.pickupRadius;
      const pb2 = pb * pb;
      let leveled = false;
      for (let i = 0; i < s.pickups.length; i++) {
        const g = s.pickups[i];
        if (g.taken) continue;
        g.age += dt;
        const dx = p.x - g.x, dy = p.y - g.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= pb2) g.pulled = true;
        if (g.pulled) {
          const d = Math.sqrt(d2) || 0.0001;
          const speed = Math.min(1100, 420 + g.age * 2.5);
          if (d <= speed * dt + p.r + 8) {
            g.taken = true;
            if (this._addXp(g.value)) leveled = true;
          } else {
            g.x += dx / d * speed * dt;
            g.y += dy / d * speed * dt;
          }
        }
      }
      if (leveled) this._fx({ kind: 'levelup', x: p.x, y: p.y });
    }

    _addXp(value) {
      const s = this.state, p = s.player;
      p.xp += value;
      s.stats.xpCollected += value;
      let leveled = false;
      while (p.xp >= p.xpNeed) {
        p.xp -= p.xpNeed;
        p.level += 1;
        p.pendingLevelUps += 1;
        p.xpNeed = xpNeed(p.level);
        s.levelTimes.push(Math.round(s.time * 100) / 100);
        if (CONFIG.leveling.levelUpHealPct > 0) this._heal(p.maxHp * CONFIG.leveling.levelUpHealPct);
        leveled = true;
      }
      return leveled;
    }

    /* ------------------------- 收尾 / 采样 ------------------------- */

    _cleanup() {
      const s = this.state;
      let i;
      for (i = 0; i < s.enemies.length; i++) if (s.enemies[i].dead) break;
      if (i < s.enemies.length) s.enemies = s.enemies.filter(function (e) { return !e.dead; });
      for (i = 0; i < s.shots.length; i++) if (s.shots[i].dead) break;
      if (i < s.shots.length) s.shots = s.shots.filter(function (e) { return !e.dead; });
      for (i = 0; i < s.eShots.length; i++) if (s.eShots[i].dead) break;
      if (i < s.eShots.length) s.eShots = s.eShots.filter(function (e) { return !e.dead; });
      for (i = 0; i < s.pickups.length; i++) if (s.pickups[i].taken) break;
      if (i < s.pickups.length) s.pickups = s.pickups.filter(function (e) { return !e.taken; });
    }

    _sampleTimeline() {
      if (!this.timelineOn) return;
      const s = this.state, p = s.player;
      while (s.time >= s.nextSampleTime) {
        s.timeline.push({
          t: s.nextSampleTime,
          level: p.level,
          hp: Math.round(p.hp),
          maxHp: Math.round(p.maxHp),
          kills: s.stats.kills,
          enemies: s.enemies.length,
          dmg: Math.round(s.stats.damageDealt),
          taken: Math.round(s.stats.damageTaken),
          xp: s.stats.xpCollected
        });
        s.nextSampleTime += 1;
      }
    }

    buildLabel() {
      const s = this.state;
      const parts = [];
      CONFIG.weapons.forEach(function (w) {
        if (s.weapons[w.id]) parts.push(w.name + ' Lv.' + s.weapons[w.id].level);
      });
      CONFIG.passives.forEach(function (p) {
        if (s.passives[p.id] > 0) parts.push(p.name + ' Lv.' + s.passives[p.id]);
      });
      return parts.join(' · ');
    }

    getSummary() {
      const s = this.state, p = s.player;
      const weapons = {};
      for (let i = 0; i < CONFIG.weapons.length; i++) {
        const id = CONFIG.weapons[i].id;
        weapons[id] = s.weapons[id] ? s.weapons[id].level : 0;
      }
      const passives = {};
      for (let i = 0; i < CONFIG.passives.length; i++) passives[CONFIG.passives[i].id] = s.passives[CONFIG.passives[i].id];
      const lt = s.levelTimes;
      let avgGap = null;
      if (lt.length > 1) avgGap = (lt[lt.length - 1] - lt[0]) / (lt.length - 1);
      return {
        seed: this.seed,
        balanceTag: CONFIG.meta.balanceTag,
        result: s.result,
        time: Math.round(s.endTime * 100) / 100,
        level: p.level,
        kills: s.stats.kills,
        eliteKills: s.stats.eliteKills,
        damageDealt: Math.round(s.stats.damageDealt),
        damageTaken: Math.round(s.stats.damageTaken),
        healed: Math.round(s.stats.healed),
        xpCollected: s.stats.xpCollected,
        shotsBurned: s.stats.shotsBurned,
        weapons: weapons,
        passives: passives,
        bossSpawnTime: s.stats.bossSpawnTime,
        bossDownTime: s.stats.bossDownTime,
        deathSource: s.result === 'defeat' ? s.stats.lastHitSource : null,
        levelCount: lt.length,
        avgLevelGap: avgGap === null ? null : Math.round(avgGap * 100) / 100,
        buildLabel: this.buildLabel()
      };
    }
  }

  /* ------------------------- 选项装饰 ------------------------- */

  function decorateChoice(s, o) {
    const base = {
      key: o.key, kind: o.kind, id: o.id, level: o.level,
      title: '', subtitle: '', desc: '', detail: '', tag: '', icon: '?', color: '#fff'
    };
    if (o.kind === 'weapon-new' || o.kind === 'weapon-up') {
      const w = WEAPON_BY_ID[o.id];
      base.title = w.name;
      base.icon = w.glyph;
      base.color = w.color;
      if (o.kind === 'weapon-new') {
        base.subtitle = '新武器 · Lv.1';
        base.tag = '新武器';
        base.desc = w.description;
        base.detail = statText(w.id, 1);
      } else {
        const cur = s.weapons[o.id] ? s.weapons[o.id].level : o.level - 1;
        base.subtitle = 'Lv.' + cur + ' → Lv.' + o.level;
        base.tag = '武器强化';
        base.desc = w.levels[o.level - 1].note || '';
        base.detail = statText(w.id, o.level);
      }
    } else if (o.kind === 'passive') {
      const ps = PASSIVE_BY_ID[o.id];
      const cur = s.passives[o.id] || 0;
      base.title = ps.name;
      base.icon = ps.glyph;
      base.color = ps.color;
      base.subtitle = cur === 0 ? '新被动 · Lv.1' : ('Lv.' + cur + ' → Lv.' + o.level);
      base.tag = '被动强化';
      base.desc = ps.desc;
      base.detail = ps.short;
    } else {
      base.title = '回复';
      base.icon = '愈';
      base.color = '#8be28b';
      base.subtitle = '应急补给';
      base.tag = '补给';
      base.desc = '回复 30% 最大生命';
      base.detail = '所有可升级项已满级时出现';
    }
    base.maxLevel = (o.kind === 'weapon-new' || o.kind === 'weapon-up') ? WEAPON_BY_ID[o.id].levels.length
      : (o.kind === 'passive' ? PASSIVE_BY_ID[o.id].max : 0);
    return base;
  }

  return {
    Run: Run,
    xpNeed: xpNeed,
    hpMultAt: hpMultAt,
    dmgMultAt: dmgMultAt,
    waveAt: waveAt,
    damageReduction: damageReduction,
    statText: statText,
    mulberry32: mulberry32,
    WEAPON_BY_ID: WEAPON_BY_ID,
    PASSIVE_BY_ID: PASSIVE_BY_ID
  };
});
