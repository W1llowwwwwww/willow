/* 轻量验收：数值一致性 / 确定性 / 完整对局复现
 * 运行：node tools/smoke-test.cjs
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const CONFIG = require(path.join(__dirname, '..', 'js', 'config.js'));
const { Run, xpNeed } = require(path.join(__dirname, '..', 'js', 'engine.js'));
const Bot = require(path.join(__dirname, '..', 'js', 'bot.js'));

// 1) config.json 必须与 js/config.js 完全一致（单一数值源）
const exported = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'balance', 'config.json'), 'utf8'));
assert.deepStrictEqual(exported, CONFIG, 'balance/config.json 过期：请先运行 node tools/export-config.cjs');

// 2) 关键公式抽查
assert.strictEqual(xpNeed(1), 8);
assert.strictEqual(xpNeed(2), 13);
assert.strictEqual(xpNeed(10), 65);
assert.strictEqual(CONFIG.weapons.find(function (w) { return w.id === 'dart'; }).levels[0].cd, 0.62);
assert.strictEqual(CONFIG.enemies.warden.hp, 9000);
assert.deepStrictEqual(CONFIG.weapons.find(function (w) { return w.id === 'halo'; }).levels.map(function (l) { return l.burnMax; }), [1, 1, 1, 1, 2]);

function play(seed, policy, legacy = false) {
  const run = new Run({ seed: seed, fx: false, timeline: false });
  const rng = (function () { let a = (seed ^ 0xA5A5A5A5) >>> 0; return function () { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  let guard = 0;
  while (!run.state.ended) {
    while (run.state.player.pendingLevelUps > 0) {
      const options = run.getChoices();
      assert.strictEqual(options.length, 3, '每次升级必须恰好给出 3 个选项');
      const keys = new Set(options.map(function (o) { return o.key; }));
      assert.strictEqual(keys.size, 3, '3 个选项 key 必须互不相同');
      run.applyChoice(Bot.choose(run.state, options, policy, rng));
    }
    if (run.state.ended) break;
    const input = Bot.move(run.state, CONFIG);
    if (legacy) input.quench = false;
    run.update(CONFIG.rules.fixedStep, input);
    if (++guard > 60000) throw new Error('run did not terminate');
  }
  return run.state.summary;
}

// 3) 同种子 + 同策略 → 完全复现
const a = play(12345, 'balanced');
const b = play(12345, 'balanced');
assert.deepStrictEqual(a, b, '同种子同策略必须得到完全一致的结果');

// 验证新版的同种子复现，并保留不使用新机制时的 B2.0 样例。
const c = play(30000, 'balanced');
assert.deepStrictEqual([c.result, c.time, c.level, c.kills], ['victory',525.65,33,1858]);
assert.deepStrictEqual([a.result, a.time, a.level], ['victory',515.03,29]);
const thresholds = CONFIG.nova.thresholds;
CONFIG.nova.thresholds = [];
const oldC = play(30000, 'balanced', true);
const oldA = play(12345, 'balanced', true);
CONFIG.nova.thresholds = thresholds;
assert.deepStrictEqual([oldC.result,oldC.time,oldC.level,oldC.kills], ['victory',526.52,33,1879]);
assert.deepStrictEqual([oldA.result,oldA.time,oldA.level], ['victory',516.92,29]);
assert.strictEqual(CONFIG.rules.fixedStep,1/60);
const guard = new Run({seed:1});
guard.state.passives.armor = 1;
guard._recompute();
guard._hurtPlayer(10,'test');
assert.strictEqual(guard.state.player.iframe,CONFIG.player.iframeSeconds + 1/60);
assert.strictEqual(play(53757,'balanced').seed,53757);
require('./core-test.cjs');
require('./forge-test.cjs');
require('./rush-test.cjs');
require('./pressure-test.cjs');
console.log('SMOKE OK');
console.log('  config.json == js/config.js');
console.log('  xpNeed(1/2/10) = 8 / 13 / 65');
console.log('  deterministic seed 12345:', a.result, a.time + 's', 'Lv' + a.level);
console.log('  seed 30000:', c.result, c.time + 's', 'Lv' + c.level, c.kills + ' kills');
