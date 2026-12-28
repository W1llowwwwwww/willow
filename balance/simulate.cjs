#!/usr/bin/env node
/*
 * Furnace · 蒙特卡洛模拟器
 * ------------------------------------------------------------------
 * 直接 require 网页游戏的同一份引擎（js/engine.js）与参考 Bot（js/bot.js），
 * 因此模拟的不是「另一套简化公式」，而是与实机完全一致的战斗逻辑。
 *
 * 用法（在 willow 目录下）：
 *   node balance/simulate.cjs --runs=200 --policies=balanced,dps,random --seed=10000
 * 输出：
 *   balance/results/runs.csv       每局一行
 *   balance/results/summary.json   分策略指标汇总 + 分武器 / 出装统计
 *   balance/results/aggregates.json 每 30 秒的均值曲线（供报告画图）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Run, mulberry32 } = require(path.join(__dirname, '..', 'js', 'engine.js'));
const CONFIG = require(path.join(__dirname, '..', 'js', 'config.js'));
const Bot = require(path.join(__dirname, '..', 'js', 'bot.js'));

/* ------------------------------ CLI ------------------------------ */
function arg(name, def) {
  const pref = '--' + name + '=';
  const hit = process.argv.find(function (a) { return a.startsWith(pref); });
  return hit ? hit.slice(pref.length) : def;
}
const RUNS = Math.max(1, parseInt(arg('runs', '200'), 10));
const POLICIES = arg('policies', 'balanced,dps,random').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
const SEED0 = parseInt(arg('seed', '10000'), 10);
const OUT = path.resolve(arg('out', path.join(__dirname, 'results')));
const QUIET = process.argv.includes('--quiet');
// 默认保留旧批次的策略偏移量。做跨策略配对比较时显式传 --paired。
const PAIRED = process.argv.includes('--paired');
const CORE = arg('core', CONFIG.defaultCore);
const TRIAL = arg('trial', null);
const RUSH = arg('rush', null);
if (RUSH && (!Object.hasOwn(CONFIG.rush.routes,RUSH) || TRIAL)) throw new Error('突围路线错误或模式冲突');
const FORGE = arg('forge', TRIAL ? 'skip' : 'auto');
if (!['auto','route','skip'].includes(FORGE)) throw new Error('未知锻台策略');
const PRESSURE=process.argv.includes('--pressure'), VALVE=arg('valve','auto');
if ((PRESSURE && !RUSH) || !['auto','vent','ore'].includes(VALVE)) throw new Error('高压模式或选阀策略无效');
const MOVE = {pursueForge: FORGE !== 'skip',valve:VALVE};
if (!Object.hasOwn(CONFIG.cores, CORE)) throw new Error('未知炉芯 ' + CORE);
const DT = CONFIG.rules.fixedStep;
const MAX_STEPS = Math.ceil(CONFIG.rules.maxTime / DT) + 64;
const VARIANT = arg('variant', '');

// 消融实验开关：关闭光环的焚弹能力（仅用于对照实验，不改变正式配置）
if (arg('no-burn', '0') === '1') {
  const halo = CONFIG.weapons.find(function (w) { return w.id === 'halo'; });
  if (halo) halo.levels.forEach(function (l) { l.burnMax = 0; });
}

for (const p of POLICIES) {
  if (Bot.POLICIES.indexOf(p) === -1) { console.error('未知策略: ' + p); process.exit(2); }
}

/* ------------------------------ 单局 ------------------------------ */
function simulateOne(seed, policy) {
  const run = new Run({ seed: seed, core: CORE, trial: TRIAL, rush:RUSH, pressure:PRESSURE,fx: false, timeline: true });
  const botRng = mulberry32((seed ^ 0xA5A5A5A5) >>> 0);
  let steps = 0;
  while (!run.state.ended) {
    while (run.state.player.pendingLevelUps > 0) {
      const options = FORGE === 'auto' ? Bot.prepareChoices(run, policy) : run.getChoices();
      const pick = Bot.choose(run.state, options, policy, botRng);
      if (!run.applyChoice(pick)) throw new Error('applyChoice failed: ' + JSON.stringify(pick));
    }
    if (run.state.ended) break;
    if (run.state.rush && run.state.rush.shop && !run.nextWave(Bot.shop(run,policy))) throw new Error('结算失败');
    const input = Bot.move(run.state, MOVE);
    run.update(DT, input);
    if (++steps > MAX_STEPS) throw new Error('simulation did not terminate, seed=' + seed + ' policy=' + policy);
  }
  return run;
}

/* ------------------------------ 统计工具 ------------------------------ */
function round(v, n) { if (v === null || v === undefined || Number.isNaN(v)) return null; const m = Math.pow(10, n === undefined ? 2 : n); return Math.round(v * m) / m; }
function mean(arr) { if (!arr.length) return null; let s = 0; for (const v of arr) s += v; return s / arr.length; }
function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
function compactWeapons(w) {
  const parts = [];
  for (const def of CONFIG.weapons) if (w[def.id] > 0) parts.push(def.id + w[def.id]);
  return parts.join('|');
}
function compactPassives(p) {
  const parts = [];
  for (const def of CONFIG.passives) if (p[def.id] > 0) parts.push(def.id + p[def.id]);
  return parts.join('|');
}

/* ------------------------------ 主流程 ------------------------------ */
const startedAt = new Date();
const configHash = crypto.createHash('sha1').update(JSON.stringify(CONFIG)).digest('hex').slice(0, 10);
const rows = [];
const byPolicy = {};
const curves = {};
POLICIES.forEach(function (pol) {
  byPolicy[pol] = [];
  const buckets = [];
  for (let i = 0; i < Math.ceil(CONFIG.rules.maxTime / 30); i++) {
    buckets.push({ n: 0, sumLevel: 0, sumHpPct: 0, sumDmg: 0, sumTaken: 0, sumEnemies: 0, runs: new Set() });
  }
  curves[pol] = buckets;
});

let t0 = Date.now();
for (let pi = 0; pi < POLICIES.length; pi++) {
  const policy = POLICIES[pi];
  for (let r = 0; r < RUNS; r++) {
    const seed = (SEED0 + r * 7919 + (PAIRED ? 0 : pi * 104729)) >>> 0;
    const run = simulateOne(seed, policy);
    const st = run.state;
    const sum = st.summary;
    const row = {
      policy: policy,
      seed: seed,
      result: sum.result,
      time_s: sum.time,
      level: sum.level,
      kills: sum.kills,
      elite_kills: sum.eliteKills,
      damage_dealt: sum.damageDealt,
      damage_taken: sum.damageTaken,
      healed: sum.healed,
      xp_collected: sum.xpCollected,
      shots_burned: sum.shotsBurned,
      quench_uses: sum.quenchUses,
      forges: sum.forges, reforges: sum.reforges, reserve_picks: sum.reservePicks,
      magnetic_guard: sum.magneticGuard,
      core: sum.core, counters: sum.counters, dmg_riposte: sum.counterDamage,
      quench_shots: sum.quenchShots,
      quench_gems: sum.quenchGems,
      nova_count: sum.novaCount,
      nova_parries: sum.novaParries,
      nova_evades: sum.novaEvades,
      nova_hits: sum.novaHits,
      magnet_offered: st.choiceLog.filter(c => c.offered.includes('passive:magnet')).length,
      magnet_chosen: st.choiceLog.filter(c => c.key === 'passive:magnet').length,
      dps: sum.time > 0 ? Math.round(sum.damageDealt / sum.time) : 0,
      avg_level_gap_s: sum.avgLevelGap,
      boss_fight_s: sum.bossDownTime !== null ? round(sum.bossDownTime - sum.bossSpawnTime, 2) : null,
      death_source: sum.deathSource || ''
    };
    if (sum.pressure) Object.assign(row,{heat_lines:sum.pressure.lines,heat_hits:sum.pressure.hits,
      vents:sum.pressure.vents,ore_valves:sum.pressure.ores});
    if (sum.rush) Object.assign(row, {rush:sum.rush.route, wave:sum.rush.wave, ore_spent:sum.rush.spent,
      ward_bought:Number(sum.rush.wardBought),ward_blocks:Number(sum.rush.wardUsed),
      ore_left:sum.rush.ore, evolution_s:sum.rush.evolvedAt===null?'':round(sum.rush.evolvedAt*DT),
      triggers:sum.rush.triggers, overdrive:Number(sum.rush.overdrive), purchases:st.rush.log.map(e=>e.items.join('+')).join('|')});
    for (const def of CONFIG.weapons) {
      row['w_' + def.id] = sum.weapons[def.id] || 0;
      row['dmg_' + def.id] = Math.round(st.stats.byWeapon[def.id].dmg);
      row['kills_' + def.id] = st.stats.byWeapon[def.id].kills;
    }
    for (const def of CONFIG.passives) row['p_' + def.id] = sum.passives[def.id] || 0;
    rows.push(row);
    byPolicy[policy].push(row);

    // ---- 每 30 秒聚合曲线 ----
    const buckets = curves[policy];
    const tl = st.timeline;
    let prev = null;
    for (let i = 0; i < tl.length; i++) {
      const cur = tl[i];
      const b = Math.min(buckets.length - 1, Math.floor((cur.t - 1) / 30));
      const B = buckets[b];
      B.n += 1;
      B.runs.add(r);
      B.sumLevel += cur.level;
      B.sumHpPct += cur.hp / (cur.maxHp || st.player.maxHp);
      B.sumEnemies += cur.enemies;
      if (prev) {
        B.sumDmg += Math.max(0, cur.dmg - prev.dmg);
        B.sumTaken += Math.max(0, cur.taken - prev.taken);
      }
      prev = cur;
    }
    if (!QUIET && (r + 1) % 20 === 0) {
      process.stdout.write('\r[' + policy + '] ' + (r + 1) + '/' + RUNS + '  (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)   ');
    }
  }
  if (!QUIET) process.stdout.write('\n');
}

/* ------------------------------ 汇总 ------------------------------ */
function summarize(rows, policy) {
  const n = rows.length;
  const wins = rows.filter(function (r) { return r.result === 'victory'; });
  const defeats = rows.filter(function (r) { return r.result === 'defeat'; });
  const timeouts = rows.filter(function (r) { return r.result === 'timeout'; });
  const times = rows.map(function (r) { return r.time_s; }).sort(function (a, b) { return a - b; });
  const winTimes = wins.map(function (r) { return r.time_s; }).sort(function (a, b) { return a - b; });
  const bossTimes = wins.map(function (r) { return r.boss_fight_s; }).filter(function (v) { return v !== null; }).sort(function (a, b) { return a - b; });
  const deathBySource = {};
  for (const r of defeats) {
    const k = r.death_source || 'unknown';
    deathBySource[k] = (deathBySource[k] || 0) + 1;
  }
  // 死亡时段分布
  const endHistogram = {};
  for (const r of rows) {
    const m = Math.ceil(r.time_s / 60);
    const key = String(Math.max(1, m));
    if (!endHistogram[key]) endHistogram[key] = { victory: 0, defeat: 0, timeout: 0 };
    endHistogram[key][r.result] += 1;
  }
  return {
    policy: policy, runs: n,
    winRate: round(wins.length / n, 4),
    defeatRate: round(defeats.length / n, 4),
    timeoutRate: round(timeouts.length / n, 4),
    meanTime: round(mean(times), 1),
    medianTime: round(quantile(times, 0.5), 1),
    p10Time: round(quantile(times, 0.1), 1),
    p90Time: round(quantile(times, 0.9), 1),
    meanWinTime: round(mean(winTimes), 1),
    meanBossFight: round(mean(bossTimes), 1),
    avgLevel: round(mean(rows.map(function (r) { return r.level; })), 2),
    avgKills: round(mean(rows.map(function (r) { return r.kills; })), 0),
    avgDps: round(mean(rows.map(function (r) { return r.dps; })), 0),
    avgLevelGap: round(mean(rows.map(function (r) { return r.avg_level_gap_s; }).filter(function (v) { return v !== null; })), 2),
    deathBySource: deathBySource,
    endHistogram: endHistogram
  };
}

const summary = {
  meta: {
    game: CONFIG.meta.title, balanceTag: CONFIG.meta.balanceTag, version: CONFIG.meta.version,
    generatedAt: startedAt.toISOString(), configHash: configHash,
    runsPerPolicy: RUNS, seedBase: SEED0, policies: POLICIES, dt: DT,
    paired: PAIRED, seedStep: 7919, policyOffset: PAIRED ? 0 : 104729,
    core: CORE, trial: TRIAL, rush:RUSH, forge: FORGE,
    ...(PRESSURE?{pressure:true,valve:VALVE}:{}),
    elapsedSec: null, variant: VARIANT || 'standard'
  },
  policies: {}
};

for (const policy of POLICIES) {
  const rowsP = byPolicy[policy];
  const agg = summarize(rowsP, policy);
  const total = field => rowsP.reduce((n, row) => n + row[field], 0);
  const offers = total('magnet_offered');
  agg.forge = { completions: total('forges'), rerolls: total('reforges'), reservePicks: total('reserve_picks'),
    magneticRuns: rowsP.filter(r=>r.magnetic_guard>0).length };
  agg.magnet = { offered: offers, chosen: total('magnet_chosen'),
    choiceRate: offers ? round(total('magnet_chosen') / offers, 4) : null };
  agg.quench = { uses: total('quench_uses'), shots: total('quench_shots'), gems: total('quench_gems') };
  const hits = total('nova_hits'), parries = total('nova_parries'), evades = total('nova_evades');
    const wards=RUSH ? total('ward_blocks') : 0;
    agg.nova = { total: total('nova_count'), hits, parries, evades,
      iframe: total('nova_count') - hits - parries - evades - wards };
    if (RUSH) agg.ward={bought:total('ward_bought'),blocks:wards};
    if (PRESSURE) agg.pressure={lines:total('heat_lines'),hits:total('heat_hits'),vents:total('vents'),ores:total('ore_valves')};
  // ---- 武器 / 被动统计 ----
  const weaponStats = {};
  let teamDamage = 0;
  for (const def of CONFIG.weapons) {
    teamDamage += rowsP.reduce(function (s, r) { return s + (r['dmg_' + def.id] || 0); }, 0);
  }
  for (const def of CONFIG.weapons) {
    const held = rowsP.filter(function (r) { return r['w_' + def.id] > 0; });
    const teamDmgW = rowsP.reduce(function (s, r) { return s + (r['dmg_' + def.id] || 0); }, 0);
    weaponStats[def.id] = {
      name: def.name,
      pickRate: round(held.length / rowsP.length, 4),
      avgLevelWhenHeld: round(mean(held.map(function (r) { return r['w_' + def.id]; })), 2),
      avgLevelAll: round(mean(rowsP.map(function (r) { return r['w_' + def.id] || 0; })), 2),
      damageShare: teamDamage > 0 ? round(teamDmgW / teamDamage, 4) : 0,
      avgDamagePerRun: Math.round(teamDmgW / rowsP.length),
      winRateWhenHeld: held.length ? round(held.filter(function (r) { return r.result === 'victory'; }).length / held.length, 4) : null
    };
  }
  const passiveStats = {};
  for (const def of CONFIG.passives) {
    const held = rowsP.filter(function (r) { return r['p_' + def.id] > 0; });
    passiveStats[def.id] = {
      name: def.name,
      pickRate: round(held.length / rowsP.length, 4),
      avgLevel: round(mean(rowsP.map(function (r) { return r['p_' + def.id]; })), 2),
      winRateWhenHeld: held.length ? round(held.filter(function (r) { return r.result === 'victory'; }).length / held.length, 4) : null
    };
  }
  // ---- 终局武器组合 ----
  const combos = {};
  const weaponSetWin = {};
  for (const r of rowsP) {
    const key = compactWeapons({
      dart: r.w_dart, halo: r.w_halo, orbit: r.w_orbit, chain: r.w_chain
    });
    if (!combos[key]) combos[key] = { runs: 0, wins: 0 };
    combos[key].runs += 1;
    if (r.result === 'victory') combos[key].wins += 1;
    const setKey = CONFIG.weapons.filter(function (d) { return r['w_' + d.id] > 0; }).map(function (d) { return d.id; }).join('+');
    if (!weaponSetWin[setKey]) weaponSetWin[setKey] = { runs: 0, wins: 0 };
    weaponSetWin[setKey].runs += 1;
    if (r.result === 'victory') weaponSetWin[setKey].wins += 1;
  }
  const comboList = Object.keys(combos).map(function (k) {
    return { key: k, runs: combos[k].runs, winRate: round(combos[k].wins / combos[k].runs, 4) };
  }).sort(function (a, b) { return b.runs - a.runs; });
  const weaponSetList = Object.keys(weaponSetWin).map(function (k) {
    return { key: k, runs: weaponSetWin[k].runs, winRate: round(weaponSetWin[k].wins / weaponSetWin[k].runs, 4) };
  }).sort(function (a, b) { return b.runs - a.runs; });

  // ---- 30 秒聚合曲线 ----
  const curveOut = curves[policy].map(function (B, i) {
    if (B.n === 0) return { t: i * 30 + 15, samples: 0, runsAlive: 0, level: null, hpPct: null, dps: null, takenPerSec: null, enemies: null };
    return {
      t: i * 30 + 15,
      samples: B.n,
      runsAlive: B.runs.size,
      level: round(B.sumLevel / B.n, 2),
      hpPct: round(B.sumHpPct / B.n, 3),
      dps: round(B.sumDmg / B.n, 1),
      takenPerSec: round(B.sumTaken / B.n, 2),
      enemies: round(B.sumEnemies / B.n, 1)
    };
  });

  const rates = Object.entries(weaponSetWin)
    .filter(([key]) => key.split('+').length === CONFIG.player.maxWeapons)
    .map(([, value]) => value.wins / value.runs);
  agg.fullBuildSpreadPP = rates.length < 2 ? null : round((Math.max(...rates) - Math.min(...rates))*100, 2);
  summary.policies[policy] = Object.assign(agg, {
    weaponStats: weaponStats,
    passiveStats: passiveStats,
    topWeaponCombos: comboList.slice(0, 12),
    weaponSets: weaponSetList
  });
  summary.curves = summary.curves || {};
  summary.curves[policy] = curveOut;
}
summary.meta.elapsedSec = round((Date.now() - t0) / 1000, 1);

/* ------------------------------ 写文件 ------------------------------ */
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'config.json'), JSON.stringify(CONFIG, null, 2), 'utf8');
const headers = Object.keys(rows[0]);
const csvLines = [headers.join(',')];
for (const row of rows) {
  csvLines.push(headers.map(function (h) {
    let v = row[h];
    if (v === null || v === undefined) return '';
    v = String(v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }).join(','));
}
fs.writeFileSync(path.join(OUT, 'runs.csv'), '\uFEFF' + csvLines.join('\r\n'), 'utf8');
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
fs.writeFileSync(path.join(OUT, 'aggregates.json'), JSON.stringify({ meta: summary.meta, curves: summary.curves }, null, 2), 'utf8');

/* ------------------------------ 打印结果 ------------------------------ */
if (!QUIET) {
  console.log('\n========== 模拟结果 · ' + CONFIG.meta.balanceTag + ' · ' + RUNS + ' 局/策略 ==========');
  const pad = function (s, n) { s = String(s); return s + ' '.repeat(Math.max(0, n - s.length)); };
  console.log(pad('策略', 10) + pad('通关率', 10) + pad('失败率', 10) + pad('超时', 8) + pad('中位时长', 10) + pad('P10', 8) + pad('P90', 8) + pad('均等级', 8) + pad('均DPS', 8));
  for (const pol of POLICIES) {
    const a = summary.policies[pol];
    console.log(pad(pol, 10) + pad((a.winRate * 100).toFixed(1) + '%', 10) + pad((a.defeatRate * 100).toFixed(1) + '%', 10) + pad((a.timeoutRate * 100).toFixed(1) + '%', 8) + pad(a.medianTime, 10) + pad(a.p10Time, 8) + pad(a.p90Time, 8) + pad(a.avgLevel, 8) + pad(a.avgDps, 8));
  }
  console.log('\n结果已写入: ' + OUT);
  console.log('configHash: ' + configHash + ' | elapsed: ' + summary.meta.elapsedSec + 's');
}
