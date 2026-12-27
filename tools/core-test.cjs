'use strict';
const assert = require('node:assert/strict');
const C = require('../js/config.js');
const {Run, inNova} = require('../js/engine.js');
const step = C.rules.fixedStep;
const frames = sec => Math.round(sec / step);
const newRun = core => new Run({seed:42, core, fx:false});
const cast = r => r.update(step, {quench:true});
const q = newRun('gather'), s = q.state;
const p = s.player;
const radius = C.cores.gather.radius;
for (const x of [radius,radius+1]) {
  s.eShots.push({x,y:0,life:2,r:5,vx:0,vy:0,dmg:5});
  s.pickups.push({x,y:0,age:0,value:1});
}
cast(q);
assert.equal(s.eShots.length,1);
assert.equal(s.pickups[0].pulled,true);
assert.equal(!!s.pickups[1].pulled,false);
assert.deepEqual(s.quenchLog,[{tick:1,shots:1,gems:1}]);
for(let i=1;i<frames(C.cores.gather.duration);i++) cast(q);
q._hurtPlayer(5,'test');
assert.equal(p.hp,p.maxHp);
cast(q);
q._hurtPlayer(5,'test');
assert.equal(p.hp,p.maxHp-5);
while(s.tick < frames(C.cores.gather.cooldown)) cast(q);
assert.equal(s.quenchLog.length,1);
cast(q);
assert.equal(s.quenchLog.length,2);
const dash = newRun('dash');
dash.update(step,{x:3,y:4,quench:true});
for(let i=1;i<frames(C.cores.dash.dashTime);i++) dash.update(step,{x:-1,y:0});
assert.ok(Math.abs(dash.state.player.x-C.cores.dash.distance*.6)<1e-6);
assert.ok(Math.abs(dash.state.player.y-C.cores.dash.distance*.8)<1e-6);
const parry = newRun('riposte');
const close = parry._spawnEnemy('slime',0,0);
const far = parry._spawnEnemy('slime',500,0);
cast(parry);
parry._hurtPlayer(100,'test');
assert.ok(close.dead && !far.dead);
assert.equal(parry.state.stats.counters,1);
assert.equal(parry.state.stats.damageTaken,0);
const novaRun = newRun('riposte');
const ns = novaRun.state;
const boss = novaRun._spawnEnemy('warden',-200,0);
boss.hp = 1;
novaRun._updateNova();
assert.ok(inNova(ns.player, ns.nova));
assert.equal(inNova({x:boss.x+C.nova.inner-1,y:0},ns.nova), false);
assert.equal(inNova({x:boss.x+C.nova.outer+1,y:0},ns.nova), false);
assert.equal(ns.nova.detonate,frames(C.nova.delay));
boss.x += 15;
assert.equal(ns.nova.x,-200);
ns.tick=ns.nova.detonate;
novaRun._quench();
novaRun._updateNova();
assert.equal(ns.result,'victory');
assert.equal(ns.summary.novaParries,1);
assert.equal(ns.nova,null);
const hitRun=newRun();
const hs=hitRun.state;
hitRun._spawnEnemy('warden',-180,0).hp=1;
hitRun._updateNova();
hs.tick=hs.nova.detonate;
hitRun._updateNova();
assert.equal(hs.stats.damageBySource['boss-nova'],C.nova.damage);
assert.equal(hs.nova.start,hs.tick);
assert.equal(hs.novaIndex,2);
hs.player.pendingLevelUps=1;
const choices=hitRun.getChoices();
const tick=hs.tick;
cast(hitRun);
assert.equal(hs.tick,tick);
assert.ok(!hitRun.applyChoice({key:'forged'}));
hitRun.applyChoice(choices[0]);
assert.deepEqual(hs.choiceLog[0].offered,choices.map(o=>o.key));
// 每个输入绑定固定逻辑帧，模拟不同渲染批大小。
function replay(core, batch, fx) {
  const r = new Run({core,seed:30000,fx});
  for(let f=0;f<960;f+=batch) for(let i=0;i<batch;i++) {
    while(r.state.player.pendingLevelUps) r.applyChoice(r.getChoices()[0]);
    r.update(step,{x:Math.sin((i+f)/60),y:0.5,quench:(i+f)%150===0});
    r.state.fx.length=0;
  }
  return r.state;
}
for(const id of Object.keys(C.cores)) {
  const once = replay(id,1,false);
  for(const size of [2,4]) assert.deepEqual(replay(id,size,true),once);
}
for (const core of Object.keys(C.cores)) {
  for (const kit of C.trial.builds) {
    const r = new Run({core, trial:kit.id, seed:30000, fx:false});
    const state = r.state;
    assert.equal(state.core,core);
    assert.equal(state.player.hp,state.player.maxHp);
    assert.deepEqual(Object.keys(state.weapons),[C.rules.startingWeapon,...kit.weapons]);
    assert.equal(state.player.level,31);
    assert.equal(state.stats.bossSpawnTime,0);
    assert.equal(state.enemies.length,1);
    assert.equal(state.enemies[0].isBoss,true);
    assert.equal(state.flags.eliteSpawned,false);
    assert.equal(state.timeline.length,0);
    state.tick = frames(C.trial.limit)-1;
    state.time = state.tick*step;
    r.update(step,{});
    assert.equal(state.result,'timeout');
    assert.equal(state.summary.time,C.trial.limit);
    assert.equal(state.summary.trial,kit.id);
  }
}
console.log('CORE OK: guard, cooldown, dash, counter, nova, choices, 1x/2x/4x, 9 trial presets');
