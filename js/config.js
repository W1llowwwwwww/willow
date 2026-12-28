/*
 * Furnace · a small survivors-like game demo
 * ------------------------------------------------------------------
 * 唯一数值来源（Single Source of Truth）
 *  - 网页游戏：index.html 直接加载本文件
 *  - 模拟器：balance/simulate.cjs 通过 require 读取
 *  - 平衡表 / 报告：balance/build_workbook.py 读取 balance/config.json
 *    （由 tools/export-config.cjs 从本文件导出，避免多处维护）
 *
 * 修改这里的数值 → 重新导出 config.json → 重跑模拟即可完成一次迭代。
 */
(function (root) {
  'use strict';

  const CONFIG = {
    meta: {
      title: 'Furnace',
      titleEn: 'FURNACE',
      tagline: '躲开弹幕，择机淬火，迎战熔炉之主。',
      version: '0.7.0',
      balanceTag: 'B2.5',
      updated: '2026-12-28'
    },

    /* ---------- 全局规则 ---------- */
    rules: {
      fixedStep: 1 / 60,          // 逻辑步长（浏览器与模拟器共用）
      maxTime: 900,               // 15:00 仍未击败首领 → 超时
      bossRateMul: 0.70,          // 首领存活期间普通刷怪速率倍率
      despawnRadius: 1850,        // 离玩家过远的敌人回收
      spawnMin: 900,              // 环形刷怪内径
      spawnMax: 1040,             // 环形刷怪外径
      maxEnemies: 240,            // 同屏上限（性能保护，正常对局不触发）
      startingWeapon: 'dart'
    },

    // 炉芯同时携带主动技的战斗参数与界面说明。冷却和持续时间按秒配置。
    defaultCore: 'gather',
    // 百炼突围独立配置。每波按对应普通局时刻计算小怪属性。
    rush: {
      dartLevel: 2, weaponLevel: 1, evolveLevel: 3, catalystLevel: 1,
      spawnMin: 490, spawnMax: 625, openingDistance: 375, specialDistance: 400,
      baseOre: 4, killsPerOre: 33, maxKillOre: 6, eliteOre: 3,
      heal: 45, overdriveMight: .25, overdriveHp: 20,
      prices: {primary:4, catalyst:3, dart:4, armor:3, repair:2, overdrive:5, ward:4},
      // 可选高压模式。时间单位为战斗秒，火线判定使用角色中心。
      pressure: {
        first:4, interval:8, warning:1.6, halfWidth:190, damage:27,
        open:8, window:10, distance:285, radius:54, bonus:2
      },
      routes: {
        halo: {name:'熔潮', catalyst:'vigor', every:3, radius:1.65, damage:1.75,
          hint:'每三次光环脉冲，额外爆发一圈远距离火浪。'},
        orbit: {name:'双星', catalyst:'magnet', count:2, radius:78, omega:-3.5, damage:1,
          hint:'内圈增加两颗逆向旋转的星体，扫过贴身的敌人。'},
        chain: {name:'回雷', catalyst:'haste', damage:1.35, silence:0.85,
          hint:'折返打击存活的首个目标，让它短暂失去碰撞伤害。'}
      },
      waves: [
        {name:'余烬初燃', duration:40, scaling:0, opening:8, rate:2.3, weights:{slime:.78,bat:.22}, hint:'清理煤渣与灰烬蝠，攒铁料打造武器'},
        {name:'炉甲围城', duration:40, scaling:75, opening:12, rate:3.5, weights:{beetle:.25,slime:.45,bat:.3}, hint:'甲虫行动缓慢，绕到侧面避免被围住'},
        {name:'焦土骑士', duration:40, scaling:160, opening:14, rate:4.6, special:'knight', weights:{slime:.35,bat:.3,beetle:.2,wisp:.15}, hint:'优先击败骑士，赚取额外铁料'},
        {name:'熔炉之主', duration:60, scaling:240, opening:6, rate:4.8, special:'warden', weights:{slime:.4,bat:.28,beetle:.16,wisp:.16}, hint:'躲开红色环带，倒计时结束前击败首领'}
      ]
    },
    // 限时锻台采用局部种子，跳过锻台不会消耗战斗随机数。
    forge: { times: [45, 165, 375], distance: 310, radius: 92, hold: 2.5, lifetime: 22,
      magneticGuard: 0.40 }, // 重铸过一次且同时持有星轨、雷火时的接触减伤比例
    cores: {
      gather: { name: '聚能', color: '#8cf5ec', cooldown: 12, duration: 1, radius: 260,
        hint: '清除近处弹幕，吸引经验晶石' },
      dash: { name: '焰步', color: '#ffb366', cooldown: 8, duration: 0.6,
        distance: 156, dashTime: 0.2, hint: '沿移动方向突进，穿过包围' },
      riposte: { name: '反击', color: '#ff96ae', cooldown: 12, duration: 1, radius: 235,
        damage: 40, perLevel: 4, hint: '免伤期间首次挡下攻击时震伤周围敌人' }
    },
    // 在跨过血线的地点锁定环带，不追踪角色。判定只看角色中心。
    nova: { thresholds: [0.75, 0.50, 0.25], delay: 1.6, inner: 116, outer: 360, damage: 45 },
    trial: {
      limit: 60, dartLevel: 4, secondaryLevel: 5,
      passives: { might:4, haste:4, armor:3, vigor:3, swift:2, magnet:1 },
      builds: [
        {id:'guard', weapons:['halo','orbit'], name:'双环守御', hint:'贴近首领，用光环和星体拦下弹幕。', color:'#ffbc69'},
        {id:'arc', weapons:['orbit','chain'], name:'星轨引雷', hint:'保持一个星轨的距离，让星体反复扫过首领。', color:'#76e7ff'},
        {id:'blaze', weapons:['halo','chain'], name:'雷火灼烧', hint:'靠近时叠加灼烧，撤退时用雷火持续输出。', color:'#ff8c7a'}
      ]
    },

    /* ---------- 玩家基础属性 ---------- */
    player: {
      radius: 14,
      speed: 190,                 // px/s
      maxHp: 100,
      armor: 0,
      iframeSeconds: 0.50,        // 受击后的无敌时间
      pickupRadius: 110,          // 经验拾取半径
      maxWeapons: 3
    },

    /* ---------- 升级曲线：升到下一级所需经验 ---------- */
    leveling: {
      // xpNeed(level) = xpBase + xpSlope * (level - 1) + xpQuad * (level - 1)^2
      xpBase: 8,
      xpSlope: 5,
      xpQuad: 0.15,
      levelUpHealPct: 0.08      // 每次升级回复 8% 最大生命
    },

    /* ---------- 被动加成（每级） ---------- */
    stats: {
      mightPerLevel: 0.15,        // 伤害 +15%
      hastePerLevel: 0.10,        // 攻击频率 +10%
      vigorHpPerLevel: 20,        // 最大生命 +20，并回复 20
      armorGuardFrames: 1,
      armorPerLevel: 4,           // 护甲 +4
      armorK: 40,                 // 减伤 = 护甲 / (护甲 + 40)
      swiftPerLevel: 0.06,        // 移速 +6%
      magnetMight: 0.01,
      magnetPerLevel: 0.30        // 拾取范围 +30%
    },

    /* ---------- 敌人随时间膨胀 ---------- */
    scaling: {
      // t 为分钟：hpMult(t) = 1 + hpLin*t + hpQuad*t^2
      hpLin: 0.40,
      hpQuad: 0.05,
      // dmgMult(t) = 1 + dmgLin*t
      dmgLin: 0.05
    },

    /* ---------- 四把武器（各 5 级） ---------- */
    weapons: [
      {
        id: 'dart',
        name: '灰烬飞刃',
        glyph: '刃',
        color: '#ffb45c',
        kind: 'dart',
        description: '向最近的敌人投出飞刃，命中后造成伤害，可穿透多个目标。',
        levels: [
          { dmg: 14, cd: 0.62, count: 1, pierce: 0, note: '初始武器' },
          { dmg: 19, cd: 0.62, count: 1, pierce: 0, note: '伤害 14 → 19' },
          { dmg: 19, cd: 0.62, count: 2, pierce: 0, note: '飞刃数量 1 → 2' },
          { dmg: 24, cd: 0.55, count: 2, pierce: 1, note: '伤害 19 → 24，冷却 0.62s → 0.55s，穿透 0 → 1' },
          { dmg: 30, cd: 0.48, count: 3, pierce: 1, note: '伤害 24 → 30，冷却 0.55s → 0.48s，飞刃数量 2 → 3' }
        ]
      },
      {
        id: 'halo',
        name: '灼烧光环',
        glyph: '环',
        color: '#ff7a4d',
        kind: 'halo',
        description: '以自身为中心周期性地灼烧范围内所有敌人；每次脉冲还能焚尽少量敌方弹幕。',
        levels: [
          { dmg: 6, tick: 0.55, radius: 130, burnMax: 1, note: '解锁：近身范围伤害 · 每次脉冲焚尽 1 枚弹幕' },
          { dmg: 8, tick: 0.55, radius: 145, burnMax: 1, note: '伤害 6 → 8，半径 130 → 145' },
          { dmg: 11, tick: 0.50, radius: 160, burnMax: 1, note: '伤害 8 → 11，间隔 0.55s → 0.50s，半径 145 → 160' },
          { dmg: 14, tick: 0.50, radius: 175, burnMax: 1, note: '伤害 11 → 14，半径 160 → 175' },
          { dmg: 18, tick: 0.45, radius: 195, burnMax: 2, note: '伤害 14 → 18，间隔 0.50s → 0.45s，半径 175 → 195，焚弹 1 → 2' }
        ]
      },
      {
        id: 'orbit',
        name: '星轨回旋',
        glyph: '轨',
        color: '#ffd36b',
        kind: 'orbit',
        description: '星体接触敌人造成伤害，外圈可拦截弹幕，注意星体间的空隙。',
        orbRadius: 11, bulletBlockPadding: 30,
        levels: [
          { dmg: 16, count: 2, radius: 120, omega: 2.0, hitCd: 0.55, note: '解锁：2 颗环绕星体' },
          { dmg: 22, count: 2, radius: 130, omega: 2.1, hitCd: 0.54, note: '伤害 16 → 22，半径 120 → 130，转速提升' },
          { dmg: 22, count: 3, radius: 140, omega: 2.2, hitCd: 0.52, note: '星体数量 2 → 3，半径 130 → 140，命中冷却 0.54s → 0.52s' },
          { dmg: 28, count: 3, radius: 150, omega: 2.3, hitCd: 0.48, note: '伤害 22 → 28，半径 140 → 150，命中冷却 0.52s → 0.48s' },
          { dmg: 30, count: 4, radius: 162, omega: 2.45, hitCd: 0.42, note: '星体数量 3 → 4，伤害 28 → 30，半径 150 → 162，命中冷却 0.48s → 0.42s' }
        ]
      },
      {
        id: 'chain',
        name: '连锁雷火',
        glyph: '雷',
        color: '#74e7ff',
        kind: 'chain',
        description: '召唤雷火在敌人之间跳跃，单次命中多个目标。',
        levels: [
          { dmg: 20, cd: 1.40, targets: 2, range: 520, jump: 170, note: '解锁：单次命中 2 个目标' },
          { dmg: 26, cd: 1.30, targets: 2, range: 520, jump: 170, note: '伤害 20 → 26，冷却 1.40s → 1.30s' },
          { dmg: 26, cd: 1.30, targets: 3, range: 520, jump: 175, note: '目标数 2 → 3，跳跃距离 170 → 175' },
          { dmg: 34, cd: 1.15, targets: 4, range: 540, jump: 180, note: '伤害 26 → 34，冷却 1.30s → 1.15s，目标数 3 → 4' },
          { dmg: 46, cd: 0.95, targets: 5, range: 560, jump: 190, note: '伤害 34 → 46，冷却 1.15s → 0.95s，目标数 4 → 5' }
        ]
      }
    ],

    /* ---------- 六个被动 ---------- */
    passives: [
      {
        id: 'might', name: '锐意', glyph: '锐', color: '#ff8a62', max: 5,
        desc: '所有武器伤害 +15% / 级',
        short: '伤害 +15%'
      },
      {
        id: 'haste', name: '急火', glyph: '速', color: '#ffe06a', max: 5,
        desc: '所有武器攻击频率 +10% / 级',
        short: '攻速 +10%'
      },
      {
        id: 'vigor', name: '坚毅', glyph: '体', color: '#8fe388', max: 5,
        desc: '最大生命 +20，并立即回复 20 生命 / 级',
        short: '生命 +20'
      },
      {
        id: 'armor', name: '磐石', glyph: '甲', color: '#8fb5ff', max: 5,
        desc: '每级护甲 +4，受击无敌延长 1/60 秒',
        short: '护甲 +4'
      },
      {
        id: 'swift', name: '步履', glyph: '行', color: '#7ee7e1', max: 5,
        desc: '移动速度 +6% / 级',
        short: '移速 +6%'
      },
      {
        id: 'magnet', name: '引火', glyph: '引', color: '#d6a4ff', max: 3,
        desc: '拾取范围 +30%、武器伤害 +1% / 级',
        short: '拾取 +30% · 伤害 +1%'
      }
    ],

    /* ---------- 敌人 ---------- */
    enemies: {
      slime: {
        name: '煤渣史莱姆', hp: 16, speed: 54, r: 13, dmg: 6, xp: 2,
        color: '#72e6a0', shape: 'slime', scales: true, weightName: '史莱姆'
      },
      bat: {
        name: '灰烬蝠', hp: 11, speed: 116, r: 10, dmg: 4, xp: 2,
        color: '#b99bff', shape: 'bat', scales: true, weightName: '灰烬蝠'
      },
      beetle: {
        name: '熔岩甲虫', hp: 48, speed: 40, r: 17, dmg: 12, xp: 6,
        color: '#ff8a5c', shape: 'beetle', scales: true, weightName: '熔岩甲虫'
      },
      wisp: {
        name: '火舌术士', hp: 24, speed: 50, r: 12, dmg: 7, xp: 4,
        color: '#59e1ff', shape: 'wisp', scales: true, weightName: '火舌术士',
        ranged: true, range: 280, keepMin: 195, shootInterval: 3.4,
        shotSpeed: 185, shotRadius: 6
      },
      knight: {
        name: '焦土骑士', hp: 1600, speed: 46, r: 30, dmg: 18, xp: 60,
        color: '#ff5577', shape: 'knight', scales: false, elite: true,
        healOnDeath: 20, weightName: '焦土骑士'
      },
      warden: {
        name: '熔炉之主', hp: 9000, speed: 40, r: 46, dmg: 26, xp: 150,
        color: '#ffb84d', shape: 'boss', scales: false, boss: true,
        bullets: 16, shotSpeed: 210, shotDmg: 14, shootInterval: 4.4,
        summonCount: 5, summonInterval: 12.5, summonPool: ['slime', 'bat'],
        enrageAt: 55, enrageShootMul: 0.65, enrageSummonMul: 0.75,
        weightName: '熔炉之主'
      }
    },

    /* ---------- 刷怪波次表（按秒切换，权重自动归一化） ---------- */
    waves: [
      { from: 0,   rate: 1.0, weights: { slime: 1 } },
      { from: 30,  rate: 1.3, weights: { slime: 1 } },
      { from: 60,  rate: 2.0, weights: { slime: 0.70, bat: 0.30 } },
      { from: 90,  rate: 2.6, weights: { slime: 0.60, bat: 0.40 } },
      { from: 120, rate: 3.2, weights: { slime: 0.50, bat: 0.30, beetle: 0.20 } },
      { from: 180, rate: 3.8, weights: { slime: 0.47, bat: 0.30, beetle: 0.16, wisp: 0.07 } },
      { from: 240, rate: 4.4, weights: { slime: 0.43, bat: 0.30, beetle: 0.18, wisp: 0.09 } },
      { from: 300, rate: 4.8, weights: { slime: 0.40, bat: 0.30, beetle: 0.20, wisp: 0.10 } },
      { from: 360, rate: 5.2, weights: { slime: 0.38, bat: 0.30, beetle: 0.21, wisp: 0.11 } },
      { from: 420, rate: 5.6, weights: { slime: 0.36, bat: 0.30, beetle: 0.22, wisp: 0.12 } },
      { from: 480, rate: 5.8, weights: { slime: 0.36, bat: 0.30, beetle: 0.22, wisp: 0.12 } },
      { from: 540, rate: 6.1, weights: { slime: 0.34, bat: 0.30, beetle: 0.23, wisp: 0.13 } },
      { from: 600, rate: 6.4, weights: { slime: 0.34, bat: 0.30, beetle: 0.23, wisp: 0.13 } },
      { from: 660, rate: 6.7, weights: { slime: 0.34, bat: 0.30, beetle: 0.23, wisp: 0.13 } },
      { from: 720, rate: 7.0, weights: { slime: 0.34, bat: 0.30, beetle: 0.23, wisp: 0.13 } }
    ],

    /* ---------- 剧本事件 ---------- */
    events: [
      { t: 300, enemy: 'knight', count: 1, dist: 600, label: '精英来袭 · 焦土骑士', sub: '击败它可以获得治疗与大量经验' },
      { t: 480, enemy: 'warden', count: 1, dist: 470, label: '熔炉之主 降临', sub: '击败首领即可完成试炼' }
    ]
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CONFIG;
  } else {
    root.EMBER_CONFIG = CONFIG;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
