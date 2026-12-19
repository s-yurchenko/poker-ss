import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { riverServer } from './server.mjs'
import game from './game.js'

const { templates, newGame, bank, startStage, control, tick, moveLevel, rank, finishStage, distribute, settlement } = game
const table = () => newGame(templates()[0], ['Александр','Дмитрий','Иван','Пётр'])

test('Банк переносится один раз, награда вычитается до распределения', () => {
  const g=table()
  startStage(g)
  startStage(g)
  assert.equal(bank(g),2000)
  control(g,'rebuy',1)
  moveLevel(g,6)
  assert.equal(control(g,'rebuy',2),true)
  assert.equal(g.clock.end,0)
  for(const i of [3,2,0]) control(g,'out',i)
  assert.equal(rank(g,g.rounds[0],1),1)
  finishStage(g)
  g.bonus=[3000,5000,1000,0]
  assert.equal(bank(g),2600)
  startStage(g)
  assert.equal(control(g,'rebuy',1),false)
  assert.equal(bank(g),4600)
  for(const i of [3,2,1]) control(g,'out',i)
  finishStage(g)
  g.awards.push({name:'Баунти',player:2,amount:600})
  distribute(g)
  const {rows,balance}=settlement(g)
  assert.equal(balance,0)
  assert.deepEqual(rows.map(r=>r.payout),[2400,1600,600,0])
  assert.deepEqual(rows.map(r=>r.net),[1400,300,-700,-1000])
})

test('При досрочном разделе нет победителя, место выбывшего остаётся', () => {
  const g=table()
  g.config.stages.pop()
  startStage(g)
  control(g,'out',3)
  assert.equal(control(g,'out',3),false)
  control(g,'undo')
  assert.equal(rank(g,g.rounds[0],3),null)
  control(g,'out',3)
  finishStage(g)
  assert.deepEqual(g.names.map((_,i)=>rank(g,g.rounds[0],i)),[null,null,null,4])
  assert.deepEqual(g.prizes,[668,666,666,0])
  assert.equal(settlement(g).balance,0)
})

test('Пауза, автоматический перерыв и окончание последнего уровня', () => {
  const g=table()
  startStage(g)
  control(g,'toggle',0,0)
  tick(g,40*60000)
  assert.equal(g.clock.index,4)
  control(g,'toggle',0,41*60000)
  assert.equal(g.clock.remaining,240)
  assert.equal(tick(g,50*60000),false)
  control(g,'toggle',0,50*60000)
  tick(g,54*60000)
  assert.equal(g.clock.index,5)
  tick(g,79*60000)
  assert.deepEqual(g.clock,{index:6,end:0,remaining:0})
  assert.equal(g.phase,'play')
})

test('Пульт передаёт одну команду, повтор старой команды отклоняется',async t=>{
  const server=riverServer(['127.0.0.1'])
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const {links,host}=await (await fetch(base+'/link',{headers:{'X-River':'1'}})).json()
  const remote=links[0].split('#key=')[1]
  const post=(path,token,data)=>fetch(base+path,{method:'POST',headers:{'X-Link':token},body:JSON.stringify(data)})
  const send=revision=>post('/session',host,{revision,game:{name:'Демо'}})
  const action={revision:1,action:'rebuy',i:2}
  assert.equal((await fetch(base+'/current')).status,403)
  await send(1)
  assert.equal((await post('/control',remote,action)).status,202)
  assert.deepEqual(await (await send(1)).json(),action)
  assert.equal(await (await send(2)).json(),null)
  assert.equal((await post('/control',remote,action)).status,409)
})
