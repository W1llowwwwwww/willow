/*
 * willow · Canvas 渲染层
 * ------------------------------------------------------------------
 * 只负责「把引擎状态画出来」+ 视觉特效，不修改任何战斗数值。
 * 所有粒子 / 伤害数字均为纯视觉，使用 Math.random()，不影响模拟可复现性。
 */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
  const rand = function (a, b) { return a + Math.random() * (b - a); };

  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  class Renderer {
    constructor(canvas, cfg) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.cfg = cfg;
      this.W = 0; this.H = 0; this.dpr = 1;
      this.clock = 0;
      this.nums = [];
      this.particles = [];
      this.rings = [];
      this.bolts = [];
      this.embers = [];
      this.shake = 0;
      this._resizeHandler = this.resize.bind(this);
      window.addEventListener('resize', this._resizeHandler);
      this.resize();
      this._initEmbers();
    }

    resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.dpr = dpr;
      this.W = window.innerWidth;
      this.H = window.innerHeight;
      this.canvas.width = Math.max(1, Math.round(this.W * dpr));
      this.canvas.height = Math.max(1, Math.round(this.H * dpr));
    }

    _initEmbers() {
      this.embers = [];
      for (let i = 0; i < 70; i++) {
        this.embers.push({
          x: Math.random(), y: Math.random(), r: rand(0.6, 2.2),
          s: rand(8, 34), drift: rand(-12, 12), phase: Math.random() * TAU, a: rand(0.12, 0.55)
        });
      }
    }

    /* ============================ 特效队列 ============================ */

    drainFx(state) {
      const fx = state.fx;
      if (!fx || fx.length === 0) return;
      const p = state.player;
      for (let i = 0; i < fx.length; i++) {
        const ev = fx[i];
        if (ev.kind === 'hit') {
          if (this.nums.length > 150) this.nums.shift();
          const col = (this.cfg.weapons.find(function (w) { return w.id === ev.weapon; }) || {}).color || '#ffe8b0';
          const jx = (((ev.x * 31 + this.nums.length * 17) % 13) - 6) * 1.5;
          this.nums.push({
            x: ev.x + jx, y: ev.y, text: String(ev.amount), color: col,
            life: ev.big ? 0.75 : 0.52, maxLife: ev.big ? 0.75 : 0.52,
            vy: ev.big ? -46 : -32, vx: jx * 0.9, size: ev.big ? 19 : (ev.amount >= 30 ? 15 : 12), weight: ev.big ? 900 : 700
          });
        } else if (ev.kind === 'kill') {
          const n = ev.boss ? 46 : (ev.elite ? 26 : Math.min(8, 3 + Math.round(ev.r / 4)));
          for (let k = 0; k < n; k++) {
            const a = Math.random() * TAU, sp = rand(40, ev.boss ? 360 : 190);
            this.particles.push({
              x: ev.x, y: ev.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20,
              life: rand(0.25, ev.boss ? 1.0 : 0.55), maxLife: 0.6, r: rand(1.2, ev.boss ? 4.2 : 2.8),
              color: ev.color, drag: 0.93
            });
          }
          if (ev.elite || ev.boss) {
            this.rings.push({ x: ev.x, y: ev.y, r0: ev.r, r1: ev.r * (ev.boss ? 7 : 4), life: 0.6, maxLife: 0.6, color: ev.color, width: 4 });
            this.shake = Math.max(this.shake, ev.boss ? 1 : 0.6);
          }
        } else if (ev.kind === 'halo') {
          this.rings.push({ x: ev.x, y: ev.y, r0: ev.r * 0.86, r1: ev.r * 1.03, life: 0.32, maxLife: 0.32, color: ev.color, width: 3, soft: true });
        } else if (ev.kind === 'chain') {
          this.bolts.push({ pts: ev.pts, color: ev.color, life: 0.2, maxLife: 0.2, seed: Math.random() * 999 });
        } else if (ev.kind === 'hurt') {
          this.nums.push({ x: p.x + rand(-8, 8), y: p.y - 26, text: '-' + ev.amount, color: '#ff6b70', life: 0.85, maxLife: 0.85, vy: -44, vx: 0, size: 20, weight: 900 });
          this.shake = Math.max(this.shake, 0.7);
          for (let k = 0; k < 8; k++) {
            const a = Math.random() * TAU, sp = rand(50, 170);
            this.particles.push({ x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.4, maxLife: 0.4, r: rand(1, 2.5), color: '#ff6b70', drag: 0.92 });
          }
        } else if (ev.kind === 'heal') {
          this.nums.push({ x: p.x, y: p.y - 30, text: '+' + ev.amount, color: '#9ff08e', life: 0.8, maxLife: 0.8, vy: -38, vx: 0, size: 16, weight: 800 });
        } else if (ev.kind === 'burn') {
          for (let k = 0; k < 3; k++) {
            const a = Math.random() * TAU, sp = rand(20, 90);
            this.particles.push({ x: ev.x, y: ev.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.18, 0.34), maxLife: 0.34, r: rand(1, 2.2), color: '#ffb45c', drag: 0.93 });
          }
        } else if (ev.kind === 'ring') {
          this.rings.push({ x: ev.x, y: ev.y, r0: ev.r * 1.25, r1: ev.r * 2.1, life: 0.36, maxLife: 0.36, color: '#ffb84d', width: 2.5 });
        } else if (ev.kind === 'enrage') {
          this.rings.push({ x: ev.x, y: ev.y, r0: ev.r, r1: ev.r * 5, life: 0.8, maxLife: 0.8, color: '#ff5d5d', width: 5 });
          this.shake = Math.max(this.shake, 0.9);
        } else if (ev.kind === 'levelup') {
          this.rings.push({ x: ev.x, y: ev.y, r0: 20, r1: 150, life: 0.55, maxLife: 0.55, color: '#ffe6a3', width: 3 });
          for (let k = 0; k < 14; k++) {
            const a = Math.random() * TAU, sp = rand(60, 200);
            this.particles.push({ x: ev.x, y: ev.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.35, 0.65), maxLife: 0.65, r: rand(1.2, 2.6), color: '#ffe6a3', drag: 0.92 });
          }
        }
      }
      fx.length = 0;
    }

    updateTransients(dt) {
      dt = Math.min(0.05, Math.max(0, dt));
      this.shake = Math.max(0, this.shake - dt * 2.4);
      let w = 0;
      for (let i = 0; i < this.nums.length; i++) {
        const n = this.nums[i];
        n.life -= dt;
        if (n.life <= 0) continue;
        n.x += n.vx * dt; n.y += n.vy * dt; n.vy *= 0.92;
        this.nums[w++] = n;
      }
      this.nums.length = w;
      w = 0;
      for (let i = 0; i < this.particles.length; i++) {
        const q = this.particles[i];
        q.life -= dt;
        if (q.life <= 0) continue;
        q.x += q.vx * dt; q.y += q.vy * dt;
        const drag = Math.pow(q.drag || 0.93, dt * 60);
        q.vx *= drag; q.vy *= drag;
        this.particles[w++] = q;
      }
      this.particles.length = w;
      w = 0;
      for (let i = 0; i < this.rings.length; i++) { this.rings[i].life -= dt; if (this.rings[i].life > 0) this.rings[w++] = this.rings[i]; }
      this.rings.length = w;
      w = 0;
      for (let i = 0; i < this.bolts.length; i++) { this.bolts[i].life -= dt; if (this.bolts[i].life > 0) this.bolts[w++] = this.bolts[i]; }
      this.bolts.length = w;
      // 屏幕余烬
      for (let i = 0; i < this.embers.length; i++) {
        const e = this.embers[i];
        e.y -= e.s * dt / this.H;
        e.x += (e.drift + Math.sin(this.clock * 0.6 + e.phase) * 8) * dt / this.W;
        if (e.y < -0.03) { e.y = 1.03; e.x = Math.random(); }
        if (e.x < -0.03) e.x = 1.03; else if (e.x > 1.03) e.x = -0.03;
      }
      this.clock += dt;
    }

    /* ============================ 主绘制 ============================ */

    draw(state, dt) {
      dt = dt === undefined ? 1 / 60 : dt;
      this.drainFx(state);
      this.updateTransients(dt);
      const ctx = this.ctx, W = this.W, H = this.H, dpr = this.dpr;
      const zoom = Math.max(W / 1600, H / 900);
      const p = state.player;
      const shake = this.shake;
      const sx = shake > 0 ? Math.sin(this.clock * 91) * shake * 7 : 0;
      const sy = shake > 0 ? Math.cos(this.clock * 73) * shake * 5 : 0;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._paintBackdrop(ctx, W, H);
      this._worldTransform(ctx, zoom, p.x, p.y, W / 2 + sx, H / 2 + sy);

      const vw = W / zoom, vh = H / zoom;
      const xmin = p.x - vw / 2 - 80, xmax = p.x + vw / 2 + 80;
      const ymin = p.y - vh / 2 - 80, ymax = p.y + vh / 2 + 80;
      this._drawGrid(ctx, xmin, xmax, ymin, ymax);
      this._drawPickups(ctx, state, xmin, xmax, ymin, ymax);
      this._drawHaloBase(ctx, state);
      this._drawShots(ctx, state, xmin, xmax, ymin, ymax);
      this._drawEnemies(ctx, state, xmin, xmax, ymin, ymax);
      this._drawOrbits(ctx, state);
      this._drawPlayer(ctx, state, p);
      this._drawEnemyShots(ctx, state);
      this._drawBursts(ctx);
      this._drawNumTexts(ctx);

      // 屏幕空间：余烬
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._drawEmbers(ctx, W, H);
    }

    _paintBackdrop(ctx, W, H) {
      const g = ctx.createRadialGradient(W * 0.5, H * 0.5, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      g.addColorStop(0, '#151a2b');
      g.addColorStop(0.45, '#0c0e19');
      g.addColorStop(1, '#05060c');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    _worldTransform(ctx, zoom, cx, cy, sx, sy) {
      const dpr = this.dpr;
      ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * (sx - cx * zoom), dpr * (sy - cy * zoom));
    }

    _drawGrid(ctx, xmin, xmax, ymin, ymax) {
      const step = 140;
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.038)';
      ctx.beginPath();
      const gx0 = Math.floor(xmin / step) * step;
      for (let x = gx0; x <= xmax; x += step) { ctx.moveTo(x, ymin); ctx.lineTo(x, ymax); }
      const gy0 = Math.floor(ymin / step) * step;
      for (let y = gy0; y <= ymax; y += step) { ctx.moveTo(xmin, y); ctx.lineTo(xmax, y); }
      ctx.stroke();
      // 以世界原点为圆心的淡淡刻度环，提供运动感
      ctx.strokeStyle = 'rgba(255,178,100,0.06)';
      ctx.setLineDash([5, 16]);
      for (let r = 420; r <= 2100; r += 420) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();
    }

    _drawPickups(ctx, state, xmin, xmax, ymin, ymax) {
      const gs = state.pickups;
      const t = this.clock;
      ctx.save();
      for (let i = 0; i < gs.length; i++) {
        const g = gs[i];
        if (g.taken || g.x < xmin || g.x > xmax || g.y < ymin || g.y > ymax) continue;
        const big = g.value >= 6, mid = g.value >= 3;
        const r = big ? 8.2 : (mid ? 7 : 5.4);
        const bob = Math.sin(t * 3.2 + g.id * 1.7) * 1.6;
        const col = big ? '#ff9b4f' : (mid ? '#ffd36b' : '#8fefff');
        ctx.save();
        ctx.translate(g.x, g.y + bob);
        ctx.rotate(Math.PI / 4 + Math.sin(t * 1.3 + g.id) * 0.12);
        ctx.shadowColor = col; ctx.shadowBlur = big ? 14 : 7;
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.92;
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,255,255,0.82)';
        ctx.fillRect(-r * 0.42, -r * 0.42, r * 0.84, r * 0.84);
        ctx.restore();
      }
      ctx.restore();
    }

    _drawHaloBase(ctx, state) {
      const w = state.weapons.halo;
      if (!w) return;
      const def = this.cfg.weapons.find(function (x) { return x.id === 'halo'; });
      const st = def.levels[w.level - 1];
      const p = state.player;
      ctx.save();
      const g = ctx.createRadialGradient(p.x, p.y, st.radius * 0.45, p.x, p.y, st.radius);
      g.addColorStop(0, 'rgba(255,120,70,0)');
      g.addColorStop(0.82, 'rgba(255,120,70,0.035)');
      g.addColorStop(1, 'rgba(255,140,80,0.10)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, st.radius, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,145,92,0.20)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([9, 16]);
      ctx.lineDashOffset = -state.time * 38;
      ctx.beginPath(); ctx.arc(p.x, p.y, st.radius, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    _drawShots(ctx, state, xmin, xmax, ymin, ymax) {
      const ss = state.shots;
      ctx.save();
      for (let i = 0; i < ss.length; i++) {
        const sh = ss[i];
        if (sh.dead || sh.x < xmin || sh.x > xmax || sh.y < ymin || sh.y > ymax) continue;
        ctx.save();
        ctx.translate(sh.x, sh.y);
        ctx.rotate(Math.atan2(sh.vy, sh.vx));
        // 尾焰
        const grd = ctx.createLinearGradient(-24, 0, 8, 0);
        grd.addColorStop(0, 'rgba(255,150,60,0)');
        grd.addColorStop(1, 'rgba(255,210,130,0.9)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.moveTo(-24, 0); ctx.lineTo(4, -4.5); ctx.lineTo(4, 4.5); ctx.closePath(); ctx.fill();
        ctx.shadowColor = '#ffac4d'; ctx.shadowBlur = 12;
        ctx.fillStyle = '#fff1c9';
        ctx.beginPath();
        ctx.moveTo(8, 0); ctx.lineTo(-6, -4.6); ctx.lineTo(-2, 0); ctx.lineTo(-6, 4.6);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    _drawEnemies(ctx, state, xmin, xmax, ymin, ymax) {
      const es = state.enemies;
      let boss = null;
      for (let i = 0; i < es.length; i++) {
        const e = es[i];
        if (e.dead) continue;
        if (e.x < xmin - 90 || e.x > xmax + 90 || e.y < ymin - 90 || e.y > ymax + 90) {
          if (e.isBoss) boss = e;
          continue;
        }
        const def = this.cfg.enemies[e.type];
        if (e.isBoss) { boss = e; continue; }
        this._drawEnemyShape(ctx, e, def, state);
      }
      if (boss) this._drawEnemyShape(ctx, boss, this.cfg.enemies[boss.type], state);
    }

    _drawEnemyShape(ctx, e, def, state) {
      const t = this.clock;
      const x = e.x, y = e.y, r = e.r;
      const phase = (e.id * 1.7) % 7;
      ctx.save();

      if (def.shape === 'slime') {
        const wob = Math.sin(t * 4.2 + phase) * 0.06;
        ctx.fillStyle = '#1c5c46';
        ctx.strokeStyle = def.color; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(x, y + 1, r * (1.03 + wob), r * (0.93 - wob), 0, 0, TAU);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.beginPath(); ctx.ellipse(x - r * 0.32, y - r * 0.36, r * 0.34, r * 0.24, -0.4, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ecfff5';
        ctx.beginPath(); ctx.arc(x - r * 0.32, y - r * 0.04, r * 0.20, 0, TAU); ctx.arc(x + r * 0.34, y - r * 0.04, r * 0.20, 0, TAU); ctx.fill();
        ctx.fillStyle = '#093224';
        ctx.beginPath(); ctx.arc(x - r * 0.28, y - r * 0.02, r * 0.09, 0, TAU); ctx.arc(x + r * 0.38, y - r * 0.02, r * 0.09, 0, TAU); ctx.fill();
      } else if (def.shape === 'bat') {
        const flap = Math.sin(t * 13 + phase) * 0.45;
        ctx.fillStyle = '#4b3b76';
        ctx.strokeStyle = def.color; ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x - 3, y);
        ctx.quadraticCurveTo(x - r * 1.5, y - r * (1.6 + flap), x - r * 2.3, y - r * 0.3 + flap * 4);
        ctx.quadraticCurveTo(x - r * 1.2, y - r * 0.1, x - 2, y + r * 0.55);
        ctx.lineTo(x, y + r * 0.95);
        ctx.lineTo(x + 2, y + r * 0.55);
        ctx.quadraticCurveTo(x + r * 1.2, y - r * 0.1, x + r * 2.3, y - r * 0.3 + flap * 4);
        ctx.quadraticCurveTo(x + r * 1.5, y - r * (1.6 + flap), x + 3, y);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ff94c8';
        ctx.beginPath(); ctx.arc(x - r * 0.28, y + r * 0.05, 1.7, 0, TAU); ctx.arc(x + r * 0.28, y + r * 0.05, 1.7, 0, TAU); ctx.fill();
      } else if (def.shape === 'beetle') {
        ctx.fillStyle = '#54261c';
        ctx.strokeStyle = def.color; ctx.lineWidth = 2.2;
        this._polygon(ctx, x, y, r * 1.06, 6, t * 0.5 + phase);
        ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,190,150,0.45)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x - r * 0.62, y); ctx.lineTo(x + r * 0.62, y); ctx.stroke();
        ctx.fillStyle = 'rgba(255,170,120,0.45)';
        ctx.beginPath(); ctx.arc(x - r * 0.34, y - r * 0.22, 2, 0, TAU); ctx.arc(x + r * 0.34, y + r * 0.2, 2, 0, TAU); ctx.fill();
      } else if (def.shape === 'wisp') {
        const bob = Math.sin(t * 2.6 + phase) * 2;
        const g = ctx.createRadialGradient(x, y + bob, 0, x, y + bob, r * 2.3);
        g.addColorStop(0, 'rgba(160,245,255,0.42)');
        g.addColorStop(0.5, 'rgba(89,225,255,0.10)');
        g.addColorStop(1, 'rgba(89,225,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y + bob, r * 2.3, 0, TAU); ctx.fill();
        ctx.fillStyle = '#1d6b86'; ctx.strokeStyle = def.color; ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x, y + bob - r * 1.25);
        ctx.quadraticCurveTo(x + r * 1.2, y + bob - r * 0.1, x + r * 0.75, y + bob + r * 0.75);
        ctx.quadraticCurveTo(x, y + bob + r * 1.2, x - r * 0.75, y + bob + r * 0.75);
        ctx.quadraticCurveTo(x - r * 1.2, y + bob - r * 0.1, x, y + bob - r * 1.25);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ddffff';
        ctx.beginPath(); ctx.arc(x - r * 0.25, y + bob, r * 0.16, 0, TAU); ctx.arc(x + r * 0.3, y + bob, r * 0.16, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffe9a8';
        ctx.beginPath(); ctx.arc(x, y + bob + r * 0.38, r * 0.26, 0, TAU); ctx.fill();
      } else if (def.shape === 'knight') {
        // 精英：焦土骑士
        const pulse = 1 + Math.sin(t * 4) * 0.03;
        const g = ctx.createRadialGradient(x, y, r * 0.4, x, y, r * 2.4);
        g.addColorStop(0, 'rgba(255,85,119,0.20)'); g.addColorStop(1, 'rgba(255,85,119,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 2.4, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,120,150,0.42)'; ctx.lineWidth = 2; ctx.setLineDash([7, 9]); ctx.lineDashOffset = -t * 26;
        ctx.beginPath(); ctx.arc(x, y, r * 1.62 * pulse, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
        // 双角
        ctx.fillStyle = '#7a1f38'; ctx.strokeStyle = def.color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x - r * 0.72, y - r * 0.6); ctx.lineTo(x - r * 1.42, y - r * 1.36); ctx.lineTo(x - r * 0.22, y - r * 0.86); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x + r * 0.72, y - r * 0.6); ctx.lineTo(x + r * 1.42, y - r * 1.36); ctx.lineTo(x + r * 0.22, y - r * 0.86); ctx.closePath(); ctx.fill(); ctx.stroke();
        // 盾形铠甲
        ctx.fillStyle = '#391524';
        this._polygon(ctx, x, y, r * 1.02, 6, Math.PI / 6);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ffd3dc';
        ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.04, r * 0.14, 0, TAU); ctx.arc(x + r * 0.3, y - r * 0.04, r * 0.14, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,220,225,0.5)'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(x, y + r * 0.2); ctx.lineTo(x, y + r * 0.66); ctx.stroke();
        this._enemyHpBar(ctx, e, Math.max(62, r * 2.4));
      } else if (def.shape === 'boss') {
        const pulse = 1 + Math.sin(t * 3.2) * 0.035;
        const col = e.enraged ? '#ff6a55' : '#ffb84d';
        const g = ctx.createRadialGradient(x, y, r * 0.3, x, y, r * 3.2);
        g.addColorStop(0, hexA(col, 0.35)); g.addColorStop(0.55, hexA(col, 0.10)); g.addColorStop(1, hexA(col, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 3.2, 0, TAU); ctx.fill();
        // 外环
        ctx.strokeStyle = hexA(col, 0.6); ctx.lineWidth = 3; ctx.setLineDash([16, 12]); ctx.lineDashOffset = t * 22;
        ctx.beginPath(); ctx.arc(x, y, r * 1.62 * pulse, 0, TAU); ctx.stroke();
        ctx.setLineDash([4, 9]); ctx.lineDashOffset = -t * 30; ctx.lineWidth = 1.5; ctx.strokeStyle = hexA(col, 0.4);
        ctx.beginPath(); ctx.arc(x, y, r * 1.92, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
        // 12 根尖刺
        ctx.fillStyle = '#6e3117'; ctx.strokeStyle = col; ctx.lineWidth = 2;
        const spikes = 12;
        ctx.beginPath();
        for (let i = 0; i < spikes; i++) {
          const a = t * 0.42 + (i * TAU) / spikes;
          const a2 = a + TAU / (spikes * 2);
          ctx.lineTo(x + Math.cos(a) * r * 1.34, y + Math.sin(a) * r * 1.34);
          ctx.lineTo(x + Math.cos(a2) * r * 0.98, y + Math.sin(a2) * r * 0.98);
        }
        ctx.closePath(); ctx.fill(); ctx.stroke();
        // 熔炉核心
        const cg = ctx.createRadialGradient(x - r * 0.2, y - r * 0.2, 2, x, y, r * 0.94);
        cg.addColorStop(0, '#fff3c4'); cg.addColorStop(0.4, col); cg.addColorStop(1, '#6b240c');
        ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(x, y, r * 0.86 * pulse, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(30,10,8,0.85)';
        ctx.beginPath(); ctx.ellipse(x - r * 0.3, y - r * 0.12, r * 0.17, r * 0.2, -0.2, 0, TAU); ctx.ellipse(x + r * 0.3, y - r * 0.12, r * 0.17, r * 0.2, 0.2, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff0b8';
        ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.14, r * 0.06, 0, TAU); ctx.arc(x + r * 0.3, y - r * 0.14, r * 0.06, 0, TAU); ctx.fill();
        if (e.enraged) {
          ctx.strokeStyle = 'rgba(255,90,80,0.9)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(x, y, r * 1.34, 0, TAU); ctx.stroke();
        }
      } else {
        ctx.fillStyle = def.color; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      }

      if (e.hitFlash > 0) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(255,255,255,' + (0.36 * e.hitFlash / 0.12).toFixed(3) + ')';
        ctx.beginPath(); ctx.arc(x, y, r * 1.03, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    _enemyHpBar(ctx, e, width) {
      const frac = clamp(e.hp / e.maxHp, 0, 1);
      const x = e.x - width / 2, y = e.y - e.r - 18;
      ctx.save();
      ctx.fillStyle = 'rgba(5,8,14,0.7)';
      ctx.fillRect(x - 1, y - 1, width + 2, 6);
      ctx.fillStyle = '#ff7b8f';
      ctx.fillRect(x, y, width * frac, 4);
      ctx.restore();
    }

    _polygon(ctx, x, y, radius, sides, rot) {
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = rot + (i * TAU) / sides;
        const px = x + Math.cos(a) * radius, py = y + Math.sin(a) * radius;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
    }

    _drawOrbits(ctx, state) {
      const w = state.weapons.orbit;
      if (!w) return;
      const def = this.cfg.weapons.find(function (x) { return x.id === 'orbit'; });
      const st = def.levels[w.level - 1];
      const p = state.player;
      const theta = state.time * st.omega;
      const orbR = def.orbRadius;
      ctx.save();
      for (let k = 0; k < st.count; k++) {
        const a = theta + (k * TAU) / st.count;
        const ox = p.x + Math.cos(a) * st.radius;
        const oy = p.y + Math.sin(a) * st.radius;
        ctx.strokeStyle = 'rgba(255,210,120,.36)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(ox, oy, orbR + def.bulletBlockPadding, 0, TAU);
        ctx.stroke();
        const g = ctx.createRadialGradient(ox, oy, 0, ox, oy, orbR * 2.6);
        g.addColorStop(0, 'rgba(255,240,190,0.85)');
        g.addColorStop(0.38, 'rgba(255,200,90,0.40)');
        g.addColorStop(1, 'rgba(255,180,70,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ox, oy, orbR * 2.6, 0, TAU); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#fff4d0'; ctx.beginPath(); ctx.arc(ox, oy, orbR * 0.72, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,210,120,0.8)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(ox, oy, orbR, 0, TAU); ctx.stroke();
      }
      ctx.restore();
    }

    _drawPlayer(ctx, state, p) {
      const t = this.clock;
      const flick = p.iframe > 0 ? (0.55 + 0.45 * Math.abs(Math.sin(t * 50))) : 1;
      ctx.save();
      ctx.globalAlpha = flick;
      // 地面光晕
      let g = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, 76);
      g.addColorStop(0, 'rgba(255,205,120,0.26)'); g.addColorStop(0.5, 'rgba(255,150,70,0.07)'); g.addColorStop(1, 'rgba(255,150,70,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, 76, 0, TAU); ctx.fill();
      // 旋转的菱形护环
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(t * 0.75);
      ctx.strokeStyle = 'rgba(255,205,130,0.72)'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(0, -p.r * 2.15); ctx.lineTo(p.r * 2.15, 0); ctx.lineTo(0, p.r * 2.15); ctx.lineTo(-p.r * 2.15, 0); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,220,150,0.9)';
      for (let i = 0; i < 4; i++) {
        const a = (i * TAU) / 4;
        ctx.beginPath(); ctx.arc(Math.cos(a) * p.r * 2.15, Math.sin(a) * p.r * 2.15, 2.2, 0, TAU); ctx.fill();
      }
      ctx.restore();
      // 核心
      const pulse = 1 + 0.06 * Math.sin(t * 5);
      g = ctx.createRadialGradient(p.x - 4, p.y - 5, 1, p.x, p.y, p.r * 2.8);
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.28, '#ffe9ae'); g.addColorStop(0.55, 'rgba(255,170,80,0.65)'); g.addColorStop(1, 'rgba(255,140,60,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 2.8 * pulse, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff8e3'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.78, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffcf7e'; ctx.beginPath(); ctx.arc(p.x + 2, p.y + 3, p.r * 0.4, 0, TAU); ctx.fill();
      // 受伤红环
      if (p.hurt > 0) {
        ctx.strokeStyle = 'rgba(255,90,90,' + (0.8 * Math.min(1, p.hurt / 0.35)).toFixed(2) + ')';
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 2.4, 0, TAU); ctx.stroke();
      }
      ctx.restore();
    }

    _drawEnemyShots(ctx, state) {
      const ss = state.eShots;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < ss.length; i++) {
        const sh = ss[i];
        if (sh.dead) continue;
        const col = sh.kind === 'boss' ? '#ffb84d' : '#5fe6ff';
        const gr = ctx.createRadialGradient(sh.x, sh.y, 0, sh.x, sh.y, sh.r * 3.3);
        gr.addColorStop(0, col); gr.addColorStop(0.35, hexA(col, 0.5)); gr.addColorStop(1, hexA(col, 0));
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(sh.x, sh.y, sh.r * 3.3, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(sh.x, sh.y, sh.r * 0.48, 0, TAU); ctx.fill();
        ctx.strokeStyle = hexA(col, 0.85); ctx.lineWidth = sh.kind === 'boss' ? 2.4 : 1.8;
        ctx.beginPath(); ctx.arc(sh.x, sh.y, sh.r, 0, TAU); ctx.stroke();
        // 尾迹
        ctx.strokeStyle = hexA(col, 0.3); ctx.lineWidth = sh.r * 0.9;
        ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(sh.x - sh.vx * 0.055, sh.y - sh.vy * 0.055); ctx.stroke();
      }
      ctx.restore();
    }

    _drawBursts(ctx) {
      const t = this.clock;
      ctx.save();
      // 粒子
      for (let i = 0; i < this.particles.length; i++) {
        const q = this.particles[i];
        const a = clamp(q.life / q.maxLife, 0, 1);
        ctx.globalAlpha = a;
        ctx.fillStyle = q.color;
        ctx.beginPath(); ctx.arc(q.x, q.y, q.r * (0.5 + a * 0.6), 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
      // 扩散环
      for (let i = 0; i < this.rings.length; i++) {
        const r = this.rings[i];
        const p = 1 - r.life / r.maxLife;
        const rad = r.r0 + (r.r1 - r.r0) * (1 - Math.pow(1 - p, 2));
        ctx.globalAlpha = Math.max(0, 1 - p) * (r.soft ? 0.55 : 0.8);
        ctx.strokeStyle = r.color;
        ctx.lineWidth = r.width * (1 - p * 0.5);
        ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // 连锁闪电
      ctx.lineCap = 'round';
      for (let i = 0; i < this.bolts.length; i++) {
        const b = this.bolts[i];
        const a = clamp(b.life / b.maxLife, 0, 1);
        ctx.globalAlpha = a;
        for (let pass = 0; pass < 2; pass++) {
          ctx.strokeStyle = pass === 0 ? hexA(b.color, 0.35) : '#f4fdff';
          ctx.lineWidth = pass === 0 ? 7 : 2.2;
          ctx.shadowColor = b.color; ctx.shadowBlur = pass === 0 ? 0 : 12;
          ctx.beginPath();
          for (let s = 0; s < b.pts.length - 1; s++) {
            const A = b.pts[s], B = b.pts[s + 1];
            if (s === 0) ctx.moveTo(A.x, A.y);
            const segs = 5;
            for (let k = 1; k < segs; k++) {
              const tt = k / segs;
              const dx = B.x - A.x, dy = B.y - A.y;
              const len = Math.sqrt(dx * dx + dy * dy) || 1;
              const jitter = Math.sin((b.seed + s * 13.7 + k * 5.3 + t * 60)) * 10 * Math.sin(tt * Math.PI);
              ctx.lineTo(A.x + dx * tt - dy / len * jitter, A.y + dy * tt + dx / len * jitter);
            }
            ctx.lineTo(B.x, B.y);
          }
          ctx.stroke();
        }
      }
      ctx.shadowBlur = 0;
      ctx.restore();
    }

    _drawNumTexts(ctx) {
      if (!this.nums.length) return;
      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i < this.nums.length; i++) {
        const n = this.nums[i];
        const a = clamp(n.life / n.maxLife, 0, 1);
        const grow = 1 + (1 - clamp(n.life / n.maxLife, 0, 1)) * 0.18;
        ctx.globalAlpha = Math.min(1, a * 1.6);
        ctx.font = n.weight + ' ' + Math.round(n.size * grow) + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.lineWidth = 3.2; ctx.strokeStyle = 'rgba(5,7,12,0.78)';
        ctx.strokeText(n.text, n.x, n.y);
        ctx.fillStyle = n.color;
        ctx.fillText(n.text, n.x, n.y);
      }
      ctx.restore();
    }

    _drawEmbers(ctx, W, H) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < this.embers.length; i++) {
        const e = this.embers[i];
        const tw = 0.65 + 0.35 * Math.sin(this.clock * 1.4 + e.phase);
        ctx.globalAlpha = e.a * tw;
        ctx.fillStyle = '#ffb45c';
        ctx.beginPath(); ctx.arc(e.x * W, e.y * H, e.r, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    /* ============================ 标题界面氛围 ============================ */

    drawIdle(dt) {
      this.updateTransients(dt === undefined ? 1 / 60 : dt);
      const t = this.clock;
      const ctx = this.ctx, W = this.W, H = this.H, dpr = this.dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const g = ctx.createRadialGradient(W * 0.68, H * 0.5, 0, W * 0.68, H * 0.5, Math.max(W, H) * 0.75);
      g.addColorStop(0, '#1c1726'); g.addColorStop(0.42, '#0d0f1b'); g.addColorStop(1, '#05060c');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

      const zoom = Math.max(W / 1600, H / 900) * 0.92;
      const camX = Math.cos(t * 0.05) * 60;
      const camY = Math.sin(t * 0.07) * 40;
      const focusX = W * 0.68;
      const focusY = H * 0.52;
      this._worldTransform(ctx, zoom, camX, camY, focusX, focusY);
      this._drawGrid(ctx, camX - (W / zoom) / 2 - 100, camX + (W / zoom) / 2 + 100, camY - (H / zoom) / 2 - 100, camY + (H / zoom) / 2 + 100);

      // 标题场景：炉心与它的星轨、环绕的余烬敌人
      const player = { x: 0, y: 0, r: 14, iframe: 0, hurt: 0 };
      const demoWeapons = { halo: { level: 4 }, orbit: { level: 4 } };
      this._drawHaloBase(ctx, { weapons: demoWeapons, player: player, time: t });
      const orbitDef = this.cfg.weapons.find(function (x) { return x.id === 'orbit'; });
      const ost = orbitDef.levels[3];
      const orbR = orbitDef.orbRadius;
      ctx.save();
      for (let k = 0; k < ost.count; k++) {
        const a = t * ost.omega * 0.55 + (k * TAU) / ost.count;
        const ox = Math.cos(a) * ost.radius, oy = Math.sin(a) * ost.radius;
        const gg = ctx.createRadialGradient(ox, oy, 0, ox, oy, orbR * 2.6);
        gg.addColorStop(0, 'rgba(255,240,190,0.85)'); gg.addColorStop(0.38, 'rgba(255,200,90,0.40)'); gg.addColorStop(1, 'rgba(255,180,70,0)');
        ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(ox, oy, orbR * 2.6, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff4d0'; ctx.beginPath(); ctx.arc(ox, oy, orbR * 0.72, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,210,120,0.75)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(ox, oy, orbR, 0, TAU); ctx.stroke();
      }
      ctx.restore();
      this._drawPlayer(ctx, { player: player }, player);
      // 一些虚影敌人作为背景叙事
      const shapes = ['slime', 'bat', 'beetle', 'wisp', 'knight', 'slime', 'bat'];
      for (let i = 0; i < shapes.length; i++) {
        const type = shapes[i];
        const def = this.cfg.enemies[type];
        const a = i * 0.9 + t * 0.035;
        const rr = 285 + (i % 3) * 55 + Math.sin(t * 0.4 + i) * 14;
        const fake = {
          id: i + 100, x: Math.cos(a) * rr, y: Math.sin(a) * rr * 0.72, r: def.r * 1.25,
          hp: def.hp * 0.7, maxHp: def.hp, hitFlash: 0, isElite: !!def.elite, isBoss: false,
          type: type, enraged: false
        };
        ctx.save(); ctx.globalAlpha = 0.78;
        this._drawEnemyShape(ctx, fake, def, null);
        ctx.restore();
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._drawEmbers(ctx, W, H);
      // 左侧压暗，便于标题文字阅读
      const veil = ctx.createLinearGradient(0, 0, W * 0.62, 0);
      veil.addColorStop(0, 'rgba(5,6,12,0.93)'); veil.addColorStop(0.55, 'rgba(5,6,12,0.72)'); veil.addColorStop(1, 'rgba(5,6,12,0)');
      ctx.fillStyle = veil; ctx.fillRect(0, 0, W * 0.62, H);
    }
  }

  root.EmberRenderer = Renderer;
})(window);
