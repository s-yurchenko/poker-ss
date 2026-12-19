import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { randomBytes } from 'node:crypto'

const files=new Map([['/','text/html'],['/index.html','text/html'],['/app.js','text/javascript'],
  ['/game.js','text/javascript'],['/art.js','text/javascript'],['/style.css','text/css'],['/river.svg','image/svg+xml']])

export function riverServer(addresses = []) {
  const host=randomBytes(24).toString('hex'), key=randomBytes(9).toString('base64url')
  // Only the current game and one pending command are kept in memory.
  let snapshot, lastSeen=0, pending=null
  return createServer(async (req,res)=>{
    const port = req.socket.localPort
    const path=req.url.split('?')[0]
    const auth=req.headers['x-link']
    const local=req.socket.remoteAddress==='127.0.0.1'&&req.headers.host==='127.0.0.1:'+port
    const end=(status,data=null,type='application/json')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'})
      res.end(type==='application/json'?JSON.stringify(data):data)
    }
    try{
      if(req.method==='GET'&&files.has(path)){
        const file=new URL(path==='/'?'index.html':path.slice(1),import.meta.url)
        return end(200,await readFile(file),files.get(path))
      }
      if(local&&path==='/link'&&req.headers['x-river']==='1'){
        const links=addresses.map(ip=>'http://'+ip+':'+port+'/?phone#key='+key)
        return end(200,links.length?{host,links}:null)
      }
      if(!addresses.length)return end(404)
      if(path==='/current'&&auth===key)return Date.now()-lastSeen<3000?end(200,snapshot):end(503)
      const master=local&&path==='/session'&&auth===host
      if(req.method!=='POST'||!(master||path==='/control'&&auth===key))return end(403)
      let body=''
      for await(const chunk of req.setEncoding('utf8')){
        body+=chunk
        if(body.length>(master?1000000:512))return end(413)
      }
      const data=JSON.parse(body)
      if(master){
        snapshot=data
        lastSeen=Date.now()
        const cmd=pending
        pending=null
        return end(200,cmd?.revision===data.revision?cmd:null)
      }
      if(!snapshot||Date.now()-lastSeen>=3000||pending||data.revision!==snapshot.revision)return end(409)
      pending={action:data.action,i:data.i,revision:data.revision}
      end(202)
    }catch{end(400)}
  })
}

if(import.meta.main){
  const lan=process.argv.includes('--lan')
  const port=Number(process.env.PORT || 4173)
  const addresses=lan?Object.values(networkInterfaces()).flat()
    .filter(a=>a.family==='IPv4'&&!a.internal&&!a.address.startsWith('169.254.')).map(a=>a.address):[]
  riverServer(addresses).listen(port,lan?'0.0.0.0':'127.0.0.1',()=>{
    console.log('River · http://127.0.0.1:'+port+'/')
    if(lan)console.log('Для ссылки на телефон откройте «Пульт» на ноутбуке.')
  })
}
