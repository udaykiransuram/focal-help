import {useCallback, useLayoutEffect, useRef, useState} from 'react'

// Keep the video mounted. Calling fullscreen on the video itself would replace
// the shared controls with a platform player on some phones.
export function useViewfinder(available:boolean) {
  const screen=useRef<HTMLDivElement>(null)
  const toggle=useRef<HTMLButtonElement>(null)
  const [open,setOpen]=useState(false)
  const [fill,setFill]=useState(false)
  const expanded=open && available
  const wanted=useRef(false)
  const exit=useCallback(()=>{
    wanted.current=false
    setFill(false)
    setOpen(false)
  },[])

  function enter() {
    const el=screen.current
    if(!el || !available) return
    wanted.current=true
    setOpen(true)
    // The fixed layout is also the fallback when fullscreen is unavailable,
    // refused by the browser, or restricted by an embedding page.
    if(document.fullscreenEnabled && el.requestFullscreen) {
      try {
        void el.requestFullscreen().then(()=>{
          if(!wanted.current && document.fullscreenElement===el)
            void document.exitFullscreen().catch(()=>{})
        }).catch(()=>{})
      } catch { /* Stay in the viewport. */ }
    }
  }

  useLayoutEffect(()=>{
    if(!available) exit()
  },[available,exit])

  // Magnify the preview, focus surface, grid and ink together. Only the
  // display changes, the camera's video track and saved files stay intact.
  useLayoutEffect(()=>{
    const el=screen.current
    const video=el?.querySelector('video')
    if(!el || !video || !expanded || !fill) return
    const fit=()=>{
      const x=el.clientWidth/video.videoWidth, y=el.clientHeight/video.videoHeight
      const scale=Math.max(x,y)/Math.min(x,y)
      el.style.setProperty('--rc-fill',String(Number.isFinite(scale)?scale:1))
    }
    fit()
    const observer=new ResizeObserver(fit)
    observer.observe(el)
    video.addEventListener('resize',fit)
    return ()=>{
      observer.disconnect()
      video.removeEventListener('resize',fit)
      el.style.removeProperty('--rc-fill')
    }
  },[expanded,fill])

  useLayoutEffect(()=>{
    const el=screen.current
    if(!el || !expanded) return
    const trigger=toggle.current
    const outside:HTMLElement[]=[]
    let node:HTMLElement=el
    while(node.parentElement && node!==document.body) {
      for(const item of node.parentElement.children) {
        if(item instanceof HTMLElement && item!==node && !item.inert && item.tagName!=='DIALOG') {
          outside.push(item)
          item.inert=true
        }
      }
      node=node.parentElement
    }
    function changed() {
      if(document.fullscreenElement!==el) exit()
    }
    function escape(e:KeyboardEvent) {
      if(e.key==='Escape' && !e.defaultPrevented) {
        e.preventDefault()
        exit()
      }
    }
    document.addEventListener('fullscreenchange',changed)
    document.addEventListener('keydown',escape)
    document.documentElement.classList.add('rc-immersive')
    trigger?.focus({preventScroll:true})
    return ()=>{
      document.removeEventListener('fullscreenchange',changed)
      document.removeEventListener('keydown',escape)
      document.documentElement.classList.remove('rc-immersive')
      for(const item of outside) item.inert=false
      wanted.current=false
      if(document.fullscreenElement===el) void document.exitFullscreen().catch(()=>{})
      if(trigger?.isConnected) trigger.focus({preventScroll:true})
    }
  },[expanded,exit])
  return {screen,toggle,expanded,enter,exit,fill,setFill}
}
