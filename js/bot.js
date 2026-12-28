/*
 * Furnace · 参考 Bot
 * ------------------------------------------------------------------
 * 用于两处：
 *  1. 网页「AI 自动演示」
 *  2. balance/simulate.cjs 的蒙特卡洛模拟（与游戏共用引擎）
 *
 * 三种策略：
 *   balanced —— 均衡型：按「DPS 相对提升 + 生存收益」贪心选择
 *   dps      —— 输出优先：只看 DPS 相对提升
 *   random   —— 随机选择：从三张牌里均匀随机
 *
 * 移动 AI 采用威胁斥力 + 拾取吸引 + 子弹提前量规避的势场法。
 * 这是「参考玩家」而非真人：用来检验数值的鲁棒性与相对趋势。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./config.js'), require('./engine.js'));
  } else {
    root.EmberBot = factory(root.EMBER_CONFIG, root.EmberEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (CONFIG, Engine) {
  'use strict';

  const W = Engine.WEAPON_BY_ID;
  const TAU = Math.PI * 2;

  /* ============================ 移动 AI ============================ */

  // 每个 state 记住上一次方向，避免在等价方向之间来回抖动
  const dirMemory = new WeakMap();
  const DIR_N = 16;
  const LOOK = 110;              // 方向采样时模拟「向前走 110px」后的落点

  /**
   * 方向采样式移动 AI：
   * 对 16 个方向分别评估「走到前方 110px 后」的威胁 / 收益，取最高分方向。
   *  - 远程流派：与敌人保持距离（斥力随距离衰减）
   *  - 近战流派（持有光环 / 星轨）：主动进入武器射程，但保持在接触距离外
   *  - 所有流派：用「最近接近点」预测躲弹幕；顺路吃经验；平滑转向
   */
  function move(state, options) {
    const p = state.player;
    const weapons = state.weapons;

    let meleeReach = 0;
    if (weapons.halo) meleeReach = Math.max(meleeReach, W.halo.levels[weapons.halo.level - 1].radius);
    if (weapons.orbit) meleeReach = Math.max(meleeReach, W.orbit.levels[weapons.orbit.level - 1].radius + 24);
    const hasMelee = meleeReach > 0;
    // 站到武器射程的内缘（例如星轨半径 162 时，站在 170 左右才能让星体扫到敌人）
    const desired = hasMelee ? Math.max(58, Math.min(meleeReach - 16, 200)) : 0;

    // 只保留附近的敌人，降低每个方向的计算量
    const near = [];
    let boss = null;
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (e.dead) continue;
      if (e.isBoss) boss = e;
      const dx = e.x - p.x, dy = e.y - p.y;
      if (dx * dx + dy * dy <= 620 * 620) near.push(e);
    }
    const bossStandoff = boss
      ? (hasMelee ? Math.max(desired, boss.r + p.r + 70) : 420)
      : 0;

    // 拾取物总体吸引方向
    let ax = 0, ay = 0, aw = 0;
    for (let i = 0; i < state.pickups.length; i++) {
      const g = state.pickups[i];
      if (g.taken) continue;
      const dx = g.x - p.x, dy = g.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.001;
      if (d > 560) continue;
      const w = Math.pow(1 - d / 560, 1.6) * (g.value >= 3 ? 1.5 : 1);
      ax += dx / d * w;
      ay += dy / d * w;
      aw += w;
    }
    let ux = 0, uy = 0, pickPower = 0;
    if (aw > 0) {
      const am = Math.sqrt(ax * ax + ay * ay) || 1;
      ux = ax / am; uy = ay / am;
      pickPower = Math.min(1, am * 1.2) * 0.85;
    }

    const prev = dirMemory.get(state);
    const forge = options && options.pursueForge && p.hp >= p.maxHp * .4 ? state.forge : null;
    const valves=state.pressure?.valves, line=state.pressure?.line;
    const valve=valves && (options?.valve==='vent' || (options?.valve!=='ore' && p.hp<p.maxHp*.75) ? valves.vent : valves.ore);
    let bestAng = 0, bestScore = -1e9;

    for (let k = 0; k < DIR_N; k++) {
      const ang = (k / DIR_N) * TAU;
      const c = Math.cos(ang), s = Math.sin(ang);
      const cx = p.x + c * LOOK, cy = p.y + s * LOOK;
      let score = 0;

      for (let i = 0; i < near.length; i++) {
        const e = near[i];
        const def = CONFIG.enemies[e.type];
        const ex = cx - e.x, ey = cy - e.y;
        const d = Math.sqrt(ex * ex + ey * ey);
        // 首领存活时，普通杂兵的处理优先级降低（靠光环/星轨清场，注意力放在首领）
        const tw = (boss && !e.isBoss) ? 0.25 : 1;
        if (hasMelee && !def.ranged) {
          const reach = meleeReach + e.r;
          if (d <= reach) score += 0.16 * tw;             // 进入武器射程的收益
          const want = Math.max(desired, e.r + p.r + 24); // 理想安全距离
          if (d < want) {
            const w = 1 - d / want;
            score -= w * w * 4.0 * tw;
          }
          // 硬性安全距离：越接近接触距离，惩罚越陡
          const hard = e.r + p.r + 58;
          if (d < hard) {
            const hw = 1 - d / hard;
            score -= hw * hw * 14.0 * tw;
          }
        } else {
          const R = (def.ranged ? 330 : (e.isBoss ? 320 : (e.isElite ? 300 : 235))) + e.r;
          if (d < R) {
            const w = 1 - d / R;
            score -= w * w * 3.2 * (e.isBoss ? 1.5 : (e.isElite ? 1.2 : 1)) * tw;
          }
          if (!def.ranged) {
            const hard = e.r + p.r + 58;
            if (d < hard) {
              const hw = 1 - d / hard;
              score -= hw * hw * 12.0 * tw;
            }
          }
        }
      }

      // 子弹：预测 0.75 秒内与候选落点的最近距离
      for (let i = 0; i < state.eShots.length; i++) {
        const sh = state.eShots[i];
        if (sh.dead) continue;
        const rx = cx - sh.x, ry = cy - sh.y;
        const vx = -sh.vx, vy = -sh.vy;
        const vv = vx * vx + vy * vy || 1;
        let tc = -(rx * vx + ry * vy) / vv;
        if (tc < 0) tc = 0; else if (tc > 0.75) tc = 0.75;
        const nx = rx + vx * tc, ny = ry + vy * tc;
        const d = Math.sqrt(nx * nx + ny * ny);
        const imp = sh.r + 26;
        if (d < imp) {
          const w = 1 - d / imp;
          score -= w * w * 6.0;
        }
      }

      if (pickPower > 0) score += pickPower * (c * ux + s * uy);
      if (valve) score-=1.8*Math.hypot(cx-valve.x,cy-valve.y)/LOOK;
      if (line && (line.detonate-state.tick)*CONFIG.rules.fixedStep<1.1) {
        const margin=CONFIG.rush.pressure.halfWidth+20-Math.abs((line.axis==='x'?cx:cy)-line.at);
        if (margin>0) score-=2*margin/LOOK;
      }
      if (forge) {
        // 优先往圈内移动，贴脸与弹幕威胁仍能覆盖目标吸引力。
        const dist = Math.hypot(cx-forge.x,cy-forge.y);
        score -= Math.max(0, dist - CONFIG.forge.radius * .55) / LOOK;
      }

      // 首领战：必须贴近到能持续输出的位置，而不是一路逃跑
      if (boss) {
        const bdx = cx - boss.x, bdy = cy - boss.y;
        const bd = Math.sqrt(bdx * bdx + bdy * bdy);
        if (bd > bossStandoff) score -= Math.min(18.0, (bd - bossStandoff) / 30);
      }

      if (prev !== undefined) {
        let diff = Math.abs(ang - prev);
        if (diff > Math.PI) diff = TAU - diff;
        score += 0.12 * Math.cos(diff);
      }
      // 完全空闲时缓慢改变偏好方向，避免直线走到天涯海角
      score += 0.025 * Math.cos(ang - state.time * 0.55);

      if (score > bestScore) { bestScore = score; bestAng = ang; }
    }

    dirMemory.set(state, bestAng);
    // 三种策略共享相同操作规则。红血时发现近身敌弹才动用淬火。
    const danger = state.nova && (state.nova.detonate - state.tick) * CONFIG.rules.fixedStep <= CONFIG.cores[state.core].duration / 2 &&
      Engine.inNova(p, state.nova);
    const quench = state.tick + 1 >= state.quench.readyTick && (danger || (p.hp < p.maxHp * 0.25 &&
      p.iframe <= 0 && state.eShots.some(sh => !sh.dead &&
        (sh.x - p.x) ** 2 + (sh.y - p.y) ** 2 <= (p.r + sh.r + 18) ** 2)));
    return { x: Math.cos(bestAng), y: Math.sin(bestAng), quench };
  }

  /* ============================ 升级评分 ============================ */

  function loadoutOf(state) {
    const weapons = {};
    for (const id in state.weapons) weapons[id] = state.weapons[id].level;
    return { weapons: weapons, passives: Object.assign({}, state.passives) };
  }

  function applyToLoadout(L, opt) {
    if (opt.kind === 'weapon-new') L.weapons[opt.id] = 1;
    else if (opt.kind === 'weapon-up') L.weapons[opt.id] = opt.level;
    else if (opt.kind === 'passive') L.passives[opt.id] = opt.level;
  }

  function countInRange(state, radius) {
    const p = state.player;
    const rr = radius * radius;
    let n = 0;
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (e.dead) continue;
      const dx = e.x - p.x, dy = e.y - p.y;
      if (dx * dx + dy * dy <= rr) n++;
    }
    return n;
  }

  function countInRangeWithEnemyRadius(state, radius) {
    const p = state.player;
    let n = 0;
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (e.dead) continue;
      const dx = e.x - p.x, dy = e.y - p.y;
      const rr = radius + e.r;
      if (dx * dx + dy * dy <= rr * rr) n++;
    }
    return n;
  }

  /** 估算某个武器在指定等级下的「对当前战场」DPS */
  function weaponDps(id, level, might, haste, state) {
    const def = W[id];
    const st = def.levels[level - 1];
    if (def.kind === 'dart') {
      return st.dmg * might * st.count / (st.cd / haste);
    }
    if (def.kind === 'halo') {
      const targets = Math.min(30, Math.max(countInRangeWithEnemyRadius(state, st.radius), 4));
      return st.dmg * might / (st.tick / haste) * targets;
    }
    if (def.kind === 'orbit') {
      const targets = Math.min(20, Math.max(countInRangeWithEnemyRadius(state, st.radius + 26), 4));
      return st.dmg * might / (st.hitCd / haste) * targets;
    }
    if (def.kind === 'chain') {
      return st.dmg * might / (st.cd / haste) * st.targets;
    }
    return 0;
  }

  function estimateDps(L, state) {
    const st = CONFIG.stats;
    const might = 1 + st.mightPerLevel * (L.passives.might || 0) + st.magnetMight * L.passives.magnet +
      (state.rush && state.rush.overdrive ? CONFIG.rush.overdriveMight : 0);
    const haste = 1 + st.hastePerLevel * (L.passives.haste || 0);
    let total = 0;
    for (const id in L.weapons) {
      const lv = L.weapons[id];
      if (lv > 0) total += weaponDps(id, lv, might, haste, state);
    }
    return total;
  }

  function survivalUtility(L, state) {
    const st = CONFIG.stats;
    const maxHp = CONFIG.player.maxHp + st.vigorHpPerLevel * (L.passives.vigor || 0) -
      (state.rush && state.rush.overdrive ? CONFIG.rush.overdriveHp : 0);
    const armor = st.armorPerLevel * (L.passives.armor || 0);
    const ehp = maxHp * (1 + armor / st.armorK); // EHP = HP / (1 - A/(A+K)) = HP * (A+K)/K
    const move = 1 + st.swiftPerLevel * (L.passives.swift || 0);
    const pickup = 1 + st.magnetPerLevel * (L.passives.magnet || 0);
    return Math.log(ehp) + 0.38 * Math.log(move) + 0.05 * Math.log(pickup);
  }

  /** 返回每个选项的评分（也可用于调试面板的「AI 选择理由」） */
  function scoreOptions(state, options) {
    const cur = loadoutOf(state);
    const curDps = estimateDps(cur, state);
    const curUtil = survivalUtility(cur, state);
    const hpFrac = state.player.hp / state.player.maxHp;
    const emergency = hpFrac < 0.5 ? 1.6 : (hpFrac < 0.75 ? 1.2 : 1.0);
    return options.map(function (opt) {
      const L = loadoutOf(state);
      applyToLoadout(L, opt);
      let dpsGain = 0, defGain = 0;
      if (opt.kind !== 'heal') {
        const newDps = estimateDps(L, state);
        dpsGain = (newDps - curDps) / Math.max(curDps, 1);
        defGain = (survivalUtility(L, state) - curUtil) * emergency;
        if (opt.kind === 'passive' && opt.id === 'vigor') {
          // 立刻回复 20 生命的额外价值
          defGain += Math.min(20, state.player.maxHp - state.player.hp) / state.player.maxHp * 0.6 * emergency;
        }
      } else {
        defGain = 0.3 * emergency;
      }
      // 均衡型玩家的真实偏好：优先提升输出，但在残血时会更看重生存
      defGain *= 0.7;
      return { opt: opt, key: opt.key, dpsGain: dpsGain, defGain: defGain, score: dpsGain + defGain };
    });
  }

  function choose(state, options, policy, rng) {
    if (!options || options.length === 0) return null;
    if (policy === 'random') {
      const r = rng ? rng() : Math.random();
      return options[Math.floor(r * options.length) % options.length];
    }
    const scores = scoreOptions(state, options);
    for (let i = 0; i < scores.length; i++) {
      if (policy === 'dps') scores[i].score = scores[i].dpsGain;
    }
    let best = scores[0];
    for (let i = 1; i < scores.length; i++) if (scores[i].score > best.score) best = scores[i];
    return best.opt;
  }

  // 可选的锻台路线。只有初始三张都没有武器时才花印，消耗后再比较新旧候选。
  function prepareChoices(run, policy) {
    const state = run.state;
    const first = run.getChoices();
    if (state.reforged || !state.reserve || policy === 'random' ||
      first.some(o=>o.kind.startsWith('weapon'))) return first;
    const rating = opts => Math.max(...scoreOptions(state,opts).map(s=>policy==='dps' ? s.dpsGain : s.score));
    const prior = rating(first);
    if (run.reforge() && prior >= rating(state.pendingChoices)) run.reforge();
    return state.pendingChoices;
  }

  // 固定购买次序使不同路线在相同预算下可比较。随机策略仅随机选卡。
  function shop(run,policy) {
    const s=run.state, a=s.rush, cfg=CONFIG.rush;
    const stock=run.stock();
    let left=a.ore;
    const cart=[];
    function add(id) {
      const item=stock.find(o=>o.id===id && o.available);
      if (item && item.cost<=left && !cart.includes(id)) {
        cart.push(id); left-=item.cost;
      }
    }
    if (policy!=='dps' && s.player.hp<s.player.maxHp*.5) add('repair');
    if (s.weapons[a.id].level<cfg.evolveLevel) add('primary');
    if (s.passives[cfg.routes[a.id].catalyst]<cfg.catalystLevel) add('catalyst');
    add('dart');
    if (policy==='dps' || s.player.hp>s.player.maxHp*.8) add('overdrive');
    add('primary'); add('armor');
    if (s.player.maxHp-s.player.hp>=cfg.heal/2) add('repair');
    // 保持原有购物优先级，仅用最后一间工坊的余料购买一次性防震炉盾。
    add('ward');
    return cart;
  }

  return {
    shop: shop,
    prepareChoices: prepareChoices,
    move: move,
    choose: choose,
    scoreOptions: scoreOptions,
    estimateDps: estimateDps,
    POLICIES: ['balanced', 'dps', 'random']
  };
});
