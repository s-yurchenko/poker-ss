'use strict'

const $=s=>document.querySelector(s)
const app=$('#app'), modal=$('#modal')
const params=new URLSearchParams(location.search)
const tv=params.has('tv'), phone=params.has('phone')
const remote=phone && location.hash.startsWith('#key=')
const key='river-prototype-v1'
const owner=!tv && !phone
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const fmt=n=>Number(n).toLocaleString('ru-RU')
const rub=n=>fmt(n)+' ₽'
const clockText=sec=>[Math.floor(sec/60),sec%60].map(n=>String(n).padStart(2,'0')).join(':')
const day=n=>new Date(n).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'})
const logo='<span class="brand"><img src="river.svg" alt="">RIVER</span>'
const hasStorage=()=>{ try{return localStorage.getItem(key)}catch{return null} }
const stored=owner && hasStorage()
let db=stored ? JSON.parse(stored) : {templates:templates(),history:[],sound:true}
let g=owner ? (stored ? db.game : demo(db.templates[0])) : null
let page=g || !owner?'game':'home', draft=null, edit=null, result=null
let restoring=owner && !!stored && !!g && !g.demo
if(g?.clock) g.clock.end=0
let revision=Date.now(), connected=false, lastUpdate=0, lastSec=-1, audio, popupTimer
let lan=null
function toast(msg) {
  if(modal.open){
    const error=modal.querySelector('[role=alert]') || document.createElement('p')
    error.setAttribute('role','alert')
    error.className='negative section-title'
    error.textContent=msg
    modal.append(error)
    return
  }
  $('#toast').textContent=msg
  $('#toast').classList.add('show')
  clearTimeout(popupTimer)
  popupTimer=setTimeout(()=>$('#toast').classList.remove('show'),3000)
}
function save() {
  if (!owner) return
  db.game=g
  if (g?.clock?.end) g.clock.remaining=seconds(g.clock)
  try {localStorage.setItem(key,JSON.stringify(db))}
  catch {toast('Браузер не сохранил изменения. Проверьте доступ к хранилищу.')}
}

function button(action,label='',ico='',cls='',id='',title='') {
  return `<button type="button" data-action="${action}" data-id="${id}" class="${cls}" ${title?`title="${esc(title)}" aria-label="${esc(title)}"`:''}>${ico?icon(ico):''}${label}</button>`
}
const ib=(a,ico,title,id='',cls='')=>button(a,'',ico,'square '+cls,id,title)
function box(title,body) {
  modal.innerHTML=`<div class="row apart"><h2 id="modalHeading">${title}</h2>${ib('close','close','Закрыть')}</div>${body}`
  if (!modal.open) modal.showModal()
}
function ask(title,text,action,label,id='') {
  box(title,`<p class="hint">${text}</p><div class="actions">${button('close','Отмена')}${button(action,label,'','primary',id)}</div>`)
}
function go(to) {
  modal.close()
  page=to
  render()
  window.scrollTo(0,0)
}
function commit(message='') {
  revision++
  save()
  publish()
  render()
  if(message) toast(message)
}
function shell(content) {
  const tabs=[['home','Главная','home'],['game','Игра','game'],['templates','Конфигурации','layers'],['history','История','history']]
  const nav=phone?'<span class="muted">Пульт</span>':`<nav>${tabs.map(([to,label,ico])=>button('nav',label,ico,(page===to||page==='editor'&&to==='templates'||page==='detail'&&to==='history'?'selected ':'')+'nav-'+to,to)).join('')}</nav>`
  return `<header><div class="wrap bar"><button class="wordmark" data-action="nav" data-id="home" ${phone?'disabled':''}>${logo}</button>
    ${nav}<div class="toolbar">${phone?`<span class="status ${connected?'live':''}">${connected?'Подключено':'Нет связи'}</span>`:`
    ${button('phone','<span>Пульт</span>','mobile','ghost device','','Пульт на телефоне')}
    ${button('tv','ТВ-табло'+icon('upRight',15),'tv','outline device','','Открыть ТВ-табло')}`}</div>
  </div></header><main class="wrap">${content}</main>`
}
function heading(title,buttons='',badge='') {
  return `<div class="heading"><div class="row"><h1>${esc(title)}</h1>${badge}</div><div class="actions">${buttons}</div></div>`
}
function timeButton() {
  return button('toggle',g.clock.end?'Пауза':g.clock.remaining?'Продолжить':'Время вышло',g.clock.end?'pause':'play','primary run')
}
function levelNum(s,idx) {return s.levels.slice(0,idx+1).filter(l=>!l.rest).length}
function blinds(level) {
  return level.rest ? 'Перерыв' : `${fmt(level.sb)} <em>/</em> ${fmt(level.bb)}`
}
function liveStatus() {
  return `<span class="status ${g.clock.end?'live':''}">${g.clock.end?'Игра идёт':g.clock.remaining?'На паузе':'Время вышло'}</span>`
}
function clockPanel() {
  const c=g.clock,s=rules(g), l=s.levels[c.index], num=levelNum(s,c.index), next=s.levels[c.index+1]
  const cutoff=num>s.until||l.rest&&num===s.until
  return `<section class="panel clock-panel">
    <div class="row apart clock-head"><div class="row"><span class="stage-count">Этап ${g.rounds.length} / ${g.config.stages.length}</span><strong>${esc(s.title)}</strong></div>${phone?'':ib('sound',db.sound?'sound':'mute',db.sound?'Выключить звук':'Включить звук','','ghost')}</div>
    <div class="dial">
      ${gauge()}
      <div class="dial-info">
        <div class="level">${l.rest?'Перерыв':'Уровень '+num}</div>
        <div class="digits" data-time></div>
        <div class="blinds">${l.rest?icon('coffee',36):blinds(l)}</div>
        <div class="next">${next?'Далее &nbsp; '+(next.rest?`перерыв ${next.min} мин`:blinds(next)):'Последний уровень'}</div>
      </div>
    </div>
    <div class="controls">
      ${button('minus','−1<span> мин</span>','','adjust','','Убавить минуту')}
      ${ib('prev','prev','Предыдущий уровень')}
      ${timeButton()}
      ${ib('next','next','Следующий уровень')}
      ${button('plus','+1<span> мин</span>','','adjust','','Добавить минуту')}
    </div>
    <div class="rule row apart">
      <span class="${cutoff&&s.rebuys?'warn':''}">${icon('coin',17)}${!s.rebuys?'Без ребаев':cutoff?'Период ребаев окончен':`Ребаи до конца ${s.until}-го уровня`}</span>
      ${s.rebuys?`<span>${rub(s.rebuy)} <em>·</em> ${fmt(s.chips)} фишек</span>`:''}
    </div>
  </section>`
}
function vault(game) {
  const buys=game.rounds.reduce((sum,r)=>sum+r.buys.reduce((a,b)=>a+b,0),0)
  return `<div class="panel vault">
    <div class="cash"><span>Общий банк</span><strong>${fmt(bank(game))} <em>₽</em></strong>
    <small>Баи <b>${game.names.length*game.rounds.length}</b><i></i> Ребаи <b>${buys}</b></small></div>${bankArt()}</div>`
}
const avatar=(name,i)=>`<span class="avatar a${i%8}">${esc(name[0].toUpperCase())}</span>`
function playerRows() {
  const r=current(g), s=rules(g)
  const order=g.names.map((_,i)=>i).sort((a,b)=>(rank(g,r,a)||0)-(rank(g,r,b)||0))
  return `<section class="panel participants">
    <div class="row apart people-title"><div class="row"><h2>Игроки</h2><span class="count">${active(g)} из ${g.names.length}</span></div>
    ${button('log','Действия','history','text small')}</div>
    ${order.map(i=>{
      const n=g.names[i],pos=rank(g,r,i)
      return `<div class="person ${pos>1?'lost':''}">
       <button class="player-name" data-action="player" data-id="${i}">${avatar(n,i)}<b>${esc(n)}</b>${r.buys[i]?`<small class="bought" title="Ребаи">×${r.buys[i]}</small>`:''}</button>
       <span class="paid">${rub(paid(g,i))}</span>
       ${pos?`<span class="place ${pos===1?'accent':''}">${pos} место</span>`:s.rebuys?button('rebuy','Ребай','plus','rebuy',i,'Ребай — '+n):button('player','Вылет','out','rebuy',i)}
       ${ib('player','more','Действия — '+n,i,'ghost')}
      </div>`
    }).join('')}
  </section>`
}
function playView() {
  const end=g.rounds.length===g.config.stages.length?'Завершить игру':'Завершить этап'
  const buttons=phone?'':button('structure','Структура','list','ghost')+button('finish',end,'flag',active(g)===1?'primary':'outline')
  const s=rules(g)
  return `${heading(g.config.name,buttons,liveStatus())}
    <div class="dashboard">${clockPanel()}<aside>${vault(g)}${playerRows()}</aside></div>
    ${phone?'':`<section class="panel schedule">
      <div class="row apart"><h2>Структура этапа</h2>${button('structure','Изменить','edit','text small')}</div>
      <div class="steps">${s.levels.map((l,j)=>button('jump',
        `<span>${l.rest?icon('coffee',14)+' Перерыв':'Ур. '+levelNum(s,j)} ${j===g.clock.index?'<i></i>':''}</span>
         <strong>${l.rest?l.min+' мин':blinds(l)}</strong>`,'',j===g.clock.index?'on':j<g.clock.index?'done':'',j,'Перейти к интервалу '+(j+1))).join('')}</div>
    </section>`}
    ${g.demo&&!phone?`<div class="demo-tip">Демонстрационная игра ${button('new','Новая игра','plus','text small')}</div>`:''}`
}
function tvView() {
  if(!connected||!g) return `<div class="center-screen">${logo}<h2>Ожидание игры</h2></div>`
  if(g.phase!=='play') return `<div class="center-screen">${logo}<h1>${g.phase==='results'?'Итоги игры':'Подготовка этапа'}</h1><h2>${esc(g.config.name)}</h2></div>`
  const s=rules(g),c=g.clock,l=s.levels[c.index],n=levelNum(s,c.index)
  return `<main class="board">
    <div class="row apart tv-top">${logo}<span>${esc(s.title)} &nbsp; / &nbsp; ${l.rest?'Перерыв':'Уровень '+n}</span>${ib('expand','expand','На весь экран','','ghost')}</div>
    <div class="tv-center">
      <div class="tv-label">${c.end?(l.rest?'Перерыв':'До конца уровня'):c.remaining?'Пауза':'Время вышло'}</div>
      <div class="digits" data-time></div>
      <div class="tv-blinds">${l.rest?'Перерыв':blinds(l)}</div>
    </div>
    <div class="tv-footer">${s.rebuys? (n>s.until||l.rest&&n===s.until?'Период ребаев окончен':'Ребаи до конца '+s.until+'-го уровня'):''}</div>
    <div class="progress"></div></main>`
}
function updateClock() {
  const el=$('[data-time]')
  if(!el || !g?.clock) return
  const c=g.clock, left=seconds(c), value=clockText(left)
  if(el.textContent!==value) el.innerHTML=value.replace(':','<span>:</span>')
  const portion=Math.min(1,left/(60*rules(g).levels[c.index].min))
  const strokes=$('.gauge g')
  if(strokes&&strokes.dataset.sec!==value){
    strokes.dataset.sec=value
    Array.from(strokes.children).forEach((line,i)=>line.style.stroke=left&&i<=portion*100?'var(--lime)':'')
  }
  if(tv) $('.progress').style.width=portion*100+'%'
}

function templateRows(choose=false) {
  return `<section class="panel tiles">${db.templates.map((t,i)=>`
    <div class="tile"><div class="tile-icon">${icon('layers',23)}</div>
      <div class="grow"><strong>${esc(t.name)}</strong><small>Этапов ${t.stages.length} · Вход ${rub(t.stages[0].price)}</small></div>
      ${choose?'':ib('editTemplate','edit','Изменить конфигурацию',i,'ghost')}
      ${button('choose',choose?'Выбрать':'Играть','play','outline',i)}
    </div>`).join('')}</section>`
}
function home() {
  return `${heading('Главная',button('new','Новая игра','plus','primary'))}
    <div class="panel welcome"><div><div class="level">${g?(g.demo?'Демонстрационная игра':'Текущая игра'):'Новый вечер'}</div>
    <h1>${g?esc(g.config.name):'Соберите друзей за столом'}</h1>
    <p>${g?`Игроков ${g.names.length} &nbsp; · &nbsp; Банк ${rub(bank(g))}`:'Создайте игру из шаблона или настройте свои правила.'}</p>
    ${button(g?'nav':'new',g?'К игре':'Создать игру','arrow','primary','game')}</div>${bankArt()}</div>
    <div class="section-title row apart"><h2>Конфигурации</h2>${button('addTemplate','Создать','plus','text')}</div>
    ${templateRows()}`
}
function startChooser() {
  return `${heading('Новая игра',button('custom','Настроить с нуля','plus','outline'))}
    <h2 class="section-title">Выберите конфигурацию</h2>${templateRows(true)}`
}
function history() {
  const data=db.history
  return `${heading('История',button('new','Новая игра','plus','primary'))}
    ${data.length ? `<section class="panel tiles">${data.map((item,i)=>`
      <button data-action="detail" data-id="${i}" class="tile">
      <div class="tile-icon">${icon('trophy')}</div><div class="grow"><strong>${esc(item.config.name)}${item.demo?' · Демо':''}</strong><small>${day(item.finished)} · Игроков ${item.names.length}</small></div>
      <b>${rub(bank(item))}</b>${icon('forward')}</button>`).join('')}</section>`:`
      <div class="panel empty">${icon('history',36)}<h2>Здесь появятся завершённые игры</h2><p>Сохраните итоги вечера, чтобы вернуться к ним позже.</p>
      ${button('sample','Посмотреть пример итогов','trophy','outline')}</div>`}`
}
function moneyDemo() {
  const game=newGame(templates()[0],['Александр','Дмитрий','Иван','Пётр'])
  game.demo=true
  startStage(game)
  for (const i of [1,2]) control(game,'rebuy',i)
  for (const i of [3,2,0]) control(game,'out',i)
  finishStage(game)
  game.bonus=[3000,5000,1000,0]
  startStage(game)
  for (const i of [3,2,1]) control(game,'out',i)
  game.awards=[{name:'Баунти',player:2,amount:600}]
  finishStage(game)
  game.finished=Date.now()
  return game
}
function input(label,path,val,type='number',attrs='') {
  return `<label>${label}<input ${path?`data-field="${path}"`:''} type="${type}" value="${esc(val)}" ${type==='number'?'min="0" max="100000000" step="1" inputmode="numeric"':'maxlength="48"'} ${attrs}></label>`
}
function levelRows(s,base,from=0) {
  return `<div class="level-rows">
    <div class="level-row labels"><span>Ур.</span><span>Малый</span><span>Большой</span><span>Минуты</span></div>
    ${s.levels.map((l,i)=>{
      const attrs=i<from?'disabled':'required',p=base+'.levels.'+i
      return `<div class="level-row ${i<from?'locked':''}">
      <b>${l.rest?icon('coffee'):levelNum(s,i)}</b>
      ${l.rest?'<span class="rest">Перерыв</span>':input('',p+'.sb',l.sb,'number',attrs+' aria-label="Малый блайнд"')+input('',p+'.bb',l.bb,'number',attrs+' aria-label="Большой блайнд"')}
      ${input('',p+'.min',l.min,'number',attrs+' aria-label="Минуты"')}
      ${i>=from&&s.levels.length>1?ib('removeLevel','close','Убрать интервал',i,'ghost'):''}</div>`
    }).join('')}
    <div class="row">${button('addLevel','Уровень','plus','outline')}${button('addRest','Перерыв','coffee','outline')}</div>
  </div>`
}
function editorPage() {
  const {config,index,mode}=edit, s=config.stages[index], base='stages.'+index
  const underway=mode==='live', locked=underway&&index===g.rounds.length-1
  const saveLabel=mode==='custom'?'К участникам':mode==='template'?'Сохранить':'Применить'
  return `${heading(underway?'Структура игры':mode==='template'?'Конфигурация':'Настройка игры',
      button('cancelEdit','Назад','back','ghost')+button('saveEdit',saveLabel,'check','primary'))}
    <div class="builder">
      <section class="panel pad">
        ${input('Название', 'name',config.name,'text','required')}
        <div class="section-title row apart"><h2>Этапы</h2>${ib('addStage','plus','Добавить этап')}</div>
        ${config.stages.map((st,i)=>`<button class="stage-tab ${i===index?'current':''}" type="button" data-action="editStage" data-id="${i}" ${underway&&i<g.rounds.length-1?'disabled':''}><span>${i+1}</span>${esc(st.title)}${icon('forward',16)}</button>`).join('')}
        <div class="section-title">${input('Призовые доли в процентах', 'shares',config.shares.join(' / '),'text','required')}
        <p class="hint">По порядку мест, сумма 100%. Например, 60 / 40.</p></div>
      </section>
      <section class="panel pad">
        <div class="row apart"><h2>Этап ${index+1}</h2>${!locked&&config.stages.length>1?button('removeStage','Убрать этап','close','text small'):''}</div>
        ${locked?'<p class="hint">После старта можно менять следующие уровни и этапы.</p>':''}
        <fieldset ${locked?'disabled':''}>
        ${input('Название этапа',base+'.title',s.title,'text','required')}
        <div class="fields">${input('Вход, ₽',base+'.price',s.price)}${input('Стек, фишки',base+'.stack',s.stack)}</div>
        <label class="check"><input type="checkbox" data-field="${base}.rebuys" ${s.rebuys?'checked':''}>Разрешить ребаи</label>
        ${s.rebuys?`<div class="fields three">${input('Ребай, ₽',base+'.rebuy',s.rebuy)}${input('Фишки',base+'.chips',s.chips)}${input('До уровня',base+'.until',s.until)}</div>`:''}
        </fieldset>
        <h2 class="section-title">Блайнды и перерывы</h2>${levelRows(s,base,locked?g.clock.index+1:0)}
      </section></div>`
}
function checkConfig(c) {
  if(!c.name.trim())return 'Введите название игры'
  if(!c.shares.every(v=>Number.isInteger(v)&&v>0)||c.shares.reduce((a,b)=>a+b,0)!==100) return 'Укажите доли призовых мест с суммой 100%'
  const valid=(n,min=0,max=100000000)=>Number.isInteger(n)&&n>=min&&n<=max
  for (const [i,s] of c.stages.entries()){
    const at=`Этап ${i+1}. `
    if(!s.title.trim()||!valid(s.price)||!valid(s.stack,1)) return at+'Проверьте название, вход и стек'
    if(s.rebuys&&(!valid(s.rebuy)||!valid(s.chips,1)||!valid(s.until,1,s.levels.filter(l=>!l.rest).length))) return at+'Проверьте цену, фишки и последний уровень ребаев'
    if(s.levels[0].rest||s.levels.at(-1).rest||s.levels.some((l,j)=>l.rest&&s.levels[j-1]?.rest)) return at+'Поставьте один перерыв между уровнями'
    if(s.levels.some(l=>!valid(l.min,1,99)||(!l.rest&&(!valid(l.sb,1)||!valid(l.bb,l.sb)))))return at+'Проверьте блайнды и длительность (1–99 мин)'
  }
}
function beginEdit(config,mode,id=-1) {
  edit={config:structuredClone(config),mode,id,index:mode==='live'?g.rounds.length-1:0,back:page}
  go('editor')
}
function commitEditor(){
  const c=edit.config,error=checkConfig(c)
  if(error) return toast(error)
  if(edit.mode==='template'){
    if(edit.id<0)db.templates.push(c)
    else db.templates[edit.id]=c
    save()
    go('templates')
  } else if(edit.mode==='live'){
    const locked=rules(g).levels.slice(0,g.clock.index+1)
    const revised=c.stages[g.rounds.length-1].levels.slice(0,g.clock.index+1)
    if(JSON.stringify(locked)!==JSON.stringify(revised))return toast('Уровень уже начался. Откройте структуру заново.')
    g.config=c
    go('game')
    commit('Структура игры обновлена')
  } else {
    if(!draft)draft=newGame(c,[])
    draft.config=c
    go('setup')
  }
  edit=null
}
function setupPage(game) {
  const fresh=!game.rounds.length,s=game.config.stages[game.rounds.length]
  return `${heading('Подготовка',fresh?button('editDraft','Настроить игру','settings','outline'):'')}
    <div class="builder"><section class="panel pad">
      <div class="level">${esc(game.config.name)}</div><h2 class="big">${esc(s.title)}</h2>
      <p class="hint">Этап ${game.rounds.length+1} из ${game.config.stages.length}</p>
      <dl><dt>Стартовый стек</dt><dd>${fmt(s.stack)}</dd><dt>Бай</dt><dd>${rub(s.price)}</dd>
      <dt>Ребай</dt><dd>${s.rebuys?rub(s.rebuy):'Нет'}</dd>
      <dt>Банк после старта</dt><dd class="accent">${rub(bank(game)+game.names.length*s.price)}</dd></dl>
      ${fresh&&g?`<p class="hint">${g.demo?'Новая игра заменит демонстрационную.':'Сначала завершите текущую игру.'}</p>`:''}
      ${button('startStage','Начать этап','play','primary wide')}
    </section>
    <section class="panel pad"><div class="row apart"><h2>Участники · ${game.names.length}</h2>
      ${fresh&&!game.names.length?button('fill','Заполнить пример','users','text small'):''}</div>
      ${fresh?`<form class="add-name"><input id="newName" placeholder="Имя игрока" aria-label="Имя игрока" maxlength="24" autocomplete="off"><button class="outline">${icon('plus')}Добавить</button></form>`:''}
      ${game.names.length?`<div class="setup-row labels"><span>Игрок</span><span>Бонус</span><span>Стек</span></div>`:'<p class="hint">Добавьте хотя бы двух игроков.</p>'}
      ${game.names.map((name,i)=>`<div class="setup-row">
        <span class="row">${avatar(name,i)}<b>${esc(name)}${fresh?'':'<small>Было место '+(rank(game,current(game),i)??'—')+'</small>'}</b></span>
        ${input('','bonus.'+i,game.bonus[i],'number',`aria-label="Бонус — ${esc(name)}"`)}
        <strong id="stack${i}">${fmt(s.stack+game.bonus[i])}</strong>
        ${fresh?ib('delName','close','Убрать игрока',i,'ghost'):''}</div>`).join('')}
    </section></div>`
}

function resultsView(game,readOnly) {
  const {rows,balance}=settlement(game)
  const winner=game.names.find((_,i)=>rank(game,current(game),i)===1)
  return `${heading(readOnly?game.config.name:'Итоги игры',readOnly?button('nav','К истории','back','outline','history'):button('archive','Сохранить итоги','check','primary'))}
    <div class="summary-grid">${vault(game)}
      <section class="panel pad"><div class="level">Победитель вечера</div><h2 class="big">${esc(winner||'Без победителя')}</h2>
        <p class="hint">${readOnly?(game.demo?'Демо · ':'')+day(game.finished):esc(game.config.name)} · Этапов ${game.rounds.length}</p></section></div>
    <section class="panel pad result-table"><div class="row apart"><h2>Выплаты</h2>
      ${readOnly?'':button('distribute','Пересчитать','undo','text small')}</div>
      <p class="hint">${winner?'Доли по местам · '+game.config.shares.join(' / ')+'%':'Оставшиеся игроки делят банк'}${readOnly?'':' · Суммы за место можно изменить вручную'}</p>
      <div class="payout-row labels"><span>Игрок</span><span>Взносы</span><span>За место</span><span>Награды</span><span>К выдаче</span><span>Результат</span></div>
      ${rows.map((row,i)=>`<div class="payout-row">
        <b>${esc(row.name)}</b><span data-label="Взносы">${rub(row.fees)}</span>
        <span data-label="За место">${readOnly?rub(game.prizes[i]):input('','prizes.'+i,game.prizes[i],'number',`aria-label="Приз — ${esc(row.name)}"`)}</span>
        <span data-label="Награды">${rub(row.award)}</span>
        <strong data-label="К выдаче" id="pay${i}">${rub(row.payout)}</strong>
        <b data-label="Итог" class="${row.net>=0?'accent':'negative'}" id="net${i}">${rub(row.net)}</b>
      </div>`).join('')}
      <div id="balance" class="balance ${balance?'negative':'accent'}">${balance?'Осталось распределить '+rub(balance):'Весь банк распределён'}</div>
    </section>
    <section class="panel pad result-table"><div class="row apart"><h2>Дополнительные награды</h2>
      ${readOnly?'':button('award','Добавить','plus','outline small')}</div>
      ${game.awards.length?game.awards.map((a,i)=>`<div class="tile"><span class="grow">${esc(a.name)} · ${esc(game.names[a.player])}</span>${rub(a.amount)}${readOnly?'':ib('delAward','close','Убрать награду',i,'ghost')}</div>`).join(''):'<p class="hint">Нет наград</p>'}</section>
    <section class="panel pad result-table"><h2>Места по этапам</h2>
      ${game.rounds.map((r,j)=>`<div class="section-title"><strong>${esc(game.config.stages[j].title)}</strong><p class="hint">${game.names.map((n,i)=>[rank(game,r,i),n]).sort((a,b)=>(a[0]||999)-(b[0]||999)).map(([p,n])=>`${p??'—'}. ${esc(n)}`).join(' &nbsp; · &nbsp; ')}</p></div>`).join('')}</section>`
}

function render() {
  if(tv){app.innerHTML=tvView();updateClock();return}
  let view
  if(phone&&(!g||g.phase!=='play'))view='<div class="panel empty">Ожидание начала этапа</div>'
  else if(page==='home') view=home()
  else if(page==='history')view=history()
  else if(page==='detail')view=resultsView(result,true)
  else if(page==='editor')view=editorPage()
  else if(page==='templates')view=heading('Конфигурации',button('addTemplate','Создать','plus','primary'))+templateRows()
  else if(page==='choose')view=startChooser()
  else if(page==='setup')view=setupPage(draft)
  else if(!g)view=startChooser()
  else if(g.phase==='setup')view=setupPage(g)
  else if(g.phase==='results')view=resultsView(g,false)
  else view=playView()
  app.innerHTML=shell(view)
  if(page==='game'&&g?.clock){
    $('[data-action=prev]').disabled=g.clock.index===0
    $('[data-action=next]').disabled=g.clock.index===rules(g).levels.length-1
    $('[data-action=toggle]').disabled=!seconds(g.clock)||active(g)===1
    updateClock()
  }
  if(phone&&!connected)$('main').inert=true
}
function playerMenu(i){
  const r=current(g), s=rules(g), p=rank(g,r,i)
  box(esc(g.names[i]),`<dl><dt>Взносы за вечер</dt><dd>${rub(paid(g,i))}</dd><dt>Ребаи на этапе</dt><dd>${r.buys[i]}</dd>
    ${p?`<dt>Место</dt><dd>${p}</dd>`:''}</dl>
    ${!p?`${s.rebuys?button('rebuy','Ребай · '+rub(s.rebuy),'plus','primary wide',i):''}
    ${button('out','Зафиксировать вылет','out','outline wide',i)}`:'<p class="hint">Последнее действие можно отменить в журнале.</p>'}`)
}
function showLog(){
  const log=current(g).actions.slice().reverse()
  box('Действия на этапе',`${log.length?button('undo','Отменить последнее','undo','outline wide'):''}
    <div class="logs">${log.map(x=>`<div class="tile"><b class="grow">${esc(g.names[x.i])}</b>${x.action==='rebuy'?`Ребай · ${rub(rules(g).rebuy)}`:'Вылет'}</div>`).join('')}
    <div class="tile"><span class="grow">Стартовые баи</span>${g.names.length} × ${rub(rules(g).price)}</div></div>`)
}
function awardBox(){
  box('Дополнительная награда',`${input('За что','','Баунти','text','id="awardName"')}
    <label>Получатель<select id="recipient">${g.names.map((n,i)=>`<option value="${i}">${esc(n)}</option>`).join('')}</select></label>
    ${input('Сумма, ₽','',Math.min(500,available(g)),'number','id="awardSum"')}
    <p class="hint">Доступно ${rub(available(g))}. Призы за места пересчитаются автоматически.</p>
    ${button('give','Добавить','plus','wide primary')}`)
}
function addName() {
  const name=$('#newName').value.trim()
  if(!name)return
  if(draft.names.some(n=>n.toLowerCase()===name.toLowerCase()))return toast('Уточните имя, чтобы различать игроков')
  draft.names.push(name)
  draft.bonus.push(0)
  render()
  $('#newName').focus()
}
document.addEventListener('submit',e=>{e.preventDefault();addName()})
document.addEventListener('input',e=>{
  const el=e.target, path=el.dataset.field
  if(!path)return
  let value=el.type==='number'?(el.value===''?-1:Number(el.value)):el.type==='checkbox'?el.checked:el.value
  if(page==='editor'){
    if(path==='shares')value=value.trim().split(/[\s/%,;]+/).map(Number)
    const keys=path.split('.'),last=keys.pop()
    const obj=keys.reduce((o,k)=>o[k],edit.config)
    obj[last]=value
    if(el.type==='checkbox')render()
    return
  }
  const [field,i]=path.split('.'), game=page==='setup'?draft:g
  if(!Number.isSafeInteger(value)||value<0||value>100000000){
    el.setCustomValidity('Укажите целое положительное число или ноль')
    return
  }
  el.setCustomValidity('')
  game[field][i]=value
  if(field==='bonus')$('#stack'+i).textContent=fmt(game.config.stages[game.rounds.length].stack+value)
  if(field==='prizes'){
    const {rows,balance}=settlement(game)
    $('#pay'+i).textContent=rub(rows[i].payout)
    $('#net'+i).textContent=rub(rows[i].net)
    $('#net'+i).className=rows[i].net<0?'negative':'accent'
    $('#balance').className='balance '+(balance?'negative':'accent')
    $('#balance').textContent=balance?'Осталось распределить '+rub(balance):'Весь банк распределён'
  }
  if(game===g)save()
})
function validInputs(){
  const input=$('main input:invalid')
  if(input)input.reportValidity()
  return !input
}

function perform(action,i) {
  if(!owner||!g||g.phase!=='play')return
  if(tick(g)){commit();return toast('Уровень сменился. Проверьте действие.')}
  if(control(g,action,i)){
    const msg=action==='rebuy'?`${g.names[i]} · Ребай +${rub(rules(g).rebuy)}`:action==='out'?`${g.names[i]} · ${active(g)+1} место`:action==='undo'?'Действие отменено':''
    modal.close()
    commit(msg)
  }
}
const controls=['toggle','prev','next','plus','minus','rebuy','out','undo']
document.addEventListener('click',e=>{
  const btn=e.target.closest('button[data-action]')
  if(!btn||btn.disabled)return
  const a=btn.dataset.action, id=btn.dataset.id,i=Number(id)
  if(a==='close'){modal.close();return}
  if(a==='expand'){if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen().catch(()=>toast('Используйте F11'));return}
  if(owner&&!audio&&window.AudioContext)audio=new AudioContext()
  if(a==='player')return playerMenu(i)
  if(a==='log')return showLog()
  if(controls.includes(a))return phone?sendControl(a,i):perform(a,i)
  if(!owner)return
  const s=edit?.config.stages[edit.index]
  switch(a){
    case 'nav': if(page==='editor'&&id!==page)edit=null;go(id);break
    case 'tv': openView('tv');break
    case 'phone': phoneBox();break
    case 'preview':modal.close();openView('phone');break
    case 'sound':db.sound=!db.sound;commit(db.sound?'Звук включён':'Звук выключен');if(db.sound)beep(700);break
    case 'new':
      if(g&&!g.demo)return ask('Игра ещё идёт','Завершите текущую игру, чтобы сохранить её результаты и начать новую.','nav','К игре','game')
      draft=null;go('choose');break
    case 'custom':draft=null;beginEdit({name:'Новая игра',stages:[stage('Основной',true)],shares:[60,40]},'custom');break
    case 'choose':
      if(g&&!g.demo)return ask('Игра ещё идёт','Завершите текущую игру перед запуском следующей.','nav','К игре','game')
      draft=newGame(db.templates[i],[]);go('setup');break
    case 'fill':draft.names=['Александр','Дмитрий','Иван','Пётр'];draft.bonus=[0,0,0,0];render();break
    case 'delName':draft.names.splice(i,1);draft.bonus.splice(i,1);render();break
    case 'editDraft':beginEdit(draft.config,'draft');break
    case 'startStage':{
      const game=page==='setup'?draft:g
      if(game.names.length<2)return toast('Добавьте как минимум двух участников')
      if(!validInputs())return
      if(game!==g&&g&&!g.demo)return toast('Сначала завершите текущую игру')
      g=game;draft=null;startStage(g);control(g,'toggle')
      page='game';commit('Этап начался. Баи учтены.');window.scrollTo(0,0);break
    }
    case 'addTemplate':beginEdit({name:'Новая конфигурация',stages:[stage('Основной',true)],shares:[60,40]},'template');break
    case 'editTemplate':beginEdit(db.templates[i],'template',i);break
    case 'structure':beginEdit(g.config,'live');break
    case 'cancelEdit':go(edit.back);edit=null;break
    case 'saveEdit':commitEditor();break
    case 'addStage':edit.index=edit.config.stages.push(stage())-1;render();break
    case 'removeStage':edit.config.stages.splice(edit.index,1);edit.index=Math.max(0,edit.index-1);render();break
    case 'editStage':edit.index=i;render();break
    case 'addRest':{
      const from=edit.mode==='live'&&edit.index===g.rounds.length-1?g.clock.index+1:1
      const places=s.levels.map((l,j)=>j>=from&&!l.rest&&!s.levels[j-1].rest?
        '<option value="'+j+'">После уровня '+levelNum(s,j-1)+'</option>':'').join('')
      if(!places)return toast('Добавьте следующий уровень для перерыва')
      box('Перерыв','<label>Когда<select id="after">'+places+'</select></label>'+
        input('Длительность, мин','',5,'number','id="restMin"')+button('insertRest','Добавить перерыв','coffee','primary wide'))
      break
    }
    case 'insertRest':{
      const min=Number($('#restMin').value)
      if(!Number.isInteger(min)||min<1||min>99)return toast('Введите от 1 до 99 минут')
      s.levels.splice(Number($('#after').value),0,{min,rest:true})
      modal.close();render();break
    }
    case 'addLevel':{
      const last=s.levels.findLast(l=>!l.rest)
      s.levels.push({min:last?.min||10,sb:last?.bb||25,bb:(last?.bb||25)*2,rest:false});render();break
    }
    case 'removeLevel':s.levels.splice(i,1);render();break
    case 'jump':
      if(g.clock.index!==i)ask('Переключить интервал?',`Таймер начнёт отсчёт с ${rules(g).levels[i].min} минут. Состояние паузы сохранится.`,'setLevel','Перейти',i)
      break
    case 'setLevel':modal.close();moveLevel(g,i);commit();break
    case 'finish': {
      const last=g.rounds.length===g.config.stages.length
      const why=active(g)>1?'Места оставшихся игроков останутся пустыми. ':''
      ask(last?'Завершить игру?':'Завершить этап?',why+(last?'Перейдём к распределению банка.':'Банк сохранится. Далее можно назначить бонусы.'),'finalize',last?'К выплатам':'К следующему этапу')
      break
    }
    case 'finalize':modal.close();finishStage(g);commit();window.scrollTo(0,0);break
    case 'distribute':distribute(g);commit();break
    case 'award':awardBox();break
    case 'give':{
      const name=$('#awardName').value.trim(), amount=Number($('#awardSum').value)
      if(!name||!Number.isSafeInteger(amount)||amount<=0||amount>available(g))return toast('Проверьте название и сумму награды')
      g.awards.push({name,player:Number($('#recipient').value),amount})
      modal.close();distribute(g);commit();break
    }
    case 'delAward':g.awards.splice(i,1);distribute(g);commit();break
    case 'archive':
      if(!validInputs())return
      if(settlement(g).balance!==0)return toast('Сумма выплат должна совпадать с банком')
      g.finished=Date.now();db.history.unshift(g);result=g;g=null;page='detail';commit('Итоги сохранены в истории');window.scrollTo(0,0);break
    case 'detail':result=db.history[i];go('detail');break
    case 'sample':result=moneyDemo();go('detail');break
    case 'resume':modal.close();restoring=false;commit();break
  }
})

const views=new Set()
function openView(mode) {
  const view=window.open('?'+mode,'river-'+mode,mode==='phone'?'popup,width=410,height=820':'')
  if(view)views.add(view)
  else toast('Браузер заблокировал открытие окна')
}
function phoneBox() {
  const info=lan?.links.length?`<p class="hint">Откройте адрес на телефоне в той же сети Wi-Fi. У кого есть ссылка, тот может управлять игрой.</p>
    ${lan.links.map(url=>`<code>${esc(url)}</code>`).join('')}`:
    `<p class="hint">Проверьте мобильное управление в отдельном окне. Для подключения настоящего телефона запустите из папки проекта</p><code>node prototype/server.mjs --lan</code><p class="hint">Откройте адрес ноутбука из терминала. В этом режиме нужен общий Wi-Fi. Игра из файла останется в этом браузере отдельно.</p>`
  box('Пульт на телефоне',`${info}${button('preview','Открыть пульт','mobile','primary wide')}`)
}
function snapshot() {
  return {game:g,revision,sent:Date.now()}
}
function publish(){
  for(const target of views){
    if(target.closed)views.delete(target)
    else target.postMessage(snapshot(),location.protocol==='file:'?'*':location.origin)
  }
}
function readSnapshot(data) {
  if(!data?.sent)return
  lastUpdate=Date.now()
  if(connected&&revision===data.revision)return
  connected=true
  revision=data.revision
  g=data.game
  if(g?.clock?.end) g.clock.end+=lastUpdate-data.sent
  modal.close()
  render()
}
function command(cmd){
  if(!controls.includes(cmd?.action)||cmd.revision!==revision||restoring)return
  perform(cmd.action,cmd.i)
}
window.addEventListener('message',e=>{
  if(e.origin!==location.origin)return
  if(owner&&views.has(e.source))command(e.data)
  else if(!owner&&!remote&&e.source===window.opener)readSnapshot(e.data)
})
async function sendControl(action,i) {
  if(!connected)return
  const data={action,i,revision}
  modal.close()
  if(remote){
    try {
      const response=await fetch('/control',{method:'POST',headers:{'X-Link':location.hash.slice(5)},body:JSON.stringify(data)})
      if(!response.ok)throw Error()
    }catch{toast('Нет подтверждения. Проверьте состояние игры.')}
  } else window.opener?.postMessage(data,location.protocol==='file:'?'*':location.origin)
}
async function sync(){
  try {
    if(remote){
      const res=await fetch('/current',{headers:{'X-Link':location.hash.slice(5)},signal:AbortSignal.timeout(3000)})
      if(res.ok)readSnapshot(await res.json())
    }else if(lan){
      const res=await fetch('/session',{method:'POST',headers:{'X-Link':lan.host},body:JSON.stringify(snapshot()),signal:AbortSignal.timeout(3000)})
      if(res.ok)command(await res.json())
    }
  }catch{}
  setTimeout(sync,450)
}
function beep(frequency) {
  if(!db.sound||!audio)return
  const osc=audio.createOscillator(), gain=audio.createGain()
  osc.frequency.value=frequency
  gain.gain.setValueAtTime(.16,audio.currentTime)
  gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.38)
  osc.connect(gain).connect(audio.destination)
  osc.start();osc.stop(audio.currentTime+.4)
}
let checkpoint=0
function refresh(){
  const now=Date.now()
  if(!owner&&connected&&now-lastUpdate>4500){
    connected=false;modal.close();render()
  }
  if(!owner&&!connected)return
  if(owner&&tick(g,now)){
    beep(960)
    commit()
  }
  if(g?.clock){
    const left=seconds(g.clock)
    if(owner&&g.clock.end&&left===10&&lastSec!==10)beep(520)
    lastSec=left
    updateClock()
  }
  if(owner&&now-checkpoint>1000){
    checkpoint=now
    if(g?.clock?.end)save()
    publish()
  }
}
if(tv)document.body.classList.add('tv')
if(phone)document.body.classList.add('phone')
render()
if(restoring){
  modal.addEventListener('close',()=>{restoring=false},{once:true})
  box('Продолжить игру?',`<p class="hint">${esc(g.config.name)} · ${rub(bank(g))}. ${g.clock?'Таймер на паузе. Проверьте время перед продолжением.':'Сохранён предыдущий этап.'}</p>${button('resume','Вернуться к игре','play','primary wide')}`)
}
if(owner){
  window.addEventListener('pagehide',save)
  if(location.protocol==='http:'&&location.hostname==='127.0.0.1')
    fetch('/link',{headers:{'X-River':'1'}}).then(res=>res.ok?res.json():null).then(data=>{
      if(data?.host){lan=data;sync()}
    }).catch(()=>{})
}
if(remote)sync()
setInterval(refresh,200)
