'use strict';
const assert = require('node:assert/strict');
const C = require('../js/config.js');
const {Run,novaExit} = require('../js/engine.js');
const Bot = require('../js/bot.js');
const cfg=C.rush, step=C.rules.fixedStep;
const fresh=(rush,fx=false)=>new Run({seed:30000,rush,fx});
assert.throws(()=>fresh('missing'));
assert.throws(()=>new Run({rush:'orbit',trial:'guard'}));
const r=fresh('orbit'), s=r.state, a=s.rush;
assert.equal(a.deadline,Math.round(cfg.waves[0].duration/step));
assert.equal(r.nextWave([]),false);
// 最后一帧收晶升级时，先选卡再进工坊，结账前时间和资源冻结。
s.tick=a.deadline-1;
s.time=s.tick*step;
s.pickups.push({x:s.player.x,y:s.player.y,value:s.player.xpNeed,age:0});
r.update(step,{});
assert.ok(a.shop && s.player.pendingLevelUps);
assert.equal(r.stock().length,0);
assert.equal(r.nextWave([]),false);
assert.ok(r.applyChoice(r.getChoices()[0]));
const still=JSON.stringify(s);
r.update(step,{x:1,quench:true});
for(const items of [['primary','primary'],['unknown'],['primary','armor','dart'],['repair'],null]) {
  assert.equal(r.nextWave(items),false);
}
assert.equal(JSON.stringify(s),still);
const balance=a.ore;
assert.ok(r.nextWave([]));
assert.equal(a.ore,balance);
assert.equal(a.wave,1);
assert.equal(r.nextWave([]),false);
assert.equal(s.forge,null);

// 只有最后一间工坊可以购买炉盾。结账失败时保持购物前的所有状态。
const guarded=fresh('orbit'), g=guarded.state, p=g.player;
for(let w=0;w<cfg.waves.length-2;w++) {
  guarded._endWave();
  assert.ok(!guarded.stock().some(o=>o.id==='ward'));
  assert.equal(guarded.nextWave(['ward']),false);
  assert.ok(guarded.nextWave([]));
}
guarded._endWave();
assert.equal(guarded.stock().at(-1).id,'ward');
g.rush.ore=cfg.prices.ward-1;
const beforeWard=JSON.stringify(g);
assert.equal(guarded.nextWave(['ward']),false);
assert.equal(JSON.stringify(g),beforeWard);
g.rush.ore=2*cfg.prices.ward;
assert.equal(guarded.nextWave(['ward','ward']),false);
assert.ok(guarded.nextWave(['ward']));
assert.equal(g.rush.ore,cfg.prices.ward);
assert.ok(g.rush.ward);
const novaRing=d=>({x:p.x-d,y:p.y,start:g.tick-1,detonate:g.tick});
const {inner,outer}=C.nova;
assert.equal(novaExit(p,novaRing(0)),null);
assert.equal(novaExit(p,novaRing(outer+1)),null);
assert.equal(novaExit(p,novaRing(inner)).x,-1);
assert.equal(novaExit(p,novaRing(outer)).x,1);
function detonate(outcome,distance=inner) {
  g.nova=novaRing(distance);
  guarded._updateNova();
  assert.equal(g.novaLog.at(-1).outcome,outcome);
}
detonate('evaded',0);
g.quench.untilTick=g.tick+1;
detonate('quenched');
g.quench.untilTick=g.tick;
guarded._hurtPlayer(C.nova.damage,'boss-bullet');
assert.ok(g.stats.damageTaken>0);
const taken=g.stats.damageTaken;
detonate('iframe');
p.iframe=0;
assert.ok(g.rush.ward && !g.rush.wardUsed);
detonate('ward');
assert.equal(g.stats.damageTaken,taken);
assert.ok(!g.rush.ward && g.rush.wardUsed);
detonate('hit');
assert.ok(g.stats.damageTaken>taken);

// 过载的代价保留到终局，后续坚毅只增加本级生命。
const overload=fresh('halo'), h=overload.state;
overload._endWave();
h.rush.ore=cfg.prices.overdrive;
const preview=overload.previewHealth(['overdrive']);
assert.ok(overload.nextWave(['overdrive']));
assert.equal(h.player.hp,preview.hp);
assert.equal(h.player.maxHp,preview.maxHp);
assert.equal(h.player.hp,C.player.maxHp-cfg.overdriveHp);
assert.equal(h.derived.might,1+cfg.overdriveMight);
overload._endWave();
assert.equal(overload.stock().find(o=>o.id==='overdrive').available,false);
assert.ok(overload.nextWave(['catalyst']));
assert.equal(h.player.maxHp,C.player.maxHp-cfg.overdriveHp+C.stats.vigorHpPerLevel);

function evolved(id) {
  const run=fresh(id), st=run.state;
  st.enemies=[]; st.weapons.dart.cd=1;
  st.weapons[id].level=cfg.evolveLevel;
  run._recompute();
  assert.ok(!st.rush.evolved);
  run._gainPassive(cfg.routes[id].catalyst);
  run._recompute();
  assert.ok(st.rush.evolved);
  return run;
}
const halo=evolved('halo');
const ring=C.weapons.find(w=>w.id==='halo').levels[cfg.evolveLevel-1].radius;
const enemy=halo._spawnEnemy('knight',ring*cfg.routes.halo.radius,0);
for (let i=0;i<cfg.routes.halo.every;i++) {
  assert.equal(enemy.hp,enemy.maxHp);
  halo.state.weapons.halo.cd=0;
  halo._updateWeapons(step);
}
assert.ok(enemy.hp<enemy.maxHp);
const stars=evolved('orbit');
const near=stars._spawnEnemy('slime',cfg.routes.orbit.radius,0);
stars._updateWeapons(step);
assert.equal(stars.state.rush.triggers,1);
assert.ok(near.dead);
const arc=evolved('chain'), target=arc._spawnEnemy('warden',0,0);
arc._updateWeapons(step);
const arcDamage=C.weapons.find(w=>w.id==='chain').levels[cfg.evolveLevel-1].dmg;
assert.ok(Math.abs(target.maxHp-target.hp-arcDamage*(1+cfg.routes.chain.damage))<1e-8);
assert.equal(target.silentUntil,Math.round(cfg.routes.chain.silence/step));
arc.state.tick=target.silentUntil-1;
arc._updateEnemies(step);
assert.equal(arc.state.stats.damageTaken,0);
arc.state.tick++;
arc._updateEnemies(step);
assert.equal(arc.state.stats.damageTaken,target.dmg);

// 所有进化路线的同种子完整重放。逐帧推进，商店打开时不消耗步数。
function play(id,batch,fx) {
  const run=fresh(id,fx), st=run.state;
  let guard=0;
  while(!st.ended) {
    for(let i=0;i<batch && !st.ended;i++) {
      if (++guard>Math.ceil(st.timeLimit/step)+1) throw Error('突围超时');
      while(st.player.pendingLevelUps) assert.ok(run.applyChoice(Bot.choose(st,run.getChoices(),'balanced')));
      if (st.rush.shop) assert.ok(run.nextWave(Bot.shop(run,'balanced')));
      run.update(step,Bot.move(st));
      st.fx.length=0;
    }
  }
  assert.equal(st.rush.log.length,cfg.waves.length-1);
  assert.equal(st.rush.ore+st.rush.spent,st.rush.log.reduce((n,w)=>n+w.earned,0));
  assert.equal(st.stats.bossSpawnTime.toFixed(2),(st.timeLimit-cfg.waves.at(-1).duration).toFixed(2));
  assert.ok(st.rush.evolved && st.rush.triggers>0);
  assert.equal(st.forgeLog.length,0);
  assert.equal(st.summary.result,'victory');
  return [st.summary,st.rush,st.choiceLog,st.quenchLog,st.novaLog];
}
for (const id of Object.keys(cfg.routes)) {
  const normal=play(id,1,false);
  for (const batch of [2,4]) assert.deepEqual(play(id,batch,true),normal);
}
const timeout=fresh('chain');
for(let i=1;i<cfg.waves.length;i++) {
  timeout._endWave();
  assert.ok(timeout.nextWave([]));
}
timeout.state.tick=Math.round(timeout.state.timeLimit/step)-1;
timeout.state.time=timeout.state.tick*step;
timeout.update(step,{});
assert.equal(timeout.state.result,'timeout');
console.log('RUSH OK: checkout, ward, nova directions, evolution, trigger boundaries, timeout, 3 routes x 3 speeds');
