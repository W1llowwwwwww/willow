'use strict';
const assert = require('node:assert/strict');
const C = require('../js/config.js');
const {Run} = require('../js/engine.js');
const Bot = require('../js/bot.js');
const step = C.rules.fixedStep;
const ticks = sec => Math.round(sec / step);
const make = trial => new Run({seed:30000, trial, fx:false});
function firstForge(r) {
  const s = r.state;
  s.tick = ticks(C.forge.times[0])-1;
  r._updateForge();
  assert.equal(s.forge,null);
  s.tick++;
  r._updateForge();
  return s.forge;
}
const r = make(), s = r.state, f = firstForge(r);
assert.deepEqual(f,firstForge(make()));
assert.equal(firstForge(make('arc')),null);
const control = make();
assert.equal(r._rand(),control._rand());
const frame = () => {s.tick++;r._updateForge();};
s.player.x = f.x; s.player.y = f.y;
for (let i=1;i<ticks(C.forge.hold);i++) frame();
s.player.x += C.forge.radius+1;
frame();
assert.equal(f.progress,f.required-1);
assert.equal(s.stamps,0);
s.player.x = f.x;
frame(); frame();
assert.equal(s.forge,null);
assert.equal(s.stamps,1);
assert.equal(s.forgeLog[0].complete,true);
const late = make(), exp = firstForge(late);
late.state.tick = exp.expires;
late._updateForge();
assert.equal(late.state.forgeLog[0].complete,false);
assert.equal(late.state.stamps,0);
assert.equal(late.state.forge,null);
assert.equal(r.reforge(),false);
s.player.pendingLevelUps = control.state.player.pendingLevelUps = 1;
const original = r.getChoices();
assert.deepEqual(original,control.getChoices());
assert.ok(r.reforge());
const alt = r.getChoices();
assert.equal(new Set(original.concat(alt).map(o=>o.key)).size,6);
assert.equal(r.applyChoice(original[0]),false);
assert.ok(r.reforge());
assert.equal(r.getChoices(),original);
assert.equal(s.stamps,0);
assert.ok(r.applyChoice(original[0]));
assert.equal(s.choiceLog[0].reforged,true);
assert.equal(s.choiceLog[0].usedReserve,false);
assert.equal(s.choiceLog[0].offered.length,6);
assert.equal(r.reforge(),false);
assert.equal(s.reserve,null);
assert.equal(r._rand(),control._rand());
// 只有四个候选时保留两张原卡。只剩三张时禁用重铸，不消耗炉印。
for (const count of [4,3,0]) {
  const short = make(), st = short.state;
  for (const def of C.weapons.slice(0,C.player.maxWeapons)) short._addWeapon(def.id,def.levels.length);
  C.passives.forEach((ps,i)=>st.passives[ps.id]=ps.max-(i<count?1:0));
  st.player.pendingLevelUps = st.stamps = 1;
  const first = short.getChoices();
  assert.equal(short.reforge(),count>3);
  assert.equal(st.stamps,count>3?0:1);
  assert.equal(new Set(first.concat(short.getChoices()).map(o=>o.key)).size,Math.max(3,count));
  assert.equal(new Set(short.getChoices().map(o=>o.key)).size,3);
}
// 磁轨仅在两把武器齐备、重铸过之后生效。外圈拦弹范围不变。
const def = C.weapons.find(w=>w.id==='orbit');
for (const spent of [false,true]) {
  const magnet = make(), m = magnet.state;
  m.hasReforged=spent;
  magnet._addWeapon('orbit',1);
  magnet._recompute();
  assert.equal(m.derived.magneticGuard,0);
  magnet._addWeapon('chain',1);
  magnet._recompute();
  const x = def.levels[0].radius+def.orbRadius+def.bulletBlockPadding+1;
  m.eShots = [x,x+1].map(x=>({x,y:0,vx:0,vy:0,r:1,life:1}));
  magnet._updateEnemyShots(step);
  assert.equal(m.stats.shotsBurned,1);
  magnet._hurtPlayer(20,'melee:beetle');
  const expected = 20*(1-(spent ? C.forge.magneticGuard : 0));
  assert.equal(m.stats.damageTaken,expected);
  m.player.iframe=0;
  magnet._hurtPlayer(20,'boss-bullet');
  assert.equal(m.stats.damageTaken,expected+20);
  m.player.iframe=0;
  magnet._hurtPlayer(20,'boss-nova');
  assert.equal(m.stats.damageTaken,expected+40);
}
// 同一批输入按 1、2、4 步分帧，走到首次重铸后核对轨迹与选择。
function demo(speed) {
  const game = make(), st = game.state;
  while (st.tick < ticks(90)) {
    for (let i=0;i<speed;i++) {
      while(st.player.pendingLevelUps) game.applyChoice(Bot.choose(st,Bot.prepareChoices(game,'balanced'),'balanced'));
      game.update(step,Bot.move(st,{pursueForge:true}));
    }
  }
  assert.ok(st.choiceLog.some(c=>c.usedReserve));
  return [st.player,st.forgeLog,st.choiceLog,game._rand()];
}
const normal = demo(1);
for (const speed of [2,4]) assert.deepEqual(demo(speed),normal);
console.log('FORGE OK');
