/*
 * Furnace · 界面与流程
 * ------------------------------------------------------------------
 * 输入 → 引擎固定步长更新（1/60s）→ Canvas 绘制 + DOM HUD。
 * 1× / 2× / 4× 只改变「每帧跑几个逻辑步」，每一步仍是 1/60s，
 * 因此加速不会改变数值与随机序列。
 */
(function () {
  'use strict';

  const C = window.EMBER_CONFIG;
  const Engine = window.EmberEngine;
  const Bot = window.EmberBot;
  const STEP = C.rules.fixedStep;
  const $ = function (id) { return document.getElementById(id); };
  const renderer = new window.EmberRenderer($('game'), C);
  const STORAGE_KEY = 'willow.settings.v1';
  const SCORE_KEY = 'willow.highScore.v1';

  class AudioManager {
    constructor() { this.ctx = null; this.volume = 0.7; this.last = {}; }
    setVolume(v) { this.volume = Math.max(0, Math.min(1, v)); }
    tone(name, freq, duration, type, gain, delay) {
      if (this.volume <= 0) return;
      const nowMs = performance.now();
      if (this.last[name] && nowMs - this.last[name] < 45) return;
      this.last[name] = nowMs;
      if (!this.ctx || this.ctx.state !== 'running') return;
      const start = this.ctx.currentTime + (delay || 0);
      const osc = this.ctx.createOscillator();
      const amp = this.ctx.createGain();
      osc.type = type || 'sine'; osc.frequency.setValueAtTime(freq, start);
      amp.gain.setValueAtTime(0.0001, start);
      amp.gain.exponentialRampToValueAtTime(Math.max(0.0001, (gain || 0.12) * this.volume), start + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(amp); amp.connect(this.ctx.destination); osc.start(start); osc.stop(start + duration + 0.02);
    }
    play(name) {
      if (name === 'hurt') this.tone(name, 110, 0.16, 'sawtooth', 0.16);
      else if (name === 'pickup') this.tone(name, 620, 0.07, 'sine', 0.08);
      else if (name === 'upgrade') { this.tone(name, 520, 0.13, 'triangle', 0.11); this.tone(name + '2', 780, 0.17, 'triangle', 0.1, 0.08); }
      else if (name === 'boss') { this.tone(name, 82, 0.45, 'sawtooth', 0.18); this.tone(name + '2', 123, 0.5, 'square', 0.08, 0.12); }
      else if (name === 'victory') { [523, 659, 784].forEach((f, i) => this.tone(name + i, f, 0.3, 'triangle', 0.12, i * 0.12)); }
      else if (name === 'defeat') { this.tone(name, 180, 0.5, 'sawtooth', 0.12); this.tone(name + '2', 95, 0.7, 'triangle', 0.12, 0.18); }
    }
  }
  const audio = new AudioManager();
  function unlockSound() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC || !audio.volume) return;
      if (!audio.ctx) audio.ctx = new AC();
      if (audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
    } catch (_) { audio.ctx = null; }
  }
  document.addEventListener('pointerdown', unlockSound);
  document.addEventListener('keydown', unlockSound);
  let assisted = false;

  const els = {
    canvas: $('game'), hud: $('hud'), vignette: $('vignette'),
    level: $('hud-level'), hpBar: $('hp-bar'), hpFill: $('hp-fill'), hpText: $('hp-text'),
    xpFill: $('xp-fill'), xpText: $('xp-text'), time: $('hud-time'), phase: $('hud-phase'),
    bossbar: $('bossbar'), bossName: $('boss-name'), bossPct: $('boss-pct'), bossFill: $('boss-fill'),
    kills: $('hud-kills'), dps: $('hud-dps'), weapons: $('hud-weapons'), passives: $('hud-passives'),
    toast: $('toast'), toastTitle: $('toast-title'), toastSub: $('toast-sub'), autoBadge: $('auto-badge'),
    title: $('screen-title'), upgrade: $('screen-upgrade'), upgradeCards: $('upgrade-cards'),
    upgradeSub: $('upgrade-sub'), pause: $('screen-pause'), pauseStats: $('pause-stats'),
    end: $('screen-end'), endPanel: $('end-panel'), endEyebrow: $('end-eyebrow'), endTitle: $('end-title'),
    endSub: $('end-sub'), endStats: $('end-stats'), endBuild: $('end-build'), endNote: $('end-note'),
    speedSeg: $('speed-seg'), highScore: $('high-score'), touchControls: $('touch-controls'),
    joystick: $('joystick'), joystickKnob: $('joystick-knob')
  };

  let engine = null;
  let mode = 'title';            // title | playing | upgrade | paused | ended
  let autoMode = false;
  let speed = 1;
  let accumulator = 0;
  let lastTs = 0;
  let lastNoticeSeq = -1;
  let toastTimer = 0;
  let autoTimer = 0;
  let dpsSamples = [];
  let lastBuildKey = '';
  let lastVignette = -1;
  let keyboardKeys = new Set();
  let touchInput = { x: 0, y: 0 };
  let joystickPointer = null;
  let settings = { volume: 0.7 };

  const MOVE_KEYS = { w: 1, a: 1, s: 1, d: 1, arrowup: 1, arrowleft: 1, arrowdown: 1, arrowright: 1 };
  const PHASES = ['开局', '蝙蝠来袭', '蝙蝠来袭', '甲虫来袭', '术士来袭', '精英来袭', '压力上升', '首领前夜', '首领战', '首领战', '后期', '后期', '后期', '后期', '后期'];

  /* ============================ 小工具 ============================ */

  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    const m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtNum(n) { return Math.round(n).toLocaleString('en-US'); }
  function loadPersistent() {
    try { settings = Object.assign(settings, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')); } catch (e) { /* ignore */ }
    if (!Number.isFinite(settings.volume) || settings.volume < 0 || settings.volume > 1) settings.volume = 0.7;
    audio.setVolume(settings.volume);
    const pct = Math.round(settings.volume * 100);
    ['volume', 'pause-volume'].forEach(function (id) { if ($(id)) $(id).value = pct; });
    ['volume-value', 'pause-volume-value'].forEach(function (id) { if ($(id)) $(id).textContent = pct + '%'; });
    updateHighScore();
  }
  function saveVolume(value) {
    settings.volume = Math.max(0, Math.min(1, Number(value) / 100));
    audio.setVolume(settings.volume);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
    unlockSound();
    loadPersistent();
  }
  function scoreOf(sum) { return Math.max(0, Math.round(sum.kills * 10 + sum.level * 100 + (sum.result === 'victory' ? 5000 : 0))); }
  function updateHighScore() {
    let best = 0;
    try { best = Number(localStorage.getItem(SCORE_KEY) || 0); } catch (e) { /* ignore */ }
    if (els.highScore) els.highScore.textContent = best > 0 ? ('最高分：' + fmtNum(best)) : '最高分：—';
  }
  function saveHighScore(sum) {
    const score = scoreOf(sum);
    let best = 0;
    try { best = Number(localStorage.getItem(SCORE_KEY) || 0); if (score > best) localStorage.setItem(SCORE_KEY, String(score)); } catch (e) { /* ignore */ }
    updateHighScore(); return Math.max(best, score);
  }
  function randomSeed() {
    try {
      if (window.crypto && window.crypto.getRandomValues) {
        const a = new Uint32Array(1);
        window.crypto.getRandomValues(a);
        return (a[0] >>> 0) || 1;
      }
    } catch (e) { /* ignore */ }
    return ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
  }
  function parseSeed(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (Number.isFinite(n)) return (Math.abs(Math.floor(n)) >>> 0) || 1;
    let h = 2166136261;
    for (let i = 0; i < v.length; i++) { h ^= v.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) || 1;
  }
  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }
  function weaponDef(id) { return C.weapons.find(function (w) { return w.id === id; }); }
  function passiveDef(id) { return C.passives.find(function (p) { return p.id === id; }); }

  function sourceLabel(src) {
    if (!src) return '未知';
    if (src === 'wisp-bullet') return '火舌术士的弹幕';
    if (src === 'boss-bullet') return '熔炉之主的弹幕';
    if (src.indexOf('melee:') === 0) {
      const def = C.enemies[src.slice(6)];
      return (def ? def.name : src.slice(6)) + ' 的近身撞击';
    }
    return src;
  }

  /* ============================ 流程切换 ============================ */

  function clearTransients() {
    renderer.nums.length = 0; renderer.particles.length = 0; renderer.rings.length = 0; renderer.bolts.length = 0;
    renderer.shake = 0;
  }

  function setSpeed(v) {
    speed = (v === 2 || v === 4) ? v : 1;
    const bs = els.speedSeg.querySelectorAll('button');
    for (let i = 0; i < bs.length; i++) bs[i].classList.toggle('active', Number(bs[i].dataset.speed) === speed);
  }

  function setAutoBadge() {
    els.autoBadge.classList.toggle('hidden', !(autoMode && mode !== 'title' && mode !== 'ended'));
  }

  function startRun(opts) {
    opts = opts || {};
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0; }
    const seed = (opts.seed !== undefined && opts.seed !== null) ? (opts.seed >>> 0) : randomSeed();
    engine = new Engine.Run({ seed: seed, fx: true, timeline: true });
    autoMode = !!opts.auto;
    assisted = autoMode;
    mode = 'playing';
    setSpeed(opts.speed || (autoMode ? 4 : 1));
    accumulator = 0;
    dpsSamples = [];
    lastBuildKey = '';
    lastNoticeSeq = engine.state.notice.seq;
    lastVignette = -1;
    keyboardKeys.clear();
    touchInput = { x: 0, y: 0 };
    clearTransients();
    els.toast.classList.remove('show');
    els.title.classList.add('hidden');
    els.upgrade.classList.add('hidden');
    els.pause.classList.add('hidden');
    els.end.classList.add('hidden');
    els.vignette.style.opacity = '0';
    els.hud.classList.remove('hidden');
    els.touchControls.classList.toggle('hidden', !window.matchMedia('(pointer: coarse)').matches);
    setAutoBadge();
    if (!autoMode) showToast('移动躲避敌人，武器自动攻击', '靠近经验晶石升级 · 最多携带三把武器');
    updateHud();
  }

  function showTitle() {
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0; }
    engine = null;
    mode = 'title';
    autoMode = false;
    accumulator = 0;
    keyboardKeys.clear();
    touchInput = { x: 0, y: 0 };
    clearTransients();
    els.hud.classList.add('hidden');
    els.upgrade.classList.add('hidden');
    els.pause.classList.add('hidden');
    els.end.classList.add('hidden');
    els.toast.classList.remove('show');
    els.vignette.style.opacity = '0';
    els.title.classList.remove('hidden');
    els.touchControls.classList.add('hidden');
    updateHighScore();
  }

  function openUpgrade() {
    if (!engine) return;
    const s = engine.state;
    const choices = engine.getChoices();
    if (!choices || choices.length === 0) { mode = 'playing'; return; }
    releaseJoystick();
    mode = 'upgrade';
    const pending = s.player.pendingLevelUps;
    els.upgradeSub.textContent = '当前等级 ' + s.player.level + ' · 第 ' + (s.choiceLog.length + 1) + ' 次强化' + (pending > 1 ? ' · 连续升级 ×' + pending : '');
    els.upgradeCards.innerHTML = choices.map(function (c, i) {
      let detail = c.detail;
      if (c.id === 'armor') {
        const reduction = lv => (100 * Engine.damageReduction(lv * C.stats.armorPerLevel)).toFixed(1) + '%';
        detail = '减伤 ' + reduction(c.level - 1) + ' → ' + reduction(c.level);
      }
      if (c.id === 'magnet') {
        const radius = lv => Math.round(C.player.pickupRadius * (1 + C.stats.magnetPerLevel * lv));
        detail = '拾取半径 ' + radius(c.level - 1) + ' → ' + radius(c.level) + ' px';
      }
      return '<button type="button" class="upcard" data-idx="' + i + '" style="--c:' + c.color + ';animation-delay:' + (i * 55) + 'ms" aria-label="' + c.title + ' ' + c.subtitle + '">' +
        '<div class="card-top"><div class="glyph">' + c.icon + '</div><span class="tag">' + c.tag + '</span></div>' +
        '<div class="card-name">' + c.title + '</div>' +
        '<div class="card-sub">' + c.subtitle + '</div>' +
        '<div class="card-desc">' + c.desc + '</div>' +
        '<div class="card-detail">' + detail + '</div>' +
        '<span class="card-key">' + (i + 1) + '</span>' +
        '</button>';
    }).join('');
    els.upgrade.classList.remove('hidden');
    setAutoBadge();

    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    if (autoMode) {
      autoTimer = setTimeout(function () {
        autoTimer = 0;
        if (mode !== 'upgrade' || !engine || !autoMode) return;
        const opts = engine.state.pendingChoices;
        if (!opts || !opts.length) return;
        const pick = Bot.choose(engine.state, opts, 'balanced');
        let idx = 0;
        for (let i = 0; i < opts.length; i++) if (opts[i].key === pick.key) { idx = i; break; }
        chooseUpgrade(idx);
      }, 480);
    }
  }

  function chooseUpgrade(idx) {
    if (mode !== 'upgrade' || !engine) return;
    const opts = engine.state.pendingChoices;
    if (!opts || idx < 0 || idx >= opts.length) return;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    engine.applyChoice(opts[idx]);
    els.upgrade.classList.add('hidden');
    if (engine.state.ended) { finishRun(); return; }
    if (engine.state.player.pendingLevelUps > 0) { openUpgrade(); return; }
    mode = 'playing';
    accumulator = 0;
  }

  function togglePause() {
    if (!engine) return;
    if (mode === 'playing') {
      releaseJoystick();
      keyboardKeys.clear();
      mode = 'paused';
      els.pauseStats.innerHTML = '<span>存活 <b>' + fmtClock(engine.state.time) + '</b></span><span>等级 <b>' + engine.state.player.level + '</b></span><span>击杀 <b>' + engine.state.stats.kills + '</b></span>';
      els.pause.classList.remove('hidden');
    } else if (mode === 'paused') {
      mode = 'playing';
      els.pause.classList.add('hidden');
      lastTs = performance.now();
    }
  }

  function takeOver() {
    if (!autoMode) return;
    autoMode = false;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    setAutoBadge();
  }

  function finishRun() {
    if (!engine) return;
    mode = 'ended';
    accumulator = 0;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    fillEndScreen();
    const sum = engine.state.summary || engine.getSummary();
    if (!assisted) saveHighScore(sum);
    audio.play(sum.result === 'victory' ? 'victory' : 'defeat');
    els.upgrade.classList.add('hidden');
    els.pause.classList.add('hidden');
    els.end.classList.remove('hidden');
    setAutoBadge();
  }

  function fillEndScreen() {
    const s = engine.state, sum = s.summary || engine.getSummary();
    const result = sum.result || 'defeat';
    els.endPanel.dataset.result = result;
    let eyebrow = 'RUN COMPLETE', title = '通关成功', sub = '';
    if (result === 'victory') {
      sub = '你在 ' + fmtClock(sum.time) + ' 击败了熔炉之主。' + (sum.bossDownTime !== null ? ' 首领战用时 ' + (sum.bossDownTime - sum.bossSpawnTime).toFixed(1) + ' 秒。' : '');
    } else if (result === 'timeout') {
      eyebrow = 'RUN OVER · TIME OUT'; title = '超时';
      sub = '15 分钟内未能击败熔炉之主。' + (sum.deathSource ? '' : ' 调整构筑或输出节奏再试一次。');
    } else {
      eyebrow = 'RUN OVER'; title = '挑战失败';
      sub = '坚持了 ' + fmtClock(sum.time) + '。致命一击：' + sourceLabel(sum.deathSource) + '。';
    }
    els.endEyebrow.textContent = eyebrow;
    els.endTitle.textContent = title;
    els.endSub.textContent = sub;
    const dpsAvg = sum.time > 0 ? sum.damageDealt / sum.time : 0;
    const stats = [
      ['存活时间', fmtClock(sum.time)], ['等级', sum.level], ['击杀', fmtNum(sum.kills)], ['平均 DPS', fmtNum(dpsAvg)],
      ['造成伤害', fmtNum(sum.damageDealt)], ['承受伤害', fmtNum(sum.damageTaken)], ['精英击杀', sum.eliteKills], ['焚尽弹幕', fmtNum(sum.shotsBurned || 0)]
    ];
    els.endStats.innerHTML = stats.map(function (it) {
      return '<div class="end-stat"><small>' + it[0] + '</small><b>' + it[1] + '</b></div>';
    }).join('');
    const chips = [];
    C.weapons.forEach(function (w) {
      if (sum.weapons[w.id] > 0) chips.push('<span class="chip" style="--c:' + w.color + '">' + w.glyph + ' ' + w.name + '<b>Lv.' + sum.weapons[w.id] + '</b></span>');
    });
    C.passives.forEach(function (p) {
      if (sum.passives[p.id] > 0) chips.push('<span class="chip" style="--c:' + p.color + '">' + p.glyph + ' ' + p.name + '<b>Lv.' + sum.passives[p.id] + '</b></span>');
    });
    els.endBuild.innerHTML = chips.join('');
    const sources = Object.entries(s.stats.damageBySource).sort((a,b) => b[1]-a[1]);
    const shares = C.weapons.filter(w => sum.weapons[w.id]).map(w =>
      w.name + ' ' + Math.round(100*s.stats.byWeapon[w.id].dmg / Math.max(1, s.stats.damageDealt)) + '%');
    els.endSub.textContent += ' 有效伤害占比 ' + shares.join(' · ') +
      (sources.length ? '。主要承伤来自' + sourceLabel(sources[0][0]) + '。' : '。');
    els.endNote.textContent = (assisted ? '演示 / 跳时 · 不计纪录 · ' : '') + '得分 ' + fmtNum(scoreOf(sum)) + ' · Demo v' + C.meta.version + ' · 种子 ' + sum.seed + ' · 每局数据都可以导出。';
  }

  /* ============================ HUD ============================ */

  function showToast(text, sub) {
    els.toastTitle.textContent = text;
    els.toastSub.textContent = sub || '';
    els.toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('show'); toastTimer = 0; }, 2800);
  }

  function findBoss(s) {
    for (let i = 0; i < s.enemies.length; i++) if (s.enemies[i].isBoss && !s.enemies[i].dead) return s.enemies[i];
    return null;
  }

  function updateHud() {
    if (!engine) return;
    const s = engine.state, p = s.player;
    els.level.textContent = p.level;
    const hpFrac = Math.max(0, p.hp / p.maxHp);
    els.hpFill.style.width = (hpFrac * 100).toFixed(1) + '%';
    els.hpText.textContent = Math.ceil(p.hp) + ' / ' + Math.round(p.maxHp) + (p.shield > 0.5 ? '  + ' + Math.ceil(p.shield) + ' 护盾' : '');
    els.hpBar.classList.toggle('low', hpFrac < 0.3);
    els.xpFill.style.width = Math.max(0, Math.min(1, p.xp / p.xpNeed) * 100).toFixed(1) + '%';
    els.xpText.textContent = Math.floor(p.xp) + ' / ' + p.xpNeed;
    els.time.textContent = fmtClock(s.time);
    els.kills.textContent = fmtNum(s.stats.kills);

    // DPS：最近 3 秒滑动窗口
    const now = s.time;
    const last = dpsSamples[dpsSamples.length - 1];
    if (!last || now - last.t >= 0.1) {
      dpsSamples.push({ t: now, dmg: s.stats.damageDealt });
      if (dpsSamples.length > 120) dpsSamples.shift();
    }
    while (dpsSamples.length > 1 && now - dpsSamples[0].t > 3) dpsSamples.shift();
    const first = dpsSamples[0];
    const dt = now - first.t;
    const dps = dt > 0.3 ? (s.stats.damageDealt - first.dmg) / dt : 0;
    els.dps.textContent = fmtNum(dps);

    const boss = findBoss(s);
    if (boss) {
      const def = C.enemies[boss.type];
      els.bossbar.classList.remove('hidden');
      els.bossName.textContent = def.name + (boss.enraged ? ' · 狂暴' : '');
      els.bossPct.textContent = Math.ceil(boss.hp / boss.maxHp * 100) + '%';
      els.bossFill.style.width = (Math.max(0, boss.hp / boss.maxHp) * 100).toFixed(1) + '%';
      els.phase.textContent = '首领战 · ' + def.name + (boss.enraged ? ' · 狂暴' : '');
    } else {
      els.bossbar.classList.add('hidden');
      let elite = null;
      for (let i = 0; i < s.enemies.length; i++) if (s.enemies[i].isElite && !s.enemies[i].dead) { elite = s.enemies[i]; break; }
      if (elite) els.phase.textContent = '精英战 · ' + C.enemies[elite.type].name;
      else els.phase.textContent = PHASES[Math.min(PHASES.length - 1, Math.floor(s.time / 60))] || '战斗中';
    }

    // 构筑栏（只有变化时才重建 DOM）
    const key = JSON.stringify([Object.keys(s.weapons).map(function (k) { return k + s.weapons[k].level; }).sort(), s.passives]);
    if (key !== lastBuildKey) {
      lastBuildKey = key;
      let wh = '', ph = '';
      C.weapons.forEach(function (w) {
        const ww = s.weapons[w.id];
        if (ww) wh += '<div class="slot" style="--c:' + w.color + '"><span class="glyph">' + w.glyph + '</span><span class="s-name">' + w.name + '</span><span class="s-lvl">Lv.' + ww.level + '</span></div>';
      });
      C.passives.forEach(function (ps) {
        const lv = s.passives[ps.id];
        if (lv > 0) ph += '<div class="slot" style="--c:' + ps.color + '"><span class="glyph">' + ps.glyph + '</span><span class="s-name">' + ps.name + '</span><span class="s-lvl">Lv.' + lv + '</span></div>';
      });
      els.weapons.innerHTML = wh;
      els.passives.innerHTML = ph;
    }

    // 受击红晕
    const v = s.player.hurt > 0 ? Math.min(1, s.player.hurt / 0.35) : 0;
    if (Math.abs(v - lastVignette) > 0.01) {
      lastVignette = v;
      els.vignette.style.opacity = (v * 0.95).toFixed(2);
    }

    // 提示条
    if (s.notice && s.notice.seq !== lastNoticeSeq) {
      lastNoticeSeq = s.notice.seq;
      if (s.notice.text) showToast(s.notice.text, s.notice.sub);
    }
  }

  /* ============================ 输入 ============================ */

  function getInput() {
    if (autoMode) return Bot.move(engine.state, C);
    let x = 0, y = 0;
    if (keyboardKeys.has('a') || keyboardKeys.has('arrowleft')) x -= 1;
    if (keyboardKeys.has('d') || keyboardKeys.has('arrowright')) x += 1;
    if (keyboardKeys.has('w') || keyboardKeys.has('arrowup')) y -= 1;
    if (keyboardKeys.has('s') || keyboardKeys.has('arrowdown')) y += 1;
    x += touchInput.x; y += touchInput.y;
    return { x: x, y: y };
  }

  function updateJoystick(e) {
    const r = els.joystick.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const max = r.width * 0.34, d = Math.sqrt(dx * dx + dy * dy) || 1;
    const scale = d > max ? max / d : 1;
    const kx = dx * scale, ky = dy * scale;
    els.joystickKnob.style.transform = 'translate(calc(-50% + ' + kx + 'px), calc(-50% + ' + ky + 'px))';
    touchInput = { x: kx / max, y: ky / max };
  }
  els.joystick.addEventListener('pointerdown', function (e) {
    if (mode !== 'playing' || joystickPointer !== null) return;
    joystickPointer = e.pointerId; els.joystick.setPointerCapture(e.pointerId); updateJoystick(e); takeOver();
  });
  els.joystick.addEventListener('pointermove', function (e) { if (e.pointerId === joystickPointer) updateJoystick(e); });
  function releaseJoystick(e) {
    if (e && e.pointerId !== joystickPointer) return;
    joystickPointer = null; touchInput = { x: 0, y: 0 };
    els.joystickKnob.style.transform = 'translate(-50%, -50%)';
  }
  els.joystick.addEventListener('lostpointercapture', releaseJoystick);
  window.addEventListener('blur', () => releaseJoystick());
  els.joystick.addEventListener('pointerup', releaseJoystick);
  els.joystick.addEventListener('pointercancel', releaseJoystick);

  document.addEventListener('keydown', function (e) {
    if (e.target.type === 'range' && e.key.startsWith('Arrow')) return;
    const k = (e.key || '').toLowerCase();
    if (k === 'arrowup' || k === 'arrowdown' || k === 'arrowleft' || k === 'arrowright' || k === ' ') e.preventDefault();
    if (k === 'escape' || k === 'p') {
      if (mode === 'playing' || mode === 'paused') togglePause();
      return;
    }
    if (mode === 'title') { if (k === 'enter') startRun({ auto: false }); return; }
    if (mode === 'ended') { if (k === 'enter') startRun({ auto: false }); return; }
    if (autoMode && MOVE_KEYS[k]) takeOver();
    if (mode === 'upgrade') {
      if (k === '1' || k === '2' || k === '3') chooseUpgrade(parseInt(k, 10) - 1);
      return;
    }
    if (mode === 'playing' && MOVE_KEYS[k]) keyboardKeys.add(k);
  });
  document.addEventListener('keyup', function (e) {
    keyboardKeys.delete((e.key || '').toLowerCase());
  });
  window.addEventListener('blur', function () { keyboardKeys.clear(); });

  /* ============================ 按钮绑定 ============================ */

  $('btn-start').addEventListener('click', function () { startRun({ auto: false }); });
  $('btn-auto').addEventListener('click', function () { startRun({ auto: true, speed: 4 }); });
  els.speedSeg.addEventListener('click', function (e) {
    const b = e.target.closest('button');
    if (b) setSpeed(Number(b.dataset.speed));
  });
  $('btn-pause').addEventListener('click', function () { if (mode === 'playing' || mode === 'paused') togglePause(); });
  $('btn-resume').addEventListener('click', function () { if (mode === 'paused') togglePause(); });
  $('btn-restart').addEventListener('click', function () { startRun({ auto: false }); });
  $('btn-to-title').addEventListener('click', showTitle);
  els.upgradeCards.addEventListener('click', function (e) {
    const card = e.target.closest('.upcard');
    if (card) chooseUpgrade(Number(card.dataset.idx));
  });
  $('btn-again').addEventListener('click', function () { startRun({ auto: false }); });
  $('btn-replay-seed').addEventListener('click', function () { const seed = engine ? engine.seed : undefined; startRun({ auto: false, seed: seed }); });
  $('btn-end-title').addEventListener('click', showTitle);
  $('btn-export-json').addEventListener('click', exportTelemetryJSON);
  $('btn-export-csv').addEventListener('click', exportTelemetryCSV);
  ['volume', 'pause-volume'].forEach(function (id) {
    $(id).addEventListener('input', function (e) { saveVolume(e.target.value); });
  });

  /* ============================ 遥测导出 ============================ */

  function buildTelemetry() {
    const s = engine.state;
    return {
      meta: {
        game: C.meta.title, gameEn: C.meta.titleEn, version: C.meta.version, balanceTag: C.meta.balanceTag,
        exportedAt: new Date().toISOString(), seed: s.seed, assisted: assisted,
        note: '浏览器端遥测（真人操作或自动演绎均会生成）。逐秒采样包括伤害/承伤累计、等级、击杀、同屏敌人数。'
      },
      summary: s.summary || engine.getSummary(),
      buildLabel: engine.buildLabel(),
      stats: s.stats,
      choices: s.choiceLog,
      levelTimes: s.levelTimes,
      timeline: s.timeline,
      config: C
    };
  }

  function exportTelemetryJSON() {
    if (!engine) return;
    const s = engine.state;
    download('Furnace_telemetry_seed' + s.seed + '_' + (s.result || 'run') + '.json', JSON.stringify(buildTelemetry(), null, 2), 'application/json;charset=utf-8');
  }

  function exportTelemetryCSV() {
    if (!engine) return;
    const s = engine.state;
    const lines = ['t_seconds,level,hp,max_hp,kills,enemies,damage_dealt_cum,damage_taken_cum,xp_collected'];
    for (let i = 0; i < s.timeline.length; i++) {
      const r = s.timeline[i];
      lines.push([r.t, r.level, r.hp, r.maxHp, r.kills, r.enemies, r.dmg, r.taken, r.xp].join(','));
    }
    lines.push([Math.round(s.time * 10) / 10, s.player.level, Math.ceil(s.player.hp), Math.round(s.player.maxHp), s.stats.kills, s.enemies.length, Math.round(s.stats.damageDealt), Math.round(s.stats.damageTaken), s.stats.xpCollected].join(','));
    download('Furnace_timeline_seed' + s.seed + '.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  }

  /* ============================ 主循环 ============================ */

  const portrait = window.matchMedia('(orientation: portrait) and (max-width: 900px)');
  function frame(ts) {
    window.requestAnimationFrame(frame);
    const dtReal = lastTs ? Math.min(0.05, Math.max(0, (ts - lastTs) / 1000)) : 0;
    lastTs = ts;
    if (mode === 'title' || !engine) {
      renderer.drawIdle(dtReal || 1 / 60);
      return;
    }

    if (mode === 'playing' && portrait.matches) togglePause();
    // 固定步长
    if (mode === 'playing') {
      accumulator += dtReal * speed;
      let steps = 0;
      while (accumulator >= STEP && steps < 20) {
        if (engine.state.ended || engine.state.player.pendingLevelUps > 0) { accumulator = 0; break; }
        const before = {
          taken: engine.state.stats.damageTaken,
          xp: engine.state.stats.xpCollected,
          levels: engine.state.player.pendingLevelUps,
          boss: engine.state.flags.bossSpawned
        };
        engine.update(STEP, getInput());
        if (engine.state.stats.damageTaken > before.taken) audio.play('hurt');
        if (engine.state.stats.xpCollected > before.xp) audio.play('pickup');
        if (engine.state.player.pendingLevelUps > before.levels) audio.play('upgrade');
        if (!before.boss && engine.state.flags.bossSpawned) audio.play('boss');
        accumulator -= STEP;
        steps++;
      }
      if (accumulator > STEP * 8) accumulator = STEP * 4;
      if (engine.state.ended) finishRun();
      else if (engine.state.player.pendingLevelUps > 0) openUpgrade();
    }

    renderer.draw(engine.state, dtReal);

    if (mode === 'playing' || mode === 'upgrade') updateHud();
  }

  /* ============================ 启动 ============================ */

  const titleTagEl = $('title-tag');
  if (titleTagEl) titleTagEl.textContent = C.meta.balanceTag;
  loadPersistent();
  window.requestAnimationFrame(frame);

  const qs = new URLSearchParams(window.location.search);
  const qSeed = parseSeed(qs.get('seed'));
  if (qs.get('autostart') === '1' || qs.get('demo') === '1') {
    const qSpeed = Number(qs.get('speed') || 1);
    startRun({ auto: qs.get('auto') === '1' || qs.get('demo') === '1', seed: qSeed === null ? undefined : qSeed, speed: qSpeed });
  }

  /* 调试 / 自动化测试接口（不影响正常游戏） */
  window.__ember = {
    getEngine: function () { return engine; },
    getState: function () { return engine ? engine.state : null; },
    getMode: function () { return mode; },
    startRun: startRun,
    showTitle: showTitle,
    setSpeed: setSpeed,
    skipToTime: function (targetSec, stopAtUpgrade) {
      if (!engine) return null;
      assisted = true;
      if (mode === 'ended') return { ended: true, time: engine.state.time };
      if (mode === 'upgrade') { els.upgrade.classList.add('hidden'); mode = 'playing'; }
      if (mode === 'paused') { els.pause.classList.add('hidden'); mode = 'playing'; }
      const s = engine.state;
      const dt = C.rules.fixedStep;
      let guard = 0;
      while (s.time < targetSec && !s.ended && guard++ < 400000) {
        while (s.player.pendingLevelUps > 0 && !s.ended) {
          const opts = engine.getChoices();
          const pick = Bot.choose(s, opts, 'balanced');
          engine.applyChoice(pick);
        }
        if (s.ended) break;
        engine.update(dt, Bot.move(s, C));
        if (s.fx.length > 2000) s.fx.length = 0;
        if (stopAtUpgrade && s.player.pendingLevelUps > 0) break;
      }
      s.fx.length = 0;
      accumulator = 0;
      if (s.ended) finishRun();
      else if (s.player.pendingLevelUps > 0) openUpgrade();
      else { els.upgrade.classList.add('hidden'); mode = 'playing'; }
      return { time: s.time, level: s.player.level, hp: s.player.hp, result: s.result, mode: mode };
    }
  };

  // QA / 截图用：?autostart=1&seed=10000&skip=90[&stopupgrade=1]
  if (qs.get('skip')) {
    const skipSec = Number(qs.get('skip'));
    if (Number.isFinite(skipSec) && skipSec > 0) {
      window.__ember.skipToTime(skipSec, qs.get('stopupgrade') === '1');
    }
  }
})();
