import {expect, type Page} from '@playwright/test'

// Run inside an isolated test browser. Only discard the first create or
// its successful response. All other requests use the browser's normal
// fetch implementation, including origin checks and cancellation.
type Counts = {ice:number,creates:number,checked:boolean,interrupted:boolean}
export async function interruptInvitation(page:Page, loseResponse:boolean) {
  await page.addInitScript(afterCommit=>{
    const counts:Counts = {ice:0,creates:0,checked:false,interrupted:false}
    Object.assign(window,{invitationCounts:counts})
    const original=window.fetch.bind(window)
    window.fetch=async(input,init)=>{
      if(input==='/api/remote' && typeof init?.body==='string') {
        const op=JSON.parse(init.body).op
        if(op==='ice') counts.ice++
        if(op==='poll' && counts.creates===1) counts.checked=true
        if(op==='create' && ++counts.creates===1) {
          if(afterCommit) {
            const res=await original(input,init)
            if(!res.ok) return res
            await res.arrayBuffer()
          }
          counts.interrupted=true
          throw new TypeError('Simulated network interruption')
        }
      }
      return original(input,init)
    }
  },loseResponse)
}

export async function verifyRecovery(page:Page, lostResponse:boolean) {
  const counts=await page.evaluate(()=>
    (window as Window & {invitationCounts?:Counts}).invitationCounts)
  expect(counts).toEqual({ice:1,creates:lostResponse?1:2,checked:true,interrupted:true})
  console.log('Recovered lost invitation',lostResponse?'response':'request')
}
