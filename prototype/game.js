'use strict'

function stage(title = 'Турнир', rebuys = false) {
  return {
    title, stack: rebuys ? 10000 : 20000, price: 500, rebuys, rebuy: 300, chips: 5000, until: 5,
    levels: [[25,50], [50,100], [100,200], [150,300], [200,400], [300,600]].map(([sb,bb], i) =>
      ({ sb, bb, min: i === 5 ? 15 : 10, rest: false }))
  }
}

function templates() {
  const first = stage('Фестиваль', true)
  first.levels.splice(4, 0, {rest:true, min:5})
  const last = stage()
  last.levels.forEach(l => { l.min = 15; l.sb *= 4; l.bb *= 4 })
  const turbo = stage('Турбо', true)
  turbo.levels.forEach(l => l.min = 5)
  return [
    {name:'Пятничный покер', stages:[first,last], shares:[60,40]},
    {name:'Классика', stages:[stage()], shares:[50,30,20]},
    {name:'Турбо', stages:[turbo], shares:[100]}
  ]
}

function newGame(config, names) {
  return { config:structuredClone(config), names, rounds:[], phase:'setup', bonus:names.map(()=>0),
    awards:[], prizes:[], start:Date.now(), clock:null }
}

function current(g) { return g.rounds.at(-1) }
function rules(g) { return g.config.stages[g.rounds.length - 1] }
function active(g) { return g.names.length - current(g).out.length }
function paid(g,i) {
  return g.rounds.reduce((sum,r,j) => sum + g.config.stages[j].price + r.buys[i] * g.config.stages[j].rebuy, 0)
}
function bank(g) { return g.names.reduce((sum,_,i) => sum + paid(g,i), 0) }
function rank(g,r,i) {
  const pos = r.out.indexOf(i)
  return pos >= 0 ? g.names.length - pos : r.out.length === g.names.length - 1 ? 1 : null
}
function startStage(g) {
  if (g.phase !== 'setup' || g.names.length < 2) return
  g.rounds.push({buys:g.names.map(()=>0), out:[], bonus:g.bonus, actions:[]})
  g.phase = 'play'
  g.clock = {index:0, remaining:rules(g).levels[0].min*60, end:0}
}

function seconds(c, now = Date.now()) {
  return c.end ? Math.max(0,Math.ceil((c.end-now)/1000)) : c.remaining
}

function moveLevel(g,index,now=Date.now()) {
  const level = rules(g).levels[index]
  if (!level) return
  const remaining = level.min*60
  g.clock = {index,remaining,end:g.clock.end ? now+remaining*1000 : 0}
}

function tick(g,now=Date.now()) {
  if (g?.phase !== 'play' || !g.clock.end) return false
  let changed = false
  while (g.clock.end && now >= g.clock.end) {
    const {index,end} = g.clock
    if (rules(g).levels[index+1]) moveLevel(g,index+1,end)
    else { g.clock.end = 0; g.clock.remaining = 0 }
    changed = true
  }
  return changed
}

function control(g, action, i, now=Date.now()) {
  if (g.phase !== 'play') return false
  const r = current(g), c = g.clock, s = rules(g)
  const left = seconds(c,now)
  switch(action) {
    case 'toggle':
      if (!left) return false
      c.remaining = left
      c.end = c.end ? 0 : now + left*1000
      break
    case 'prev':
    case 'next': {
      const idx = c.index + (action === 'prev' ? -1 : 1)
      if (!s.levels[idx]) return false
      moveLevel(g,idx,now)
      break
    }
    case 'plus':
    case 'minus':
      c.remaining = Math.max(0,left+(action==='plus'?60:-60))
      c.end = c.end && c.remaining ? now+c.remaining*1000 : 0
      break
    case 'rebuy':
    case 'out':
      if (!Number.isInteger(i) || !g.names[i] || r.out.includes(i) || active(g)<2) return false
      if (action === 'rebuy') {
        if (!s.rebuys) return false
        r.buys[i]++
      } else {
        r.out.push(i)
        if (active(g) === 1) { c.remaining=left; c.end=0 }
      }
      r.actions.push({action,i})
      break
    case 'undo': {
      const last=r.actions.pop()
      if (!last) return false
      if (last.action==='rebuy') r.buys[last.i]--
      else r.out.pop()
      break
    }
    default: return false
  }
  return true
}

function finishStage(g) {
  if (g.phase !== 'play') return
  g.clock=null
  if (g.config.stages.length > g.rounds.length) {
    g.bonus = g.names.map(()=>0)
    g.phase = 'setup'
  } else {
    g.phase = 'results'
    distribute(g)
  }
}

function awardFor(g,i) {
  return g.awards.reduce((total,a) => total+(a.player===i?a.amount:0),0)
}
function available(g) {
  return bank(g) - g.awards.reduce((total,a) => total+a.amount,0)
}
function distribute(g) {
  const pool = Math.max(0,available(g)), r = current(g)
  const winners = g.names.map((_,i)=>i).filter(i=>!r.out.includes(i))
  const split = winners.length > 1
  const order = split ? winners : [...winners,...r.out.slice().reverse()].slice(0,g.config.shares.length)
  const weights = split ? order.map(()=>1) : g.config.shares.slice(0,order.length)
  const total = weights.reduce((a,b)=>a+b,0)
  g.prizes = g.names.map(()=>0)
  order.forEach((id,j)=>g.prizes[id]=Math.floor(pool*weights[j]/total))
  g.prizes[order[0]] += pool-g.prizes.reduce((a,b)=>a+b,0)
}

function settlement(g) {
  const rows = g.names.map((name,i) => {
    const fees=paid(g,i), award=awardFor(g,i), payout=g.prizes[i]+award
    return {name,fees,award,payout,net:payout-fees}
  })
  return {rows, balance:bank(g)-rows.reduce((s,r)=>s+r.payout,0)}
}

function demo(config) {
  const g = newGame(config, ['Александр','Дмитрий','Иван','Максим','Антон','Сергей'])
  g.demo=true
  startStage(g)
  moveLevel(g,2)
  g.clock.remaining=444
  for (const i of [1,2,1]) control(g,'rebuy',i)
  return g
}

if (typeof module !== 'undefined') module.exports = {
  templates,newGame,startStage,control,moveLevel,tick,seconds,paid,bank,rank,finishStage,distribute,settlement,demo
}
