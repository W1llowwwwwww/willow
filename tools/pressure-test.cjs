'use strict';
const assert=require('node:assert/strict');
const C=require('../js/config.js');
const {Run,inPressure}=require('../js/engine.js');
const Bot=require('../js/bot.js');
const dt=C.rules.fixedStep,c=C.rush.pressure;
const ticks=t=>Math.round(t/dt);
const fresh=(rush='orbit',fx=false)=>new Run({rush,fx,seed:30000,pressure:true});
assert.throws(()=>new Run({pressure:true}));
const standard=new Run({rush:'halo',seed:30000}), hot=fresh('halo');
assert.equal(standard.state.pressure,undefined);
const s=hot.state,h=s.pressure;
function at(run,seconds) {
  run.state.tick=ticks(seconds);
  run.state.time=seconds;
  run._updatePressure();
}
at(hot,c.first);
const line=h.line;
assert.ok(inPressure(s.player,line));
const edge={...s.player,[line.axis]:line.at+c.halfWidth};
assert.ok(inPressure(edge,line));
edge[line.axis]+=.01;
assert.ok(!inPressure(edge,line));
const frozen=JSON.stringify(h);
s.player.pendingLevelUps=1;
hot.update(dt,{x:1});
assert.equal(JSON.stringify(h),frozen);
assert.equal(s.tick,ticks(c.first));
s.player.pendingLevelUps=0;
s.rush.ward=true;
at(hot,c.first+c.warning);
assert.equal(h.hits,1);
assert.equal(s.stats.damageBySource.pressure,c.damage);
assert.equal(s.rush.ward,true);
assert.equal(h.events[0].outcome,'hit');
at(hot,c.open);
assert.equal(h.valves.until,ticks(c.open+c.window));
assert.equal(standard._rand(),hot._rand());
const pos=h.valves.vent;
at(hot,c.first+c.interval);
assert.notEqual(h.line.axis,line.axis);
Object.assign(s.player,pos);
at(hot,c.first+c.interval+c.warning);
assert.ok(h.vented && !h.valves && !h.line);
at(hot,c.first+c.interval*2);
assert.equal(h.line,null);
assert.equal(h.events.length,1);
assert.equal(h.choices.length,1);
hot._endWave();
assert.ok(hot.nextWave([]));
assert.ok(!h.vented && !h.bonus);

for(const choice of ['ore','miss']) {
  const run=fresh(),s=run.state,h=s.pressure;
  const original=run.waveReward();
  at(run,c.open);
  const v=h.valves;
  Object.assign(s.player,v.ore);
  at(run,c.open+(choice==='miss'?c.window:dt));
  const bonus=choice==='ore'?c.bonus:0;
  assert.equal(h.choices[0].choice,choice);
  assert.equal(h.bonus,bonus);
  assert.equal(s.rush.ore,0);
  Object.assign(s.player,v.vent);
  run._updatePressure();
  assert.equal(h.choices.length,1);
  assert.equal(run.waveReward(),original+bonus);
  run._endWave();
  assert.equal(s.rush.ore,original+bonus);
  assert.equal(s.rush.log[0].bonus,bonus);
  assert.ok(run.nextWave([]));
  assert.equal(h.bonus,0);
}
for(const outcome of ['evaded','quenched','iframe']) {
  const r=fresh(),s=r.state;
  at(r,c.first);
  const l=s.pressure.line;
  if (outcome==='evaded') s.player[l.axis]+=c.halfWidth+1;
  if (outcome==='quenched') s.quench.untilTick=l.detonate+1;
  if (outcome==='iframe') s.player.iframe=dt;
  at(r,c.first+c.warning);
  assert.equal(s.pressure.events.at(-1).outcome,outcome);
  assert.equal(s.stats.damageTaken,0);
}
function play(id,batch) {
  const r=fresh(id,batch!==1),s=r.state;
  while(!s.ended) {
    for(let i=0;i<batch && !s.ended;i++) {
      while(s.player.pendingLevelUps) assert.ok(r.applyChoice(Bot.choose(s,r.getChoices(),'balanced')));
      if(s.rush.shop) assert.ok(r.nextWave(Bot.shop(r,'balanced')));
      if(s.rush.wave===C.rush.waves.length-1) assert.ok(!s.pressure.valves);
      r.update(dt,Bot.move(s));s.fx.length=0;
      assert.ok(s.tick<=ticks(s.timeLimit));
    }
  }
  assert.equal(s.pressure.choices.length,C.rush.waves.length-1);
  assert.equal(s.rush.spent+s.rush.ore,s.rush.log.reduce((n,w)=>n+w.earned,0));
  assert.equal(s.summary.pressure.ores*c.bonus,s.rush.log.reduce((n,w)=>n+w.bonus,0));
  return [s.summary,s.pressure,s.rush.log,s.choiceLog];
}
for(const id of Object.keys(C.rush.routes)) {
  const first=play(id,1);
  for(const batch of [2,4]) assert.deepEqual(play(id,batch),first);
}
console.log('PRESSURE OK: valves, line boundary, immunity, wave resets, seeded replays at 1x/2x/4x');
