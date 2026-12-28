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
  const botRoute = {pursueForge:true};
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
      else if (name === 'quench') this.tone(name, 370, 0.32, 'triangle', 0.2);
      else if (name === 'nova') this.tone(name, 92, 0.35, 'square', 0.06);
      else if (name === 'forge') this.tone(name, 960, 0.23, 'triangle', 0.15);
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
  let quenchQueued = false;
  const coarse = window.matchMedia('(pointer: coarse)');
  const qKey = () => coarse.matches ? '轻触' : '空格';
  const qButton = $('quench');
  const qTime = $('quench-time');
  const coreButtons = $('cores');
  for (const [id, core] of Object.entries(C.cores)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.core = id;
    b.style.setProperty('--tone', core.color);
    b.innerHTML = '<svg viewBox="0 0 32 32" aria-hidden="true"><use href="#ico-' + id + '"/></svg>' + core.name;
    b.title = core.hint;
    coreButtons.appendChild(b);
  }
  function showCore(id) {
    const core = C.cores[id];
    renderer.idleCore=id;
    for (const b of coreButtons.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.core === id));
    $('core-hint').textContent = core.hint + ' · 免伤 ' + core.duration + ' 秒 · 冷却 ' + core.cooldown + ' 秒';
    $('skill-icon').setAttribute('href','#ico-' + id);
    $('skill-name').textContent = core.name;
    qButton.style.setProperty('--tone', core.color);
    qButton.title = core.name + '淬火 · ' + $('core-hint').textContent;
    qButton.setAttribute('aria-label',qButton.title);
    const detail = id === 'dash' ? '松开方向键后沿上次方向突进。' : id === 'riposte' ?
      '反击伤害为 ' + core.damage + ' + 当前等级 × ' + core.perLevel + '。' : '';
    $('quench-guide').textContent = qButton.title + '。' + detail + '首领震荡时，离开红色环带或用淬火挡下冲击。';
  }
  coreButtons.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || mode !== 'title') return;
    settings.core = b.dataset.core;
    showCore(settings.core);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (_) {}
  });
  $('nova-ticks').innerHTML = C.nova.thresholds.map(t => '<i style="left:' + (t * 100) + '%"></i>').join('');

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
  const forgeStatus = $('forge-status'), forgeCaption = $('forge-caption'), forgeFill = $('forge-fill');
  const forgeTime = $('forge-time'), forgeArrow = $('forge-arrow'), reforgeButton = $('btn-reforge');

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
  let settings = { volume: 0.7, showDamage: true, allowShake: !matchMedia('(prefers-reduced-motion: reduce)').matches };

  const MOVE_KEYS = { w: 1, a: 1, s: 1, d: 1, arrowup: 1, arrowleft: 1, arrowdown: 1, arrowright: 1 };
  const PHASES = ['开局', '蝙蝠来袭', '蝙蝠来袭', '甲虫来袭', '术士来袭', '精英来袭', '压力上升', '首领前夜', '首领战', '首领战', '后期', '后期', '后期', '后期', '后期'];

  /* ============================ 小工具 ============================ */

  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    const m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtNum(n) { return Math.round(n).toLocaleString('en-US'); }
  function applyDisplay() {
    renderer.showDamage = $('show-damage').checked = settings.showDamage !== false;
    renderer.allowShake = $('allow-shake').checked = settings.allowShake !== false;
    if (!renderer.showDamage) renderer.nums.length = 0;
    if (!renderer.allowShake) renderer.shake = 0;
  }
  function loadPersistent() {
    try { settings = Object.assign(settings, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')); } catch (e) { /* ignore */ }
    if (!Number.isFinite(settings.volume) || settings.volume < 0 || settings.volume > 1) settings.volume = 0.7;
    if (!Object.hasOwn(C.cores, settings.core)) settings.core = C.defaultCore;
    applyDisplay();
    showCore(engine ? engine.state.core : settings.core);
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
    if (els.highScore) els.highScore.textContent = '最高分 ' + (best > 0 ? fmtNum(best) : '—');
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

  // 同一物品在选卡、工坊、战斗栏、挑战预设和结算中使用相同的轮廓。
  const marks={
    dart:'<path d="M6 23 13 10 29 3 22 19 9 26ZM8 24 3 29M6 17 15 26M11 21 23 9"/><path d="M15 10 29 3 12 20Z" fill="currentColor" stroke="none"/>',
    halo:'<path d="M8 22Q3 14 12 7L12 14Q18 9 16 2Q27 10 24 22M13 22Q12 17 17 13L20 22" fill="currentColor" stroke="none"/><ellipse cx="16" cy="22" rx="14" ry="5"/><path d="M10 24Q16 31 22 24"/>',
    orbit:'<ellipse cx="16" cy="16" rx="14" ry="6" transform="rotate(-38 16 16)"/><ellipse cx="16" cy="16" rx="14" ry="6" transform="rotate(38 16 16)"/><circle cx="16" cy="16" r="2" fill="currentColor"/><circle cx="26" cy="9" r="2.5" fill="currentColor"/>',
    chain:'<path d="M17 3 6 18H15L12 29 27 12H17L22 3Z" fill="currentColor" stroke="none"/><path d="M4 13 9 6M26 21 22 26"/>',
    might:'<path d="M4 16 16 4 28 16 16 28ZM10 16 16 10 22 16M16 11V22"/>',
    haste:'<path d="M4 7 13 16 4 25M15 7 24 16 15 25" stroke-width="4"/><path d="M3 16H6"/>',
    vigor:'<path d="M16 28 5 17C-3 7 10 0 16 10 22 0 35 7 27 17ZM5 16H11L14 12 17 20 20 16H27"/>',
    armor:'<path d="M16 3 28 8V15Q27 23 16 29 5 23 4 15V8ZM16 9 10 12 11 18 16 22 21 18 22 12Z"/><path d="M16 10V22" stroke-width="3"/>',
    swift:'<path d="M4 21 14 9 29 5 23 13 14 15 20 17 14 22 9 22 6 27ZM5 11 9 10M2 16 6 15"/>',
    magnet:'<path d="M5 6H12V17A4 4 0 0 0 20 17V6H27V17A11 11 0 0 1 5 17ZM6 12H11M21 12H26"/>',
    repair:'<path d="M12 4H20V12H28V20H20V28H12V20H4V12H12Z" fill="currentColor" stroke="none"/>',
    overdrive:'<path d="M13 2Q16 9 11 14L8 8Q-3 23 13 29Q7 23 17 15Q23 23 18 29Q32 26 27 10L23 15Q23 6 13 2Z" fill="currentColor" stroke="none"/>',
    ward:'<path d="M16 3 28 8V16Q26 24 16 29 6 24 4 16V8ZM8 16H12L14 11 18 21 20 16H24"/>'
  };
  function mark(id) {
    return '<svg class="item-mark" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(marks[id]||marks.repair)+'</svg>';
  }

  function sourceLabel(src) {
    if (!src) return '未知';
    if (src==='pressure') return '高压火线';
    if (src === 'boss-nova') return '熔炉之主的炉心震荡';
    if (src === 'wisp-bullet') return '火舌术士的弹幕';
    if (src === 'boss-bullet') return '熔炉之主的弹幕';
    if (src.indexOf('melee:') === 0) {
      const def = C.enemies[src.slice(6)];
      return (def ? def.name : src.slice(6)) + ' 的近身撞击';
    }
    return src;
  }

  /* ============================ 流程切换 ============================ */

  // 按炉芯与构筑分开记录挑战用时，完整普通局的总分单独保存。
  function trialTime(id, seconds) {
    const key = 'furnace.trial.' + C.meta.balanceTag + '.' + settings.core + '.' + id;
    let best = 0;
    try {
      best = Number(localStorage.getItem(key));
      // 首领挑战的规则没有变化，沿用上一版的同组合最快时间。
      if (C.meta.balanceTag==='B2.5') {
        for (const tag of ['B2.2','B2.3','B2.4']) {
          const old=Number(localStorage.getItem('furnace.trial.'+tag+'.'+settings.core+'.'+id));
          if (old>0 && old<=C.trial.limit && (!(best>0)||old<best)) best=old;
        }
      }
      if (seconds && (!(best > 0) || seconds < best)) {
        localStorage.setItem(key, String(seconds));
        best = seconds;
      }
    } catch (_) { return null; }
    return best > 0 && best <= C.trial.limit ? best : null;
  }

  function openTrial() {
    if (mode !== 'title') return;
    mode = 'trial';
    els.title.classList.add('hidden');
    $('trial-intro').textContent = C.cores[settings.core].name + '炉芯 · 选择一组武器，' + C.trial.limit + ' 秒内击败熔炉之主';
    $('trial-builds').innerHTML = C.trial.builds.map((kit,i) => {
      const best = trialTime(kit.id);
      const list = [C.rules.startingWeapon,...kit.weapons].map(id => weaponDef(id));
      const glyphs = list.map(w => '<span style="color:' + w.color + '">' + mark(w.id) + '</span>').join('');
      return '<button type="button" class="trial-build" data-build="' + kit.id + '" style="--tone:'+kit.color+'">' +
        '<span class="trial-top"><b>' + kit.name + '</b><kbd>' + (i+1) + '</kbd></span>' +
        '<span class="trial-icons">' + glyphs + '</span><span class="trial-weapons">' +
        list.map(w=>w.id === 'orbit' ? w.name.slice(0,2) : w.name.slice(-2)).join(' · ') + '</span>' +
        '<span class="trial-tip">' + kit.hint + '</span>' +
        '<span class="trial-best">' + (best ? '最佳 ' + best.toFixed(2) + ' 秒' : '挑战这套构筑') + '</span></button>';
    }).join('');
    $('screen-trial').classList.remove('hidden');
  }

  const rush = C.rush;
  $('survival-time').textContent = C.events.find(w=>C.enemies[w.enemy]?.boss).t/60+' 分钟见首领';
  $('rush-minutes').textContent = rush.waves.length+' 波 · '+rush.waves.reduce((n,w)=>n+w.duration,0)/60+' 分钟';
  $('trial-seconds').textContent = C.trial.limit+' 秒决战';
  const routes = Object.keys(rush.routes);
  let basket = new Set();
  const routeColors = {halo:'#ff9363',orbit:'#ffd878',chain:'#89e5ff'};
  const oreIcon = '<svg class="ore-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 13 7 5 18 4 22 11 16 20 6 19Z" fill="currentColor"/><path d="M2 13 13 12 18 4M13 12 16 20" stroke="#8a492c" stroke-width="1.8" fill="none"/></svg>';

  function emblem(id) {
    const glyphs = {
      halo:'<path d="M60 9C65 30 45 37 48 55L36 43C20 68 35 96 60 99C89 97 99 66 82 39L76 55Q78 25 60 9Z" fill="currentColor"/><path d="M61 49Q41 77 60 92Q79 79 61 49Z" fill="#381e20"/><ellipse cx="60" cy="80" rx="52" ry="14" fill="none" stroke="#ffdaa2" stroke-width="2"/>',
      orbit:'<g fill="none" stroke="currentColor" stroke-width="2.4"><ellipse cx="60" cy="60" rx="52" ry="22" transform="rotate(-38 60 60)"/><ellipse cx="60" cy="60" rx="52" ry="22" transform="rotate(38 60 60)"/></g><g fill="currentColor"><path d="M60 36 69 55 86 60 69 66 60 84 52 66 34 60 52 55Z"/><circle cx="32" cy="33" r="7"/><circle cx="88" cy="87" r="7"/></g>',
      chain:'<path d="M64 12 28 68H53L40 110 94 45H66L82 12Z" fill="currentColor"/><path d="M26 85 16 85 27 97 37 85M17 85Q8 54 33 29M95 34 104 34 94 22 84 34M104 34Q113 66 87 91" fill="none" stroke="#cfb2ff" stroke-width="3"/>'
    };
    return '<svg class="emblem" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" fill="none" stroke="currentColor" stroke-dasharray="1 6" stroke-width="4" opacity=".42"/>'+glyphs[id]+'</svg>';
  }

  let pressureMode=false;
  const rail=$('wave-rail'), heatStatus=$('heat-status');
  const segments=rush.waves.map(w=>{
    const bar=document.createElement('i');
    bar.style.flex=w.duration;
    rail.appendChild(bar);
    return bar;
  });
  function rushTime(id,seconds,pressure=pressureMode) {
    const bucket=pressure?'pressure.'+C.meta.balanceTag:'B2.4';
    const key = 'furnace.rush.' + bucket + '.' + settings.core + '.' + id;
    try {
      const old = Number(localStorage.getItem(key));
      if (seconds>0 && (!(old>0) || seconds<old)) {
        localStorage.setItem(key,String(seconds));
        return seconds;
      }
      return old>0 && Number.isFinite(old) ? old : null;
    } catch (_) { return null; }
  }

  function openRush(high=false) {
    if (mode!=='title') return;
    mode='rush';
    els.title.classList.add('hidden');
    showRoutes(high===true);
    $('screen-rush').classList.remove('hidden');
  }
  function showRoutes(high) {
    pressureMode=high;
    $('screen-rush').classList.toggle('high',high);
    $('heat-brief').classList.toggle('hidden',!high);
    $('heat-bonus').textContent='取铁 +'+rush.pressure.bonus+' · 火线继续';
    for (const b of $('pressure-switch').children) b.setAttribute('aria-pressed',String(b.dataset.heat===String(Number(high))));
    const boss=rush.waves[rush.waves.length-1];
    $('rush-intro').textContent=C.cores[settings.core].name+'炉芯 · 选一把武器搭配飞刃，撑过 '+(rush.waves.length-1)+' 波，每波 '+rush.waves[0].duration+' 秒，再用 '+boss.duration+' 秒击败首领';
    $('rush-routes').innerHTML=routes.map((id,i)=>{
      const spec=rush.routes[id], best=rushTime(id);
      return '<button type="button" data-route="'+id+'" style="--tone:'+routeColors[id]+'">'+
        '<span class="route-no">0'+(i+1)+' <kbd>'+(i+1)+'</kbd></span>'+emblem(id)+
        '<b>'+spec.name+'</b><strong>'+weaponDef(id).name+' Lv.'+rush.evolveLevel+' ＋ '+passiveDef(spec.catalyst).name+' Lv.'+rush.catalystLevel+'</strong>'+
        '<span class="route-note">'+spec.hint+'</span><span class="launch">'+(best?'最快 '+best.toFixed(2)+' 秒':'选择路线')+'　→</span></button>';
    }).join('');
    $('rush-help').textContent=high?'走进阀门即可选择。终波没有阀门，注意火线。':'击杀攒铁料，波间买强化。满足配方后自动进化。';
  }

  function routePlan(s,cart) {
    const a=s.rush, spec=rush.routes[a.id], cat=spec.catalyst;
    const w=s.weapons[a.id].level+(cart && cart.has('primary') ? 1 : 0);
    const lv=s.passives[cat]+(cart && cart.has('catalyst') ? 1 : 0);
    const ready=w>=rush.evolveLevel && lv>=rush.catalystLevel;
    if (a.evolved) return '◆ '+spec.name+' 已进化';
    if (ready) return '◆ 结账后进化为「'+spec.name+'」';
    return spec.name+'配方　'+weaponDef(a.id).name+' '+Math.min(w,rush.evolveLevel)+'/'+rush.evolveLevel+
      '　＋　'+passiveDef(cat).name+' '+Math.min(lv,rush.catalystLevel)+'/'+rush.catalystLevel;
  }

  function drawShop() {
    const s=engine.state, a=s.rush, cat=rush.routes[a.id].catalyst;
    const wave=a.log[a.log.length-1], next=rush.waves[a.wave+1];
    const stock=engine.stock(), chosen=id=>basket.has(id);
    const total=stock.reduce((n,o)=>n+(chosen(o.id)?o.cost:0),0);
    const left=a.ore-total;
    const health=engine.previewHealth([...basket]);
    const changing=health.hp!==s.player.hp || health.maxHp!==s.player.maxHp;
    const w=id=>[weaponDef(id).name,'武器 Lv.'+s.weapons[id].level+' → '+(s.weapons[id].level+1),id,weaponDef(id).color];
    const ps=id=>[passiveDef(id).name,passiveDef(id).short,id,passiveDef(id).color];
    const goods={
      primary:w(a.id), catalyst:ps(cat), dart:w(C.rules.startingWeapon), armor:ps('armor'),
      repair:['修补','回复 '+Math.ceil(health.repair)+' 生命','repair','#8fe388'],
      overdrive:['过载','伤害 +'+Math.round(rush.overdriveMight*100)+'% · 生命上限 −'+rush.overdriveHp,'overdrive','#ff8271'],
      ward:['防震炉盾',s.pressure?'只挡一次首领震荡，不能挡火线。':'自动挡下一次震荡。躲开或淬火成功时保留。','ward','#80f2d9']
    };
    $('wave-recap').textContent='第 '+wave.wave+' 波完成　'+wave.kills+' 击杀　+'+wave.earned+' 铁料'+
      (wave.bonus?'（含取铁 +'+wave.bonus+'）':s.pressure?.vented?' · 已泄压':'');
    $('next-title').textContent='下一波 · '+next.name+'　'+next.duration+' 秒';
    $('shop-ore').innerHTML=oreIcon+'<b>'+left+'</b> 剩余铁料';
    $('shop-plan').textContent=routePlan(s,basket)+'　｜　'+(changing?'结账后':'')+'生命 '+Math.ceil(health.hp)+' / '+health.maxHp;
    $('shop-plan').style.color=routeColors[a.id];
    $('screen-shop').classList.toggle('final-shop',stock.some(o=>o.id==='ward'));
    $('shop-items').innerHTML=stock.map((o,i)=>{
      const [name,desc,icon,color]=goods[o.id], yes=chosen(o.id);
      const blocked=!o.available || (!yes && (o.cost>left || (o.id==='repair' && !health.repair)));
      const sold=o.id==='repair'?'生命已满':o.id==='overdrive'?'已安装':'已满级';
      return '<button type="button" data-item="'+o.id+'" aria-pressed="'+yes+'" style="--tone:'+color+'" '+(blocked?'disabled':'')+'>'+
        '<span class="shop-icon">'+mark(icon)+'</span><b>'+name+'</b><span class="price">'+(yes?'✓ ':oreIcon)+o.cost+'</span>'+
        '<span class="shop-desc">'+(o.available && !(o.id==='repair' && !health.repair)?desc:sold)+'</span><kbd>'+(i+1)+'</kbd></button>';
    }).join('');
    $('shop-help').textContent=(a.wave===rush.waves.length-2?'最后一次整备。':'终波前可用 '+rush.prices.ward+' 铁料买炉盾。')+'出战时扣除铁料。';
    $('shop-suggest').textContent=basket.size?'清空选择':'推荐搭配';
    $('shop-suggest').disabled=!basket.size && !Bot.shop(engine,'balanced').length;
    $('shop-go').innerHTML=(total?'花 '+total+' 铁料 · ':'')+'出战'+(coarse.matches?'':' <small>Enter</small>');
  }
  function toggleItem(id) {
    const btn=$('shop-items').querySelector('[data-item="'+id+'"]');
    if (mode!=='shop' || !btn || btn.disabled) return;
    const focused=document.activeElement===btn;
    if (basket.has(id)) basket.delete(id); else basket.add(id);
    if (basket.has('repair') && !engine.previewHealth([...basket]).repair) basket.delete('repair');
    drawShop();
    if (focused) $('shop-items').querySelector('[data-item="'+id+'"]').focus({preventScroll:true});
  }
  function openShop() {
    mode='shop';
    els.hud.inert=true;
    clearTransients(); keyboardKeys.clear();
    els.upgrade.classList.add('hidden');
    basket.clear();
    drawShop();
    $('screen-shop').classList.remove('hidden');
    audio.play('forge');
    if (autoMode) {
      basket=new Set(Bot.shop(engine,'balanced'));
      drawShop();
      autoTimer=setTimeout(()=>{if(mode==='shop' && autoMode) leaveShop();},1200);
    }
  }
  function leaveShop() {
    if (mode!=='shop' || !engine.nextWave([...basket])) return;
    if (document.activeElement.closest('#screen-shop')) document.activeElement.blur();
    $('screen-shop').classList.add('hidden');
    mode='playing'; els.hud.inert=false; accumulator=0; lastTs=performance.now(); dpsSamples=[];
    clearTransients(); keyboardKeys.clear();
    audio.play(engine.state.flags.bossSpawned?'boss':'upgrade');
    updateHud();
  }
  function replay(sameSeed) {
    startRun({trial: engine && engine.state.trial, rush:engine?.state.rush?.id,pressure:!!engine?.state.pressure,seed: sameSeed && engine ? engine.seed : undefined});
  }

  function clearTransients() {
    quenchQueued = false;
    releaseJoystick();
    renderer.nums.length = 0; renderer.particles.length = 0; renderer.rings.length = 0; renderer.bolts.length = 0;
    renderer.shake = 0;
    renderer.eruption=null;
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
    $('screen-trial').classList.add('hidden');
    $('screen-rush').classList.add('hidden');
    $('screen-shop').classList.add('hidden');
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0; }
    const seed = (opts.seed !== undefined && opts.seed !== null) ? (opts.seed >>> 0) : randomSeed();
    engine = new Engine.Run({ seed: seed, core: settings.core, trial:opts.trial, rush:opts.rush, pressure:!!(opts.rush && opts.pressure), fx: true, timeline: true });
    rail.classList.toggle('hidden',!opts.rush);
    els.hud.classList.toggle('high',!!engine.state.pressure);
    heatStatus.classList.add('hidden');
    els.hud.classList.remove('eruption');
    showCore(engine.state.core);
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
    els.hud.inert=false;
    els.touchControls.classList.toggle('hidden', !window.matchMedia('(pointer: coarse)').matches);
    setAutoBadge();
    const core = C.cores[engine.state.core];
    if (opts.trial) {
      showToast('首领挑战 · ' + C.trial.limit + ' 秒', '离开红色环带，或在震荡前' + qKey() + core.name);
      audio.play('boss');
    } else if (opts.rush) showToast(engine.state.notice.text,engine.state.notice.sub);
    else if (!autoMode) showToast('移动躲弹 · 拾取晶石升级', qKey() + core.name + ' · ' + core.hint);
    updateHud();
  }

  function showTitle() {
    $('screen-rush').classList.add('hidden');
    $('screen-shop').classList.add('hidden');
    $('screen-trial').classList.add('hidden');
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
    quenchQueued = false;
    const s = engine.state;
    const choices = autoMode ? Bot.prepareChoices(engine,'balanced') : engine.getChoices();
    if (!choices || choices.length === 0) { mode = 'playing'; return; }
    releaseJoystick();
    mode = 'upgrade';
    els.hud.inert=true;
    const pending = s.player.pendingLevelUps;
    const weapons = Object.keys(s.weapons).map(id => weaponDef(id).name + ' Lv.' + s.weapons[id].level);
    $('rush-progress').classList.toggle('hidden',!s.rush);
    if (s.rush) {
      $('rush-progress').textContent=routePlan(s);
      $('rush-progress').style.color=routeColors[s.rush.id];
    }
    $('upgrade-kit').textContent = '武器 ' + weapons.length + '/' + C.player.maxWeapons + '　' + weapons.join(' · ') +
      (s.derived.magneticGuard ? '　磁轨已激活' : '');
    $('forge-actions').classList.toggle('hidden', !s.stamps && !s.reforged);
    $('forge-stock').textContent = '炉印 × ' + s.stamps;
    const onReserve = s.reforged && choices === s.reserve;
    reforgeButton.disabled = !s.reserve || autoMode;
    const label = s.reforged ? (onReserve ? '查看原卡' : '查看新卡') : '重铸一次';
    reforgeButton.textContent = (coarse.matches ? '' : 'R  ') + label;
    $('forge-info').textContent = !s.reserve ? '没有其他可选强化' : s.reforged ?
      (onReserve ? '新卡 · 免费切换' : '原卡 · 免费切换') :
      (s.weapons.orbit && s.weapons.chain && !s.hasReforged ? '耗 1 枚激活磁轨，可切回' : '消耗 1 枚，可切回原卡');
    els.upgradeSub.textContent = '当前等级 ' + s.player.level + ' · 第 ' + (s.choiceLog.length + 1) + ' 次强化' + (pending > 1 ? ' · 连续升级 ×' + pending : '');
    els.upgradeCards.innerHTML = choices.map(function (c, i) {
      let detail = c.detail, recipe = '';
      if (s.rush && !s.rush.evolved) {
        const id=s.rush.id, route=rush.routes[id];
        const weapon=c.id===id && c.level<=rush.evolveLevel;
        const passive=c.id===route.catalyst && c.level<=rush.catalystLevel;
        if (weapon || passive) {
          const completes=(weapon ? c.level : s.weapons[id].level)>=rush.evolveLevel &&
            (passive ? c.level : s.passives[route.catalyst])>=rush.catalystLevel;
          recipe=completes?'立即进化':'◆ '+route.name+'配方';
        }
      }
      if (!s.trial && !s.rush && c.kind === 'weapon-new' &&
        ((c.id === 'orbit' && s.weapons.chain) || (c.id === 'chain' && s.weapons.orbit))) {
        detail = (s.hasReforged ? '激活磁轨' : '重铸后激活磁轨') + ' · 接触减伤 ' + Math.round(C.forge.magneticGuard*100) + '%';
      }
      if (c.id === 'armor') {
        const reduction = lv => (100 * Engine.damageReduction(lv * C.stats.armorPerLevel)).toFixed(1) + '%';
        detail = '减伤 ' + reduction(c.level - 1) + ' → ' + reduction(c.level);
      }
      if (c.id === 'magnet') {
        const radius = lv => Math.round(C.player.pickupRadius * (1 + C.stats.magnetPerLevel * lv));
        detail = '拾取半径 ' + radius(c.level - 1) + ' → ' + radius(c.level) + ' px';
      }
      const pips = c.maxLevel ? '<span class="ranks" aria-hidden="true">'+Array.from({length:c.maxLevel},(_,n)=>
        '<i class="'+(n<c.level-1?'owned':n===c.level-1?'next':'')+'"></i>').join('')+'</span>' : '';
      return '<button type="button" class="upcard" data-idx="' + i + '" style="--c:' + c.color + ';animation-delay:' + (i * 45) + 'ms">' +
        '<div class="card-top"><div class="glyph">' + mark(c.id) + '</div><span class="tag'+(recipe?' recipe':'')+'">' + (recipe || c.tag) + '</span></div>' +
        '<div class="card-name">' + c.title + '</div>' +
        '<div class="card-sub">' + c.subtitle + pips + '</div>' +
        '<div class="card-desc">' + c.desc + '</div>' +
        '<div class="card-detail">' + detail + '</div>' +
        '<span class="card-key" aria-hidden="true">' + (i + 1) + '</span>' +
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

  function showAlternative() {
    if (mode !== 'upgrade' || autoMode || !engine || !engine.reforge()) return;
    audio.play('forge');
    openUpgrade();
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
    if (engine.state.rush?.shop) { openShop(); return; }
    mode = 'playing';
    els.hud.inert=false;
    accumulator = 0;
  }

  function togglePause() {
    if (!engine) return;
    if (mode === 'playing') {
      quenchQueued = false;
      releaseJoystick();
      keyboardKeys.clear();
      mode = 'paused';
      els.hud.inert=true;
      const s = engine.state;
      els.pauseStats.innerHTML = '<span>存活 <b>' + fmtClock(s.time) + '</b></span><span>等级 <b>' + s.player.level + '</b></span><span>击杀 <b>' + s.stats.kills + '</b></span>' +
        (s.rush ? '<span>铁料 <b>'+s.rush.ore+'</b></span>' : !s.trial ? '<span>炉印 <b>' + s.stamps + '</b></span>' : '');
      const next = C.forge.times[s.forgeIndex];
      $('quench-guide').textContent = qButton.title + '。' + (s.trial || s.flags.bossSpawned ?
        '避开红色环带，或在震荡前使用淬火。' :
        (s.forge ? '锻台已开启。' : next !== undefined ? '下次锻台 ' + fmtClock(next) + '。' : '') +
        '入圈累计 ' + C.forge.hold + ' 秒得炉印，升级时可重铸。重铸过一次，星轨搭配雷火可减免 ' + Math.round(C.forge.magneticGuard*100) + '% 接触伤害。');
      if (s.rush) {
        const a=s.rush;
        $('quench-guide').textContent=routePlan(s)+'。'+rush.routes[a.id].hint+
          (a.wave===rush.waves.length-1 ? (a.ward?'炉盾可挡一次震荡。':a.wardUsed?'炉盾已消耗。':'')+'箭头指向最近的震荡边界，请留意敌人。' : '每击杀 '+rush.killsPerOre+' 只敌人额外获得 1 铁料，波间可购买强化。');
      }
      if (s.pressure) $('quench-guide').textContent=routePlan(s)+'。在火线爆发前离开橙色区域或淬火。'+
        (s.flags.bossSpawned?'防震炉盾只能挡震荡。':'蓝阀停火至波末，金阀额外 +'+rush.pressure.bonus+' 铁料。');
      $('control-guide').textContent=coarse.matches?'左半屏拖动 · 右下角淬火 · 轻触选卡':
        'WASD、方向键或按住左键移动　·　空格或右键淬火　·　1–3 选卡';
      els.pause.classList.remove('hidden');
    } else if (mode === 'paused') {
      mode = 'playing';
      els.hud.inert=false;
      els.pause.classList.add('hidden');
      lastTs = performance.now();
    }
  }

  function takeOver() {
    if (!autoMode) return;
    autoMode = false;
    setSpeed(1);
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    if (mode === 'upgrade') reforgeButton.disabled = !engine.state.reserve;
    setAutoBadge();
  }

  function finishRun() {
    if (!engine) return;
    releaseJoystick();
    keyboardKeys.clear();
    quenchQueued=false;
    mode = 'ended';
    els.hud.inert=true;
    accumulator = 0;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; }
    fillEndScreen();
    const sum = engine.state.summary || engine.getSummary();
    if (!assisted && !sum.trial && !sum.rush) saveHighScore(sum);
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
    if (s.trial) {
      const kit = C.trial.builds.find(k=>k.id===s.trial);
      eyebrow = '首领挑战 · ' + kit.name;
      if (result === 'victory') {
        const best = !assisted && trialTime(s.trial, sum.time);
        sub = '击败首领用时 ' + sum.time.toFixed(2) + ' 秒。' + (best ? '这套搭配最快 ' + best.toFixed(2) + ' 秒。' : '');
      } else if (result === 'timeout') sub = C.trial.limit + ' 秒已到。可以尝试另一套构筑。';
    }
    if (s.rush) {
      const a=s.rush, spec=rush.routes[a.id];
      eyebrow=(s.pressure?'高压突围':'百炼突围')+' · '+spec.name+' · 第 '+(a.wave+1)+' 波';
      if (result==='timeout') sub='突围时间已到，熔炉之主仍未倒下。';
      if (result==='victory') {
        const best=!assisted && rushTime(a.id,sum.time,!!s.pressure);
        title=s.pressure?'高压突围成功':'突围成功';
        sub='战斗用时 '+sum.time.toFixed(2)+' 秒。'+(best?'同组合最佳 '+best.toFixed(2)+' 秒。':'');
      }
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
    if (sum.pressure) chips.push('<span class="chip" style="--c:#ffbc7d">火线命中 '+sum.pressure.hits+'/'+sum.pressure.lines+
      ' · 泄压 '+sum.pressure.vents+' · 取铁 +'+sum.pressure.ores*rush.pressure.bonus+'</span>');
    if (s.rush?.evolved) chips.push('<span class="chip" style="--c:'+routeColors[s.rush.id]+'">◆ '+rush.routes[s.rush.id].name+'</span>');
    if (s.rush?.overdrive) chips.push('<span class="chip" style="--c:#ff8271">过载</span>');
    if (sum.rush?.wardBought) chips.push('<span class="chip" style="--c:#80f2d9">炉盾 · '+(sum.rush.wardUsed?'抵挡 1 次':'未消耗')+'</span>');
    C.weapons.forEach(function (w) {
      if (sum.weapons[w.id] > 0) chips.push('<span class="chip" style="--c:' + w.color + '">' + mark(w.id) + w.name + '<b>Lv.' + sum.weapons[w.id] + '</b></span>');
    });
    C.passives.forEach(function (p) {
      if (sum.passives[p.id] > 0) chips.push('<span class="chip" style="--c:' + p.color + '">' + mark(p.id) + p.name + '<b>Lv.' + sum.passives[p.id] + '</b></span>');
    });
    els.endBuild.innerHTML = chips.join('');
    const sources = Object.entries(s.stats.damageBySource).sort((a,b) => b[1]-a[1]);
    const shares = C.weapons.filter(w => sum.weapons[w.id]).map(w =>
      ({name:w.name, color:w.color, damage:s.stats.byWeapon[w.id].dmg}));
    if (s.stats.byWeapon.riposte.dmg) shares.push({name:'反击',color:C.cores.riposte.color,damage:s.stats.byWeapon.riposte.dmg});
    shares.sort((a,b)=>b.damage-a.damage);
    const total=s.stats.damageDealt;
    $('damage-share').innerHTML=total ? '<div class="share-track" aria-hidden="true">'+shares.map(w=>
      '<i style="flex:'+w.damage+';background:'+w.color+'"></i>').join('')+'</div><div class="share-legend">伤害占比'+shares.map(w=>
      '<span style="--c:'+w.color+'" title="有效伤害 '+fmtNum(w.damage)+'">'+w.name+' <b>'+Math.round(100*w.damage/total)+'%</b></span>').join('')+'</div>' : '';
    if(sources.length && result!=='defeat') els.endSub.textContent += ' 主要承伤来自' + sourceLabel(sources[0][0]) + '。';
    els.endNote.textContent = (assisted ? '演示 / 跳时 · 不计纪录 · ' : '') + (s.rush ? '消耗 '+s.rush.spent+' 铁料 · '+(s.rush.evolved ? (s.rush.evolvedAt*STEP).toFixed(1)+' 秒进化' : '未进化') : s.trial ? '限时挑战' : '得分 ' + fmtNum(scoreOf(sum))) +
      ' · ' + C.cores[s.core].name + ' ' + sum.quenchUses + ' 次' +
      (s.core === 'riposte' ? '（触发 ' + sum.counters + ' 次）' : '') +
      (sum.novaCount ? ' · 震荡命中 ' + sum.novaHits + '/' + sum.novaCount + ' · 淬火抵挡 ' + sum.novaParries + ' 次' : '') +
      (s.trial || s.rush ? '' : ' · 锻台 ' + sum.forges + ' · 重铸 ' + sum.reforges + ' 次' +
        (sum.magneticGuard ? ' · 磁轨已激活' : '')) + ' · 种子 ' + sum.seed;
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

  function updateRushHud(s) {
    const a=s.rush,h=s.pressure;
    const ratio=(s.tick-a.start)/(a.deadline-a.start);
    for (let i=0;i<segments.length;i++) {
      const bar=segments[i];
      const fill=i<a.wave?'100%':i>a.wave?'0%':(100*ratio).toFixed(1)+'%';
      if (bar.style.getPropertyValue('--done')!==fill) bar.style.setProperty('--done',fill);
    }
    if (!h) return;
    let msg='',tone='';
    const secs=until=>(Math.ceil((until-s.tick)*STEP*10)/10).toFixed(1)+'s';
    els.hud.classList.toggle('eruption',!!h.line);
    if (h.line) {
      const line=h.line, safe=!Engine.inPressure(s.player,line) || s.quench.untilTick>line.detonate;
      tone=safe?'safe':'danger';
      msg='火线 '+secs(line.detonate)+' · '+(safe?'已避险':line.axis==='x'?'左右躲开':'上下躲开');
    } else if (h.valves) {
      msg='选阀 · '+secs(h.valves.until);
    } else if (h.vented) {
      msg='本波已泄压';tone='safe';
    } else if (h.next+Math.round(rush.pressure.warning/STEP)<a.deadline) {
      msg='高压 · 火线 '+Math.ceil((h.next-s.tick)*STEP)+'s';
    }
    heatStatus.classList.toggle('hidden',!msg);
    if (heatStatus.textContent!==msg) heatStatus.textContent=msg;
    if (heatStatus.dataset.tone!==tone) heatStatus.dataset.tone=tone;
  }

  function updateHud() {
    if (!engine) return;
    const s = engine.state, p = s.player;
    const cooldown = Math.max(0, s.quench.readyTick - s.tick - 1) * STEP;
    const core = C.cores[s.core];
    const guarded = s.quench.untilTick > s.tick;
    qButton.classList.toggle('cooling', cooldown > 0 && !guarded);
    qButton.classList.toggle('guarded', guarded);
    qButton.style.setProperty('--charge', (100 * (1 - cooldown / core.cooldown)).toFixed(2) + '%');
    qButton.setAttribute('aria-disabled', String(cooldown > 0));
    const qLabel = guarded ? '免伤中' : cooldown > 0 ? Math.ceil(cooldown) + 's' : coarse.matches ? '就绪' : '空格';
    if (qTime.textContent !== qLabel) qTime.textContent = qLabel;
    els.hud.classList.toggle('nova', !!s.nova);
    const f = s.forge;
    forgeStatus.classList.toggle('hidden', !f);
    els.hud.classList.toggle('forging', !!f);
    if (f) {
      const remaining = Math.ceil((f.expires - s.tick) * STEP);
      forgeArrow.style.transform = 'rotate(' + Math.atan2(f.y-p.y,f.x-p.x) + 'rad)';
      forgeStatus.classList.toggle('inside', f.inside);
      forgeTime.textContent = remaining + 's';
      forgeFill.style.width = (f.progress * 100 / f.required).toFixed(1) + '%';
      forgeCaption.textContent = f.inside ? '锻造中 ' + Math.floor(f.progress*100/f.required) + '%' :
        f.progress > 0 ? '返回锻台 ' + Math.floor(f.progress*100/f.required) + '%' : '入圈 ' + C.forge.hold + ' 秒得炉印';
    }
    els.level.textContent = p.level;
    const hpFrac = Math.max(0, p.hp / p.maxHp);
    els.hpFill.style.width = (hpFrac * 100).toFixed(1) + '%';
    els.hpText.textContent = Math.ceil(p.hp) + ' / ' + Math.round(p.maxHp) + (p.shield > 0.5 ? '  + ' + Math.ceil(p.shield) + ' 护盾' : '');
    els.hpBar.classList.toggle('low', hpFrac < 0.3);
    els.xpFill.style.width = Math.max(0, Math.min(1, p.xp / p.xpNeed) * 100).toFixed(1) + '%';
    els.xpText.textContent = Math.floor(p.xp) + ' / ' + p.xpNeed;
    els.time.textContent = fmtClock(s.rush ? Math.max(0,Math.ceil((s.rush.deadline-s.tick)*STEP)) : s.trial ? Math.max(0,Math.ceil(s.timeLimit - s.tick*STEP)) : s.time);
    els.hud.classList.toggle('rush',!!s.rush);
    if (s.rush) updateRushHud(s);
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
      els.bossName.textContent = def.name + (boss.enraged ? ' · 狂暴' : '') + (s.rush?.ward ? '　◈ 炉盾 ×1' : '');
      els.bossPct.textContent = Math.ceil(boss.hp / boss.maxHp * 100) + '%';
      els.bossFill.style.width = (Math.max(0, boss.hp / boss.maxHp) * 100).toFixed(1) + '%';
      els.phase.textContent = (s.rush ? '终波 · ' : s.trial ? '倒计时 · ' : '首领战 · ') + def.name + (boss.enraged ? ' · 狂暴' : '');
      if (s.nova) {
        const seconds = (s.nova.detonate - s.tick) * STEP;
        const blocked = s.quench.untilTick > s.nova.detonate;
        const exit = Engine.novaExit(p, s.nova);
        els.phase.classList.toggle('safe', !exit || blocked);
        const hint = !exit ? '已离开红圈' : blocked ? '淬火防护中' :
          cooldown === 0 && seconds <= core.duration ? '立即' + core.name :
            exit.inward ? '进入内圈' : '撤到外圈';
        els.phase.textContent = '震荡 ' + (Math.ceil(seconds * 10) / 10).toFixed(1) + 's · ' + hint;
      }
    } else {
      els.bossbar.classList.add('hidden');
      let elite = null;
      for (let i = 0; i < s.enemies.length; i++) if (s.enemies[i].isElite && !s.enemies[i].dead) { elite = s.enemies[i]; break; }
      if (s.rush) {
        const a=s.rush;
        els.phase.textContent='第 '+(a.wave+1)+' 波 · '+(elite?'焦土骑士':a.evolved?'◆ '+rush.routes[a.id].name:rush.waves[a.wave].name)+' · 铁料 +'+engine.waveReward();
      }
      else if (f) els.phase.textContent = '限时锻台 · 炉印可重铸强化卡';
      else if (elite) els.phase.textContent = '精英战 · ' + C.enemies[elite.type].name;
      else els.phase.textContent = PHASES[Math.min(PHASES.length - 1, Math.floor(s.time / 60))] || '战斗中';
    }

    // 构筑栏（只有变化时才重建 DOM）
    const key = JSON.stringify([Object.keys(s.weapons).map(function (k) { return k + s.weapons[k].level; }).sort(), s.passives, s.derived.magneticGuard]);
    if (key !== lastBuildKey) {
      lastBuildKey = key;
      let wh = '', ph = '';
      C.weapons.forEach(function (w) {
        const ww = s.weapons[w.id];
        const magnetic = w.id === 'orbit' && s.derived.magneticGuard;
        const evolved=s.rush?.evolved && s.rush.id===w.id;
        if (ww) wh += '<div class="slot" style="--c:' + (magnetic ? weaponDef('chain').color : w.color) + '"><span class="glyph">' + mark(w.id) + '</span><span class="s-name">' + (evolved ? '◆ '+rush.routes[w.id].name : magnetic ? '磁轨回旋' : w.name) + '</span><span class="s-lvl">Lv.' + ww.level + '</span></div>';
      });
      C.passives.forEach(function (ps) {
        const lv = s.passives[ps.id];
        if (lv > 0) ph += '<div class="slot" style="--c:' + ps.color + '"><span class="glyph">' + mark(ps.id) + '</span><span class="s-name">' + ps.name + '</span><span class="s-lvl">Lv.' + lv + '</span></div>';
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
    if (autoMode) return Bot.move(engine.state, botRoute);
    let x = 0, y = 0;
    if (keyboardKeys.has('a') || keyboardKeys.has('arrowleft')) x -= 1;
    if (keyboardKeys.has('d') || keyboardKeys.has('arrowright')) x += 1;
    if (keyboardKeys.has('w') || keyboardKeys.has('arrowup')) y -= 1;
    if (keyboardKeys.has('s') || keyboardKeys.has('arrowdown')) y += 1;
    if (!x && !y) { x=touchInput.x; y=touchInput.y; }
    const quench = quenchQueued;
    quenchQueued = false;
    return { x: x, y: y, quench };
  }

  function requestQuench() {
    if (mode !== 'playing' || !engine || engine.state.tick + 1 < engine.state.quench.readyTick) return;
    takeOver();
    quenchQueued = true;
  }
  qButton.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    requestQuench();
  });
  qButton.addEventListener('click', e => { if (!e.detail) requestQuench(); });

  // 鼠标以角色为原点，触控在左半屏落指处生成摇杆。每次只跟踪一个移动指针。
  let steering=null;
  const guide=$('move-guide');
  function updateJoystick(e) {
    const {x,y,max,mouse}=steering;
    const dx=e.clientX-x,dy=e.clientY-y,d=Math.hypot(dx,dy);
    const dead=mouse?10:5;
    const power=Math.min(1,Math.max(0,(d-dead)/(max-dead)));
    const ux=dx/(d||1),uy=dy/(d||1);
    touchInput.x=ux*power;
    touchInput.y=uy*power;
    if (mouse) {
      guide.classList.toggle('hidden',!power);
      guide.style.transform='rotate('+Math.atan2(dy,dx)+'rad)';
    } else {
      els.joystickKnob.style.transform='translate(-50%,-50%) translate('+ux*max*power+'px,'+uy*max*power+'px)';
    }
  }
  function startSteering(e) {
    if (mode!=='playing'||joystickPointer!==null||e.button!==0) return;
    const onPad=e.currentTarget===els.joystick;
    const mouse=!onPad && e.pointerType==='mouse';
    if (!onPad && !mouse && e.clientX>innerWidth/2) return;
    const owner=e.currentTarget;
    if (!mouse) els.touchControls.classList.remove('hidden');
    const pad=!mouse && els.joystick.getBoundingClientRect();
    const x=mouse ? innerWidth/2 : onPad ? pad.left+pad.width/2 : e.clientX;
    const y=mouse ? innerHeight/2 : onPad ? pad.top+pad.height/2 : e.clientY;
    if (!mouse && !onPad) {
      els.joystick.style.left=(x-pad.width/2)+'px';
      els.joystick.style.top=(y-pad.height/2)+'px';
    }
    steering={owner,mouse,x,y,max:mouse ? 70 : pad.width*.34};
    joystickPointer=e.pointerId;
    owner.setPointerCapture(e.pointerId);
    els.joystick.classList.toggle('dragging',!mouse);
    takeOver();
    updateJoystick(e);
  }
  function releaseJoystick(e) {
    if (e && e.pointerId !== joystickPointer) return;
    const id=joystickPointer,control=steering;
    steering=null;
    joystickPointer = null; touchInput = { x: 0, y: 0 };
    if (control?.owner.hasPointerCapture(id)) control.owner.releasePointerCapture(id);
    guide.classList.add('hidden');
    els.joystick.classList.remove('dragging');
    els.joystick.style.left=els.joystick.style.top='';
    if (!coarse.matches) els.touchControls.classList.add('hidden');
    els.joystickKnob.style.transform = 'translate(-50%, -50%)';
  }
  for (const surface of [els.canvas,els.joystick]) {
    surface.addEventListener('pointerdown',startSteering);
    surface.addEventListener('lostpointercapture',e=>{
      // Edge 右键菜单会让仍按住左键的鼠标失去捕获，继续由窗口追踪。
      if (steering?.mouse && (e.buttons&1)) return;
      releaseJoystick(e);
    });
    // 按住左键再按右键时浏览器只产生 mousedown，不会再发 pointerdown。
    surface.addEventListener('mousedown',e=>{
      if (mode==='playing' && e.button===2) { e.preventDefault(); requestQuench(); }
    });
    surface.addEventListener('contextmenu',e=>{if(mode==='playing') e.preventDefault();});
  }
  window.addEventListener('pointermove',e=>{
    if (e.pointerId!==joystickPointer) return;
    if (steering.mouse && !(e.buttons&1)) releaseJoystick(e);
    else updateJoystick(e);
  });
  for (const name of ['pointerup','pointercancel']) window.addEventListener(name,releaseJoystick);
  document.documentElement.addEventListener('pointerleave',e=>{
    if (steering?.mouse) releaseJoystick(e);
  });
  window.addEventListener('resize', () => releaseJoystick());
  window.addEventListener('blur', () => releaseJoystick());

  function browseCards(k) {
    const group={upgrade:'.upcard',rush:'[data-route]',trial:'[data-build]'}[mode];
    if (!group || !['arrowleft','arrowright'].includes(k)) return false;
    const cards=Array.from(document.querySelectorAll(group));
    if (!cards.length) return false;
    const index=cards.indexOf(document.activeElement);
    const dir=k==='arrowright'?1:-1;
    const next=index<0 ? (dir>0?0:cards.length-1) : (index+dir+cards.length)%cards.length;
    if (mode==='upgrade') takeOver();
    cards[next].focus();
    return true;
  }

  document.addEventListener('keydown', function (e) {
    if (e.target.type === 'range' && e.key.startsWith('Arrow')) return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const k = (e.key || '').toLowerCase();
    if (e.repeat && (k==='enter' || k===' ')) {e.preventDefault();return;}
    if (!e.repeat && browseCards(k)) {e.preventDefault();return;}
    if (k === ' ' && mode === 'playing') {
      e.preventDefault();
      if (!e.repeat) requestQuench();
      return;
    }
    if (e.repeat && (k === 'escape' || k === 'p' || mode === 'upgrade')) return;
    if (mode==='rush') {
      if (k==='escape') showTitle();
      if (!e.repeat && ['1','2','3'].includes(k)) startRun({rush:routes[Number(k)-1],pressure:pressureMode});
      return;
    }
    if (mode==='shop') {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (k==='enter' && e.target.matches('#shop-suggest')) return;
      const slot=/^[1-9]$/.test(k) ? engine.stock()[Number(k)-1] : null;
      if (k==='enter' || slot) {
        e.preventDefault(); takeOver();
        if (k==='enter') leaveShop();
        else toggleItem(slot.id);
      }
      return;
    }
    if (mode === 'trial') {
      if (k === 'escape') showTitle();
      if (!e.repeat && ['1','2','3'].includes(k)) startRun({trial:C.trial.builds[Number(k)-1].id});
      return;
    }
    if (k === 'arrowup' || k === 'arrowdown' || k === 'arrowleft' || k === 'arrowright') e.preventDefault();
    if (k === 'escape' || k === 'p') {
      if (mode === 'playing' || mode === 'paused') togglePause();
      return;
    }
    if (mode === 'title') {
      if (k === 'enter' && e.target.tagName !== 'BUTTON') startRun({ auto: false });
      return;
    }
    if (mode === 'ended') { if (k === 'enter' && e.target.tagName !== 'BUTTON') replay(false); return; }
    if (autoMode && ((mode==='playing' && MOVE_KEYS[k]) || (mode === 'upgrade' && ['1','2','3','r'].includes(k)))) takeOver();
    if (mode === 'upgrade') {
      if (k === 'r') showAlternative();
      if (k === '1' || k === '2' || k === '3') chooseUpgrade(parseInt(k, 10) - 1);
      return;
    }
    if (mode === 'playing' && MOVE_KEYS[k]) keyboardKeys.add(k);
  });
  document.addEventListener('keyup', function (e) {
    keyboardKeys.delete((e.key || '').toLowerCase());
  });
  window.addEventListener('blur', function () { keyboardKeys.clear(); quenchQueued = false; });
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden && mode==='playing' && !autoMode) togglePause();
  });

  /* ============================ 按钮绑定 ============================ */

  $('btn-start').addEventListener('click', function () { startRun({ auto: false }); });
  $('btn-trial').addEventListener('click',openTrial);
  $('btn-rush').addEventListener('click',()=>openRush());
  $('pressure-switch').addEventListener('click',e=>{
    const b=e.target.closest('[data-heat]');
    if (mode==='rush' && b) showRoutes(b.dataset.heat==='1');
  });
  $('rush-back').addEventListener('click',showTitle);
  $('rush-routes').addEventListener('click',e=>{
    const btn=e.target.closest('[data-route]');
    if (mode==='rush' && btn) startRun({rush:btn.dataset.route,pressure:pressureMode});
  });
  $('shop-items').addEventListener('click',e=>{
    const btn=e.target.closest('[data-item]');
    if (mode==='shop' && btn) { takeOver(); toggleItem(btn.dataset.item); }
  });
  $('shop-suggest').addEventListener('click',()=>{
    if (mode!=='shop') return;
    takeOver();
    if (basket.size) basket.clear();
    else {
      basket=new Set(Bot.shop(engine,'balanced'));
      if (!engine.previewHealth([...basket]).repair) basket.delete('repair');
    }
    drawShop();
    $('shop-suggest').blur();
  });
  $('shop-go').addEventListener('click',()=>{if (mode==='shop') {takeOver(); leaveShop();}});
  $('trial-back').addEventListener('click',showTitle);
  $('trial-builds').addEventListener('click',e=>{
    const b=e.target.closest('[data-build]');
    if (mode === 'trial' && b) startRun({trial:b.dataset.build});
  });
  $('btn-auto').addEventListener('click', function () { startRun({ auto: true, speed: 4 }); });
  els.speedSeg.addEventListener('click', function (e) {
    const b = e.target.closest('button');
    if (b) setSpeed(Number(b.dataset.speed));
  });
  $('btn-pause').addEventListener('click', function () { if (mode === 'playing' || mode === 'paused') togglePause(); });
  $('btn-resume').addEventListener('click', function () { if (mode === 'paused') togglePause(); });
  $('btn-restart').addEventListener('click', () => replay(false));
  $('btn-to-title').addEventListener('click', showTitle);
  reforgeButton.addEventListener('click',showAlternative);
  els.upgradeCards.addEventListener('click', function (e) {
    const card = e.target.closest('.upcard');
    if (card) { takeOver(); chooseUpgrade(Number(card.dataset.idx)); }
  });
  $('btn-again').addEventListener('click', () => replay(false));
  $('btn-replay-seed').addEventListener('click', () => replay(true));
  $('btn-end-title').addEventListener('click', showTitle);
  $('btn-export-json').addEventListener('click', exportTelemetryJSON);
  $('btn-export-csv').addEventListener('click', exportTelemetryCSV);
  ['volume', 'pause-volume'].forEach(function (id) {
    $(id).addEventListener('input', function (e) { saveVolume(e.target.value); });
  });
  for (const [id,key] of [['show-damage','showDamage'],['allow-shake','allowShake']]) {
    $(id).addEventListener('change',()=>{
      settings[key]=$(id).checked;
      applyDisplay();
      try { localStorage.setItem(STORAGE_KEY,JSON.stringify(settings)); } catch (_) {}
    });
  }

  /* ============================ 遥测导出 ============================ */

  function buildTelemetry() {
    const s = engine.state;
    return {
      meta: {
        game: C.meta.title, gameEn: C.meta.titleEn, version: C.meta.version, balanceTag: C.meta.balanceTag,
        exportedAt: new Date().toISOString(), seed: s.seed, assisted: assisted, trial: s.trial, core:s.core,
        note: '浏览器端遥测（真人操作或自动演绎均会生成）。逐秒采样包括伤害/承伤累计、等级、击杀、同屏敌人数。'
      },
      summary: s.summary || engine.getSummary(),
      buildLabel: engine.buildLabel(),
      stats: s.stats,
      choices: s.choiceLog,
      quench: s.quenchLog,
      forge: s.forgeLog,
      workshop: s.rush ? s.rush.log : [],
      ...(s.pressure?{pressure:{choices:s.pressure.choices,events:s.pressure.events}}:{}),
      nova: s.novaLog,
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
    const lines = ['t_seconds,level,hp,max_hp,kills,enemies,damage_dealt_cum,damage_taken_cum,xp_collected,quench_uses,forge_stamps'];
    for (let i = 0; i < s.timeline.length; i++) {
      const r = s.timeline[i];
      lines.push([r.t, r.level, r.hp, r.maxHp, r.kills, r.enemies, r.dmg, r.taken, r.xp, r.quenchUses, r.stamps].join(','));
    }
    lines.push([Math.round(s.time * 10) / 10, s.player.level, Math.ceil(s.player.hp), Math.round(s.player.maxHp), s.stats.kills, s.enemies.length, Math.round(s.stats.damageDealt), Math.round(s.stats.damageTaken), s.stats.xpCollected, s.quenchLog.length, s.stamps].join(','));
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
        if (engine.state.ended || engine.state.player.pendingLevelUps > 0 || engine.state.rush?.shop) { accumulator = 0; break; }
        const before = {
          taken: engine.state.stats.damageTaken,
          xp: engine.state.stats.xpCollected,
          levels: engine.state.player.pendingLevelUps,
          quench: engine.state.quenchLog.length,
          nova: engine.state.novaIndex,
          ward: engine.state.rush?.ward,
          warning:engine.state.pressure?.line,
          valves:engine.state.pressure?.valves,
          stamps: engine.state.stamps,
          boss: engine.state.flags.bossSpawned
        };
        engine.update(STEP, getInput());
        if (engine.state.quenchLog.length > before.quench) audio.play('quench');
        if (engine.state.novaIndex > before.nova) audio.play('nova');
        if (!before.warning && engine.state.pressure?.line) audio.play('nova');
        if (before.valves && !engine.state.pressure?.valves && engine.state.pressure.choices.at(-1)?.choice!=='miss') audio.play('forge');
        if (before.ward && !engine.state.rush.ward) audio.play('forge');
        if (engine.state.stamps > before.stamps) audio.play('forge');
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
      else if (engine.state.rush?.shop) openShop();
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
    const route=qs.get('rush');
    startRun({ rush:routes.includes(route)?route:null,pressure:qs.get('pressure')==='1', auto: qs.get('auto') === '1' || qs.get('demo') === '1', seed: qSeed === null ? undefined : qSeed, speed: qSpeed });
  } else if (qs.get('mode')==='rush') {
    openRush(qs.get('pressure')==='1');
  } else if (qs.get('mode')==='trial') {
    openTrial();
  }

  /* 调试 / 自动化测试接口（不影响正常游戏） */
  window.__ember = {
    getEngine: function () { return engine; },
    getState: function () { return engine ? engine.state : null; },
    getMode: function () { return mode; },
    startRun: startRun,
    showTitle: showTitle,
    setSpeed: setSpeed,
    skipToTime: function (targetSec, stopAtUpgrade, stopAtShop) {
      if (!engine) return null;
      assisted = true;
      if (mode === 'ended') return { ended: true, time: engine.state.time };
      if (mode === 'upgrade') { els.upgrade.classList.add('hidden'); mode = 'playing'; }
      if (mode === 'paused') { els.pause.classList.add('hidden'); mode = 'playing'; }
      if (mode==='shop') { $('screen-shop').classList.add('hidden'); mode='playing'; }
      if (autoTimer) {clearTimeout(autoTimer); autoTimer=0;}
      const s = engine.state;
      const dt = C.rules.fixedStep;
      let guard = 0;
      while (s.tick < Math.round(targetSec/dt) && !s.ended && guard++ < 400000) {
        while (s.player.pendingLevelUps > 0 && !s.ended) {
          const opts = Bot.prepareChoices(engine, 'balanced');
          const pick = Bot.choose(s, opts, 'balanced');
          engine.applyChoice(pick);
        }
        if (s.ended) break;
        if (s.rush?.shop && !engine.nextWave(Bot.shop(engine,'balanced'))) throw new Error('整备未完成');
        engine.update(dt, Bot.move(s, botRoute));
        if (s.fx.length > 2000) s.fx.length = 0;
        if (stopAtUpgrade && s.player.pendingLevelUps > 0) break;
        if (stopAtShop && s.rush?.shop) break;
      }
      s.fx.length = 0;
      lastNoticeSeq = s.notice.seq;
      els.toast.classList.remove('show');
      accumulator = 0;
      if (s.ended) finishRun();
      else if (s.player.pendingLevelUps > 0) openUpgrade();
      else if (s.rush?.shop) openShop();
      else { els.upgrade.classList.add('hidden'); mode = 'playing'; els.hud.inert=false; }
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
