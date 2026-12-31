import { randomUUID, createHash } from 'node:crypto'
import { check } from '@local/contracts'
import { openMysql, readTableMetas } from './connector.js'
import { mongoClient } from './mongo.js'
import { parseTableRef } from './catalog.js'
import { mysqlGeneration } from './knowledge-generation.js'
import { knowledgeRead } from './knowledge.js'

const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const now = () => new Date().toISOString()
const quote = name => {
  check(/^\w+$/.test(name), 'unsupported identifier')
  return '`'+name+'`'
}

// One handle per participating source and measurement. Never expose a connection to a model.
export async function openObservation(registry, id, {tables, signal}, drivers = {openMysql, mongoClient, readTableMetas}) {
  signal.throwIfAborted()
  const cfg = registry.connectionFor(id)
  check(cfg && ['mysql','mongodb'].includes(cfg.type) && tables.length, 'invalid observation')
  const refs = new Map(tables.map(name => {
    const r = parseTableRef(name, cfg.type, cfg.database)
    check(name === r.database+'.'+r.table && /^\w+\.\w+$/.test(name), 'invalid observation scope')
    if(cfg.scope?.tables) check(cfg.scope.tables.some(t=>{
      const x = parseTableRef(t,cfg.type,cfg.database)
      return x.database === r.database && x.table === r.table
    }), 'outside table grant')
    if(cfg.scope?.schemas) check(cfg.scope.schemas.includes(r.database),'outside schema grant')
    if(cfg.type==='mongodb') check(r.database===cfg.database,'wrong database')
    return [name,r]
  }))
  const receipt = {id:randomUUID(),started:now()}
  let closed = false
  const ref = name => {
    signal.throwIfAborted()
    check(!closed && refs.has(name),'outside observation')
    return refs.get(name)
  }
  if(cfg.type==='mysql'){
    const db=await drivers.openMysql(cfg)
    const close=()=>{
      if(closed) return
      closed=true
      signal.removeEventListener('abort',close)
      db.destroy()
    }
    signal.addEventListener('abort',close,{once:true})
    try {
      signal.throwIfAborted()
      await db.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      await db.query('SET SESSION MAX_EXECUTION_TIME = 60000')
      await db.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY')
      receipt.at=now()
      receipt.mode='mysql-snapshot'
      const from = name=>{
        const r=ref(name)
        return quote(r.database)+'.'+quote(r.table)
      }
      const metas=new Map()
      for(const name of refs.keys()) await db.query('SELECT 1 FROM '+from(name)+' LIMIT 0')
      const definitions=await drivers.readTableMetas({...cfg,cutConnection:db},[...refs.keys()])
      for(const [name,r] of refs){
        const [[row]]=await db.query('SELECT ENGINE,CREATE_TIME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=?',[r.database,r.table])
        check(row,'table missing')
        if(row.ENGINE!=='InnoDB') receipt.mode='window'
        const meta=definitions.find(m=>m.tableKey===name)
        check(meta?.columns?.length,'missing table definition')
        metas.set(name,{...meta,generation:mysqlGeneration(name,row,meta)})
      }
      const read=req=>{
        ref(req.table)
        check(['count','presence','domain','rows','keyStats','equation'].includes(req.op),'unsupported operation')
        if(req.right)ref(req.right.table)
        return knowledgeRead({connectionFor:()=>cfg},id,{...req,allowed:[...refs.keys()]},db)
      }
      return {
        receipt,close,read,
        metadata(name){ref(name);return metas.get(name)},
        scan(name, fields){
          check(fields?.length,'missing projection')
          return db.connection.query('SELECT '+[...new Set(fields)].map(quote).join(',')+' FROM '+from(name)).stream({highWaterMark:64})
        }
      }
    } catch(e){close();throw e}
  }
  const client=drivers.mongoClient(cfg)
  let session
  const close=async()=>{
    if(closed)return
    closed=true
    try {await session?.endSession()} finally {await client.close()}
  }
  try{
    await client.connect()
    signal.throwIfAborted()
    const db=client.db(cfg.database)
    const hello=await db.command({hello:1},{signal}).catch(error=>{
      if(error.code!==59) throw error
      return db.command({isMaster:1},{signal})
    })
    if(hello.maxWireVersion>=13 && (hello.setName || hello.msg==='isdbgrid')) session=client.startSession({snapshot:true})
    receipt.mode=session?'mongo-snapshot':'window'
    const describe=async name=>{
      const {table}=ref(name)
      const [info]=await db.listCollections({name:table},{signal}).toArray()
      check(info?.type==='collection','missing collection')
      const indexes=(await db.collection(table).indexes({signal})).map(i=>({name:i.name,columns:Object.keys(i.key),unique:!!i.unique}))
      return {generation:hash(info),indexes,columns:[],primaryKey:['_id'],validatorPresent:!!info.options?.validator,validator:info.options?.validator?.$jsonSchema?.required??[]}
    }
    const metas=new Map()
    for(const name of refs.keys())metas.set(name,await describe(name))
    return {
      receipt,close,
      metadata(name){ref(name);return metas.get(name)},
      async *scan(name,fields){
        const {table}=ref(name)
        // Keep the original array structure including empty elements.
        const roots=[...new Set(fields?.map(k=>k.split('.')[0]))]
        check(roots.every(k=>k && !k.startsWith('$')),'unsupported projection')
        const projection=roots.length?Object.fromEntries([['_id',0],...roots.map(k=>[k,1])]):undefined
        const cursor=db.collection(table).find({},{projection,session,signal,promoteLongs:false,maxTimeMS:120000})
        receipt.at??=now()
        try {
          for await(const doc of cursor)yield doc
          if(session){
            check(session.snapshotTime,'MongoDB snapshot not confirmed')
            receipt.position=String(session.snapshotTime)
          }
        } finally {await cursor.close()}
      },
      async verify(){
        for(const [name,meta] of metas)check(hash(await describe(name))===hash(meta),'集合或索引已变更')
      }
    }
  }catch(e){await close();throw e}
}
