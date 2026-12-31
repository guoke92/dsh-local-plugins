import { check } from '@local/contracts'
import { now } from './database.js'
import { readCut } from './cut-reader.js'

// Reserve all endpoints atomically. Each operation owns its handles, including
// when parallel tools are working on different versions of the same asset.
export function measureOnce(job, sides, open, valid, operation) {
  const groups = new Map()
  for (const {b,e} of sides) {
    if (!groups.has(b.id)) groups.set(b.id,{b,tables:new Set()})
    groups.get(b.id).tables.add(e.asset)
  }
  return job.schedule(['scan',...sides.map(x=>'db:'+x.b.datasourceId)], async()=>{
    const handles = new Map()
    const boundaries = []
    try {
      for (const {b,tables} of groups.values()) {
        job.signal.throwIfAborted()
        check(await valid(b),'read denied')
        const handle = await open(b.datasourceId,{tables:[...tables],signal:job.signal})
        handles.set(b.id,handle)
      }
      for(const side of sides) {
        const handle=handles.get(side.b.id)
        side.aggregate=!!handle.read
        side.read=async req=>{
          job.signal.throwIfAborted()
          check(req.table===side.e.asset && await valid(side.b),'read denied')
          check(job.reads < job.budget.reads,'read budget exceeded')
          job.reads++
          return readCut(handle,req,job.signal)
        }
      }
      const data=await operation()
      for(const [owner,handle] of handles){
        await handle.verify?.()
        check(await valid(groups.get(owner).b),'read expired')
        boundaries.push({...handle.receipt,owner,ended:now()})
      }
      job.signal.throwIfAborted()
      data.snapshot = boundaries.length>1?'independent':boundaries[0].mode==='window'?'window':'fixed'
      return {data,boundaries}
    } finally {
      const results=await Promise.allSettled([...handles.values()].map(async h=>h.close()))
      const failed=results.find(x=>x.status==='rejected')
      if(failed)throw failed.reason
    }
  })
}
