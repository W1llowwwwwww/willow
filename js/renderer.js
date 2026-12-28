/*
 * Furnace · Canvas 渲染层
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
      this.eruption = null;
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
          if (this.showDamage === false) continue;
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
        } else if (ev.kind === 'surge') {
          this.rings.push({x:ev.x,y:ev.y,r0:ev.r*.35,r1:ev.r,life:.36,maxLife:.36,color:'#ff6e39',width:8});
          this.rings.push({x:ev.x,y:ev.y,r0:ev.r*.54,r1:ev.r,life:.29,maxLife:.29,color:'#ffdf95',width:3});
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
        } else if (ev.kind === 'forge') {
          this.rings.push({x:ev.x,y:ev.y,r0:ev.r,r1:ev.r*1.6,life:.55,maxLife:.55,color:'#ffdd93',width:4});
          for (let i=0;i<16;i++) {
            const a=i*TAU/16;
            this.particles.push({x:ev.x,y:ev.y,vx:Math.cos(a)*250,vy:Math.sin(a)*250,
              life:.52,maxLife:.52,r:3,color:'#ffd281',drag:.95});
          }
        } else if (ev.kind === 'trail') {
          this.particles.push({x:ev.x,y:ev.y,vx:0,vy:0,life:0.32,maxLife:0.32,r:11,color:'#ffad55',drag:1});
        } else if (ev.kind === 'counter') {
          this.rings.push({x:ev.x,y:ev.y,r0:32,r1:ev.r,life:0.36,maxLife:0.36,color:'#ff648b',width:9});
          this.nums.push({x:p.x,y:p.y-60,text:'反击',color:'#ff9bac',life:.72,maxLife:.72,vy:-30,vx:0,size:20,weight:800});
        } else if (ev.kind === 'quench' && state.core === 'gather') {
          if (ev.gems || ev.shots) {
            const label = [ev.shots && '清弹 ×' + ev.shots, ev.gems && '吸晶 ×' + ev.gems].filter(Boolean).join('  ');
            this.nums.push({x:p.x,y:p.y-56,text:label,color:'#93ffec',life:.9,maxLife:.9,vy:-26,vx:0,size:18,weight:800});
          }
          this.rings.push({x:ev.x,y:ev.y,r0:22,r1:ev.r,life:0.42,maxLife:0.42,color:'#85fff0',width:5});
          this.rings.push({x:ev.x,y:ev.y,r0:ev.r,r1:30,life:0.48,maxLife:0.48,color:'#b6eaff',width:2});
        } else if (ev.kind === 'valve') {
          const color=ev.choice==='vent'?'#72f7eb':'#ffcc6c';
          for (const r of [90,155]) this.rings.push({x:ev.x,y:ev.y,r0:12,r1:r,life:.46,maxLife:.46,color,width:6});
        } else if (ev.kind==='eruption') {
          this.eruption={axis:ev.axis,at:ev.at,start:this.clock};
        } else if (ev.kind === 'impact') {
          for (const r of [this.cfg.nova.inner, this.cfg.nova.outer]) {
            this.rings.push({x:ev.x,y:ev.y,r0:r,r1:r+28,life:0.35,maxLife:0.35,color:'#ff7c50',width:7});
          }
          if (ev.outcome === 'ward') {
            this.nums.push({x:p.x,y:p.y-58,text:'炉盾抵挡',color:'#75ffda',life:1,maxLife:1,vy:-28,vx:0,size:20,weight:900});
            this.rings.push({x:p.x,y:p.y,r0:24,r1:104,life:.5,maxLife:.5,width:5,color:'#76ffdc'});
          }
          if (ev.outcome === 'quenched' || ev.outcome === 'evaded') {
            this.nums.push({x:p.x,y:p.y-56,text:ev.outcome === 'quenched' ? '淬火抵挡' : '闪避震荡',
              color:'#a0ffe9',life:0.95,maxLife:0.95,vy:-26,vx:0,size:19,weight:800});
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
      const shake = this.allowShake === false ? 0 : this.shake;
      const sx = shake > 0 ? Math.sin(this.clock * 91) * shake * 7 : 0;
      const sy = shake > 0 ? Math.cos(this.clock * 73) * shake * 5 : 0;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._paintBackdrop(ctx, W, H);
      this._worldTransform(ctx, zoom, p.x, p.y, W / 2 + sx, H / 2 + sy);

      const vw = W / zoom, vh = H / zoom;
      const xmin = p.x - vw / 2 - 80, xmax = p.x + vw / 2 + 80;
      const ymin = p.y - vh / 2 - 80, ymax = p.y + vh / 2 + 80;
      this._drawGrid(ctx, xmin, xmax, ymin, ymax);
      if (state.forge) this._drawForge(ctx, state);
      this._drawPickups(ctx, state, xmin, xmax, ymin, ymax);
      this._drawHaloBase(ctx, state);
      if (state.pressure) this._drawPressure(ctx,state,zoom,vw,vh);
      if (state.nova) this._drawNova(ctx, state);
      this._drawShots(ctx, state, xmin, xmax, ymin, ymax);
      this._drawEnemies(ctx, state, xmin, xmax, ymin, ymax);
      this._drawOrbits(ctx, state);
      this._drawPlayer(ctx, state, p);
      if (state.rush?.ward) this._drawWard(ctx,p);
      if (state.nova && state.quench.untilTick<=state.nova.detonate) {
        const exit = root.EmberEngine.novaExit(p,state.nova);
        if (exit) this._drawExit(ctx,p,exit);
      }
      this._drawEnemyShots(ctx, state);
      this._drawBursts(ctx);
      this._drawNumTexts(ctx);

      // 屏幕空间：余烬
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._drawEmbers(ctx, W, H);
    }

    // 警戒区固定在世界坐标。进度和阀门寿命只读引擎帧数，爆发余光用渲染时钟。
    _drawPressure(ctx,state,zoom,vw,vh) {
      const h=state.pressure, c=this.cfg.rush.pressure, p=state.player;
      const flash=this.eruption;
      if (flash && this.clock-flash.start>.32) this.eruption=null;
      const line=h.line || this.eruption;
      if (line) {
        const vertical=line.axis==='x', r=c.halfWidth, span=(vertical?vh:vw)/2+40;
        const pulse=h.line?(state.tick-line.start)/(line.detonate-line.start):1;
        ctx.save();
        ctx.translate(vertical?line.at:p.x,vertical?p.y:line.at);
        if (!vertical) ctx.rotate(Math.PI/2);
        if (!h.line) {
          ctx.globalAlpha=Math.max(0,1-(this.clock-flash.start)/.32);
          ctx.fillStyle='#ff8446a6';ctx.fillRect(-r,-span,2*r,span*2);
          ctx.fillStyle='#ffe9a6';ctx.fillRect(-6,-span,12,span*2);
        } else {
          const fire=ctx.createLinearGradient(-r,0,r,0);
          fire.addColorStop(0,'#ff854549');fire.addColorStop(.5,'#ff352632');fire.addColorStop(1,'#ff854549');
          ctx.fillStyle=fire;ctx.fillRect(-r,-span,2*r,2*span);
          ctx.save();ctx.beginPath();ctx.rect(-r,-span,2*r,2*span);ctx.clip();
          ctx.lineWidth=9;ctx.strokeStyle='#ff9c541a';ctx.beginPath();
          for(let y=-span-2*r;y<span;y+=44){ctx.moveTo(-r,y);ctx.lineTo(r,y+2*r)}
          ctx.stroke();ctx.restore();
          ctx.fillStyle='#ff653833';ctx.fillRect(-r*pulse,-span,r*2*pulse,2*span);
        }
        for (const sign of [-1,1]) {
          ctx.fillStyle=h.line?'#ff995a':'#fff0b4';
          ctx.fillRect(sign*r-2,-span,4,2*span);
          if(h.line){
            ctx.fillStyle='#ffdd99';ctx.beginPath();
            for(let y=-span+(this.clock*55)%78;y<span;y+=78) {
              ctx.moveTo(sign*(r-11),y);ctx.lineTo(sign*(r-25),y-9);ctx.lineTo(sign*(r-25),y+9);
            }
            ctx.fill();
          }
        }
        ctx.restore();
      }
      if (!h.valves) return;
      const remaining=(h.valves.until-state.tick)*this.cfg.rules.fixedStep/c.window;
      for (const id of ['vent','ore']) {
        const v=h.valves[id], dx=v.x-p.x,dy=v.y-p.y,vent=id==='vent';
        const col=vent?'#74f7ee':'#ffd078';
        const edge=Math.min(1,(vw/2-48/zoom)/Math.max(1,Math.abs(dx)),(vh/2-67/zoom)/Math.max(1,Math.abs(dy)));
        const off=edge<1 && (Math.abs(dx)>vw/2-c.radius || Math.abs(dy)>vh/2-c.radius);
        ctx.save();
        ctx.translate(p.x+dx*(off?edge:1),p.y+dy*(off?edge:1));
        if (off) {
          ctx.rotate(Math.atan2(dy,dx));ctx.scale(1/zoom,1/zoom);
          ctx.beginPath();ctx.moveTo(17,0);ctx.lineTo(2,8);ctx.lineTo(6,0);ctx.lineTo(2,-8);ctx.closePath();
          ctx.strokeStyle='#081023';ctx.lineWidth=4;ctx.stroke();ctx.fillStyle=col;ctx.fill();
          ctx.rotate(-Math.atan2(dy,dx));
        } else {
          const r=c.radius;
          const glow=ctx.createRadialGradient(0,0,r*.48,0,0,r*1.8);
          glow.addColorStop(0,col+'55');glow.addColorStop(1,col+'00');
          ctx.fillStyle=glow;ctx.fillRect(-r*2,-r*2,4*r,4*r);
          ctx.fillStyle=vent?'#0f3540ee':'#40281aee';ctx.strokeStyle=col;ctx.lineWidth=2;
          ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.fill();ctx.stroke();
          ctx.lineWidth=5;ctx.beginPath();ctx.arc(0,0,r-8,-TAU/4,TAU*(remaining-.25));ctx.stroke();
          ctx.save();ctx.rotate(this.clock*.64);
          ctx.setLineDash([8,11]);ctx.lineWidth=3;ctx.beginPath();ctx.arc(0,0,r+6,0,TAU);ctx.stroke();ctx.restore();
          ctx.lineJoin=ctx.lineCap='round';ctx.lineWidth=4;ctx.fillStyle=col;
          if (vent) {
            ctx.beginPath();ctx.moveTo(0,-27);ctx.bezierCurveTo(-6,-14,-21,0,-18,10);
            ctx.bezierCurveTo(-12,31,16,27,18,9);ctx.quadraticCurveTo(19,0,0,-27);ctx.fill();
            ctx.beginPath();ctx.moveTo(-9,5);ctx.quadraticCurveTo(-9,13,-2,14);ctx.strokeStyle='#0f3540';ctx.stroke();
          } else {
            ctx.beginPath();ctx.moveTo(-24,5);ctx.lineTo(-10,-17);ctx.lineTo(12,-20);ctx.lineTo(25,0);
            ctx.lineTo(11,20);ctx.lineTo(-15,17);ctx.closePath();ctx.fill();
            ctx.strokeStyle='#71401c';ctx.beginPath();ctx.moveTo(-24,5);ctx.lineTo(1,3);
            ctx.lineTo(12,-20);ctx.moveTo(1,3);ctx.lineTo(11,20);ctx.stroke();
          }
          ctx.translate(0,r+8+11/zoom);ctx.scale(1/zoom,1/zoom);
        }
        const label=vent?'泄压 · 停火':'取铁 +'+c.bonus;
        ctx.font='bold '+(this.H<500?11:13)+'px "Microsoft YaHei",sans-serif';
        ctx.textAlign='center';ctx.textBaseline='middle';
        const w=ctx.measureText(label).width+16;
        ctx.fillStyle='#09101af2';ctx.fillRect(-w/2,off?13:-10,w,21);
        ctx.fillStyle=col;ctx.fillText(label,0,off?24:1);
        ctx.restore();
      }
    }

    // 锻台与角色处于相同世界坐标。光环外围的进度弧只读取引擎帧数。
    _drawForge(ctx, state) {
      const f = state.forge, r = this.cfg.forge.radius;
      const hue = f.inside ? '#88ffcf' : '#ffae54';
      const t = state.time, progress = f.progress / f.required;
      ctx.save();
      ctx.translate(f.x,f.y);
      const fill = ctx.createRadialGradient(0,0,5,0,0,r);
      fill.addColorStop(0,'#512423e6'); fill.addColorStop(.7,'#1d151ecc');
      fill.addColorStop(1,hexA(hue,.29));
      ctx.fillStyle = fill;
      ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.fill();
      ctx.strokeStyle=hue;ctx.lineWidth=2.5;ctx.stroke();
      ctx.save();
      ctx.rotate(t*.32);
      for (let i=0;i<24;i++) {
        ctx.rotate(TAU/24);
        ctx.fillStyle=hexA(hue,i%3 ? .48 : .92);
        ctx.fillRect(r-(i%3 ? 9:15),-1.5,i%3 ? 5:10,3);
      }
      ctx.restore();
      if (progress>0) {
        ctx.lineCap='round';ctx.lineWidth=7;ctx.strokeStyle='#95ffe2';
        ctx.beginPath();ctx.arc(0,0,r+7,-Math.PI/2,progress*TAU-Math.PI/2);ctx.stroke();
      }
      // 立体铁砧、通红的铁坯和火星。
      ctx.save();
      ctx.translate(0,Math.sin(t*3)*2);
      ctx.fillStyle='#3d2730';ctx.strokeStyle='#ffca7c';ctx.lineWidth=2.5;
      ctx.lineJoin='round';
      const anvil=this.anvil || (this.anvil=new Path2D('M-42 -17H-15V-23H36V-8H26L16 2V13L29 19V25H-23V19L-10 12V2Q-33 0 -42 -17Z'));
      ctx.fill(anvil);ctx.stroke(anvil);
      ctx.fillStyle='#af6051';ctx.fillRect(-14,-19,47,7);
      ctx.fillStyle='#ff793e';ctx.fillRect(-6,-32,34,8);
      ctx.fillStyle='#ffedb1';ctx.fillRect(-6,-32,34,3);
      ctx.fillStyle=hue;ctx.beginPath();ctx.moveTo(3,-5);ctx.lineTo(9,4);ctx.lineTo(3,13);ctx.lineTo(-3,4);ctx.fill();
      for(let k=0;k<8;k++){
        const u=(t*1.3+k*.319)%1;
        ctx.fillStyle=hexA('#ffbd6f',1-u);
        ctx.fillRect(8+Math.cos(k*7)*u*34,-32-u*36,3,4);
      }
      ctx.textAlign='center';ctx.font='bold 17px "Microsoft YaHei",sans-serif';
      ctx.fillStyle=hue;ctx.fillText('锻 台',0,55);
      ctx.restore(); ctx.restore();
    }

    _drawWard(ctx,p) {
      ctx.save();
      ctx.translate(p.x,p.y-48);
      const shield=this.wardPath || (this.wardPath=new Path2D('M0 -11 L11 -7 L10 3 Q8 10 0 14 Q-8 10 -10 3 L-11 -7Z'));
      ctx.fillStyle='#0e3937'; ctx.strokeStyle='#89ffde'; ctx.lineWidth=2.5;
      ctx.fill(shield);ctx.stroke(shield);
      ctx.fillStyle='#89ffde';ctx.fillRect(-2,-5,4,12);
      ctx.restore();
    }

    _drawExit(ctx,p,exit) {
      ctx.save();
      ctx.translate(p.x,p.y);
      ctx.rotate(Math.atan2(exit.y,exit.x));
      ctx.translate(78+Math.sin(this.clock*10)*3,0);
      ctx.lineJoin=ctx.lineCap='round';
      for (const dx of [0,15]) {
        ctx.beginPath();ctx.moveTo(dx-8,-12);ctx.lineTo(dx+3,0);ctx.lineTo(dx-8,12);
        ctx.strokeStyle='#14132a';ctx.lineWidth=11;ctx.stroke();
        ctx.strokeStyle='#9bffda';ctx.lineWidth=6;ctx.stroke();
      }
      ctx.restore();
    }

    // 锁定预警中心，双边界间为危险区。白色计时弧随逻辑帧收短。
    _drawNova(ctx, state) {
      const n = state.nova, {inner, outer} = this.cfg.nova;
      const remaining = (n.detonate - state.tick) / (n.detonate - n.start);
      ctx.save();
      ctx.translate(n.x,n.y);
      const heat = ctx.createRadialGradient(0,0,inner,0,0,outer);
      heat.addColorStop(0,'#ff633e5c'); heat.addColorStop(.45,'#d72c3528'); heat.addColorStop(1,'#ff453d55');
      ctx.fillStyle = heat;
      ctx.beginPath(); ctx.arc(0,0,outer,0,TAU); ctx.arc(0,0,inner,0,TAU,true); ctx.fill('evenodd');
      ctx.lineWidth=3;
      ctx.strokeStyle='#ff6752';
      for (const r of [inner,outer]) {
        ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.stroke();
      }
      ctx.strokeStyle='#ff866699'; ctx.lineWidth=7;
      ctx.setLineDash([4,13]);
      for (const r of [inner+9,outer-9]) {
        ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.strokeStyle='#ffedbc';ctx.lineWidth=5;
      ctx.beginPath();ctx.arc(0,0,inner+19,-Math.PI/2,TAU*remaining-Math.PI/2);ctx.stroke();
      ctx.fillStyle='#ffc492';
      for (let i=0;i<12;i++) {
        ctx.rotate(TAU/12);
        for (const r of [inner+36,outer-26]) {
          const dir = r === inner+36 ? -1 : 1;
          ctx.beginPath();ctx.moveTo(r+dir*9,0);ctx.lineTo(r-dir*4,6);ctx.lineTo(r-dir*4,-6);ctx.fill();
        }
      }
      ctx.restore();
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
      if (state && state.tick < e.silentUntil) {
        ctx.save();
        const edge=e.isBoss ? r*1.55 : r+9;
        ctx.strokeStyle='#c7aaff'; ctx.fillStyle='#9975ff30'; ctx.lineWidth=3;
        ctx.beginPath();ctx.arc(x,y,edge,0,TAU);ctx.fill();ctx.stroke();
        ctx.fillStyle='#ece4ff';
        ctx.translate(x,y-edge-11);
        ctx.beginPath();ctx.moveTo(2,-10);ctx.lineTo(-7,2);ctx.lineTo(0,2);
        ctx.lineTo(-2,10);ctx.lineTo(7,-3);ctx.lineTo(0,-3);ctx.closePath();ctx.fill();
        ctx.restore();
      }

      // Forge silhouettes share a 50-unit radius. Cache paths across frames.
      const paths = this.forgePaths || (this.forgePaths = new Map());
      const paint = (d, fill, line, width = 5) => {
        if (!paths.has(d)) paths.set(d, new Path2D(d));
        const path = paths.get(d);
        ctx.fillStyle = fill; ctx.fill(path);
        if (line) { ctx.strokeStyle = line; ctx.lineWidth = width; ctx.stroke(path); }
      };
      const kind = def.shape, wave = Math.sin(t * 5 + phase);
      const iron = '#262235', dark = '#140f1d', hot = '#ff6626', gold = '#ffbd62', core = '#fff5ad';
      const rim = e.enraged ? '#ff4132' : gold;
      ctx.save();
      ctx.translate(x,y); ctx.scale(r/50,r/50); ctx.lineJoin = 'round';
      if (kind === 'boss' || kind === 'knight') {
        const c = kind === 'boss' ? rim : '#ff526b';
        const glow = ctx.createRadialGradient(0,0,14,0,0,105);
        glow.addColorStop(0,hexA(c,.42)); glow.addColorStop(1,hexA(c,0));
        ctx.fillStyle = glow; ctx.fillRect(-105,-105,210,210);
        ctx.strokeStyle = hexA(c,.66); ctx.lineWidth = 3;
        ctx.setLineDash([13,10]); ctx.lineDashOffset = -t*28;
        ctx.beginPath(); ctx.arc(0,0,79+wave*2,0,TAU); ctx.stroke(); ctx.setLineDash([]);
      }
      switch (kind) {
        case 'slime':
          ctx.scale(1+wave*.04,1-wave*.04);
          paint('M-46 18L-39 -16 -14 -42 18 -38 42 -13 47 21 26 40 -24 40Z',iron,'#fa8642',7);
          paint('M-37 -12L-12 -36 12 -32 -13 -22 -6 -10Z','#79504a');
          paint('M-34 -5L-6 3 -12 16 -28 12Z M34 -5L6 3 12 16 28 12Z',core);
          paint('M-35 32L-4 22 6 30 34 25 24 39 -23 39Z M13 -39L4 -19 18 -28 15 -10 29 -32Z',hot);
          break;
        case 'bat':
          for (let i=0;i<2;i++) {
            ctx.save(); ctx.scale(i ? -1 : 1,1);
            ctx.rotate(.31*Math.sin(t*13+phase));
            paint('M12 -9L56 -47 98 -26 71 -17 76 5 49 1 22 26Z','#493151','#dba2ff',6);
            paint('M20 10L56 -36 45 -8 62 -12 30 14Z','#ff8b58');
            ctx.restore();
          }
          paint('M-28 -31L0 -15 28 -31 22 18 0 46 -22 18Z',dark,'#ffc498');
          paint('M0 -10L13 6 0 27 -13 6Z',gold);
          break;
        case 'beetle':
          paint('M-49 -8L-32 -38 0 -48 32 -38 49 -8 39 28 15 45 -15 45 -39 28Z',iron,gold);
          paint('M-39 -10L-26 -32 -6 -38 -6 17 -30 27Z M39 -10L26 -32 6 -38 6 17 30 27Z','#92432b');
          paint('M-4 -39H4V20H-4Z M-41 -9L-12 -18V-10L-41 0Z M41 -9L12 -18V-10L41 0Z M-38 9L-12 0V8L-35 17Z M38 9L12 0V8L35 17Z',hot);
          paint('M-22 23H22L12 34H-12Z',core);
          break;
        case 'wisp':
          ctx.translate(0,wave*5);
          paint('M-33 14Q-49 -7 -27 -36L-20 -18Q-4 -34 1 -63Q26 -46 19 -20L34 -31Q48 0 31 14Z','#096184','#6ef5ff',6);
          paint('M-19 10L4 -29 19 10Z','#edffff');
          paint('M-44 9H44L24 37 0 48 -24 37Z',iron,'#64dfff',6);
          paint('M-19 17H19L0 33Z','#80fcff');
          break;
        case 'knight':
          paint('M-42 -9L-58 -55 -22 -27 0 -42 22 -27 58 -55 42 -9 34 27 0 51 -34 27Z','#581b34','#ff6683');
          paint('M-31 -19L0 -33 31 -19 26 21 0 40 -26 21Z',dark);
          paint('M-30 -12L0 -2 30 -12 24 3 6 9 0 37 -6 9 -24 3Z',core);
          paint('M0 -42L10 -25 0 -11 -10 -25Z','#ff4d58');
          break;
        case 'boss':
          for(let i=0;i<2;i++){
            ctx.scale(-1,1);
            ctx.save(); ctx.translate(39,-39); ctx.scale(1,(e.enraged?1.65:1)+wave*.17);
            paint('M-9 0Q-15 -12 1 -29L0 -14 9 -20 9 0Z',hot);
            ctx.restore();
            paint('M28 -44H50V-10H28Z',iron,rim,3);
            paint('M24 -22L52 -29 67 0 57 30 35 38Z','#633139',rim,3);
            paint('M40 -11L57 -7 59 0 42 -4Z M41 3L59 7 56 14 41 10Z',hot);
          }
          paint('M-39 -42L-14 -29 0 -54 14 -29 39 -42 34 32 19 48 -19 48 -34 32Z',dark,rim,4);
          paint('M-30 -27L-5 -17 -10 -10 -27 -14Z M30 -27L5 -17 10 -10 27 -14Z',core);
          paint('M-25 34V17A25 25 0 0 1 25 17V34Z',e.enraged?'#ff3522':hot,rim,4);
          paint('M-20 32L-15 14 -7 22 2 0 9 18 18 10 20 32Z',core);
          paint('M-14 0H-9V35H-14Z M9 0H14V35H9Z M-27 25H27V30H-27Z',iron);
          break;
        default:
          ctx.fillStyle=def.color; ctx.beginPath(); ctx.arc(0,0,50,0,TAU); ctx.fill();
      }
      ctx.restore();
      if (kind === 'knight' && state) this._enemyHpBar(ctx,e,Math.max(62,r*2.4));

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
      if (state.rush?.evolved && state.rush.id==='orbit') {
        const ring=this.cfg.rush.routes.orbit;
        ctx.lineWidth=1.5;ctx.strokeStyle='#ffe49770';
        ctx.beginPath();ctx.arc(p.x,p.y,ring.radius,0,TAU);ctx.stroke();
        for(let i=0;i<ring.count;i++){
          const at=state.time*ring.omega+TAU*i/ring.count;
          ctx.save();
          ctx.lineWidth=3;ctx.strokeStyle='#ffda7a';
          ctx.beginPath();ctx.arc(p.x,p.y,ring.radius,at,at+.55);ctx.stroke();
          ctx.translate(p.x+Math.cos(at)*ring.radius,p.y+Math.sin(at)*ring.radius);
          ctx.rotate(at+Math.PI/4);ctx.fillStyle='#fff2c5';ctx.shadowBlur=12;ctx.shadowColor='#ffaa40';
          ctx.fillRect(-orbR*.8,-orbR*.8,orbR*1.6,orbR*1.6);ctx.restore();
        }
      }
      for (let k = 0; k < st.count; k++) {
        const a = theta + (k * TAU) / st.count;
        const ox = p.x + Math.cos(a) * st.radius;
        const oy = p.y + Math.sin(a) * st.radius;
        const magnetic = state.derived.magneticGuard;
        const shield = orbR + def.bulletBlockPadding;
        ctx.strokeStyle = magnetic ? 'rgba(118,233,255,.52)' : 'rgba(255,210,120,.36)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(ox, oy, shield, 0, TAU);
        ctx.stroke();
        if (magnetic) {
          ctx.strokeStyle = '#c6f9ff';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(ox,oy,shield,a-.52,a+.52);
          ctx.stroke();
        }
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
      if (state.quench && state.tick < state.quench.untilTick) {
        const core = this.cfg.cores[state.core];
        const fraction = (state.quench.untilTick-state.tick)*this.cfg.rules.fixedStep/core.duration;
        ctx.save();
        ctx.strokeStyle=core.color;ctx.lineWidth=3.5;ctx.fillStyle=hexA(core.color,.17);
        ctx.beginPath();ctx.arc(p.x,p.y,40,0,TAU);ctx.fill();
        ctx.beginPath();ctx.arc(p.x,p.y,40,-Math.PI/2,TAU*fraction-Math.PI/2);ctx.stroke();
        ctx.restore();
      }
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
      // 将磁轨的三段护弧叠在暖色辉光之上，保留外围淬火计时环。
      if (state.derived && state.derived.magneticGuard) {
        ctx.save();
        ctx.translate(p.x,p.y);
        ctx.rotate(t*.55);
        ctx.lineCap = 'round';
        for (let i=0;i<3;i++) {
          ctx.beginPath();
          ctx.arc(0,0,p.r+13,-.64,.64);
          ctx.strokeStyle = '#0a344ac9';
          ctx.lineWidth = 5.5;
          ctx.stroke();
          ctx.strokeStyle = '#8feaff';
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.rotate(TAU/3);
        }
        ctx.restore();
      }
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

      const zoom = Math.min(W / 1280, H / 720);
      const camX = 0, camY = 0;
      const focusX = W * 0.745;
      const focusY = H * 0.5;
      this._worldTransform(ctx, zoom, camX, camY, focusX, focusY);
      this._drawGrid(ctx, camX - (W / zoom) / 2 - 100, camX + (W / zoom) / 2 + 100, camY - (H / zoom) / 2 - 100, camY + (H / zoom) / 2 + 100);

      // 标题场景：炉心与它的星轨、环绕的余烬敌人
      ctx.save();
      const coreColor=this.cfg.cores[this.idleCore || this.cfg.defaultCore].color;
      const fire = ctx.createRadialGradient(0,0,0,0,0,285);
      fire.addColorStop(0,'#ffbb6099');
      fire.addColorStop(.42,coreColor+'35');
      fire.addColorStop(1,'#ff652d00');
      ctx.fillStyle = fire;
      ctx.fillRect(-285,-285,570,570);
      for(const r of [76,84,150,216,224,262]){
        ctx.strokeStyle = r===216?coreColor+'88':'#ffbb6638';
        ctx.lineWidth=1;
        ctx.beginPath();ctx.arc(0,0,r,0,TAU);ctx.stroke();
      }
      ctx.rotate(t*.04);
      for(let i=0;i<120;i++){
        ctx.rotate(TAU/120);
        ctx.fillStyle=i%10?'#ffcb8266':'#ffe2a9';
        ctx.fillRect(0,225,1,i%10?4:15);
        if(i%10===0){
          ctx.beginPath();ctx.moveTo(0,246);ctx.lineTo(4,262);
          ctx.lineTo(0,278);ctx.lineTo(-4,262);ctx.fill();
        }
      }
      ctx.restore();
      // 预览当前炉芯的轮廓与色调，装饰动画只读取渲染时钟。
      ctx.save();
      ctx.rotate(-t*.22);
      ctx.strokeStyle=coreColor;ctx.lineWidth=2;
      for (let k=0;k<3;k++) {
        ctx.rotate(TAU/3);ctx.beginPath();ctx.arc(0,0,102,-.7,.7);ctx.stroke();
        ctx.save();ctx.translate(102,0);ctx.rotate(Math.PI/4);
        ctx.fillStyle='#181525';ctx.fillRect(-6,-6,12,12);ctx.strokeRect(-6,-6,12,12);ctx.restore();
      }
      ctx.restore();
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
      ctx.save();ctx.scale(2.4,2.4);
      this._drawPlayer(ctx, { player: player }, player);
      ctx.restore();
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
        if (fake.x < -215) continue;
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
