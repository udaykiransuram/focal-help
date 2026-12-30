export type Connection = {
  route:'Direct'|'Relay'|'Unknown'
  quality:'Good'|'Fair'|'Poor'|'Interrupted'|'Unavailable'
  latencyMs?:number
  lossPercent?:number
  usageWarning?:boolean
}

const unavailable:Connection = {route:'Unknown',quality:'Unavailable'}
const interrupted:Connection = {route:'Unknown',quality:'Interrupted'}

// Use the video transport's selected pair. Merely gathering or nominating
// another candidate (such as a TURN fallback) tells us nothing about its use.
function selectedPair(report:RTCStatsReport, transportId?:string) {
  const transports = [...report.values()].filter(s => s.type==='transport' && s.selectedCandidatePairId)
  const transport = transportId ? transports.find(s => s.id===transportId) : (transports.length===1 ? transports[0] : null)
  if (transport) return report.get(transport.selectedCandidatePairId)
  // Some browsers expose the selection on the pair instead of the transport.
  const selected = [...report.values()].filter(s => s.type==='candidate-pair' && s.selected===true)
  if (!transports.length && selected.length===1 &&
    (!transportId || selected[0].transportId===transportId)) return selected[0]
}

function routeFor(report:RTCStatsReport, pair:RTCIceCandidatePairStats):Connection['route'] {
  const types = [pair.localCandidateId,pair.remoteCandidateId].map(id => report.get(id)?.candidateType)
  if (types.includes('relay')) return 'Relay'
  return types.every(t => ['host','srflx','prflx'].includes(t)) ? 'Direct' : 'Unknown'
}

const valid = (n:unknown):n is number => typeof n==='number' && Number.isFinite(n) && n>=0

// Only counters for the previous video sample survive between reads. No
// report, address, candidate or credential leaves the browser's stats reader.
export function connectionReader() {
  let previous:{ssrc:number; packets:number; lost?:number; stalled:number}|undefined
  return (report:RTCStatsReport):Connection => {
    const entries = [...report.values()]
    const video = entries.find(s => s.kind==='video' && (s.type==='inbound-rtp' || s.type==='outbound-rtp'))
    const pair = selectedPair(report,video?.transportId)
    const active = pair?.type==='candidate-pair' && pair.state==='succeeded'
    const route = active ? routeFor(report,pair) : 'Unknown'
    const receiver = video?.type==='inbound-rtp' ? video :
      entries.find(s => s.type==='remote-inbound-rtp' && s.kind==='video' && s.ssrc===video?.ssrc)
    const seconds = active && valid(pair.currentRoundTripTime) ? pair.currentRoundTripTime : receiver?.roundTripTime
    const latencyMs = valid(seconds) ? Math.round(seconds*1000) : undefined

    // The camera sees the receiver's RTCP loss fraction. The controller
    // instead needs deltas, so early packet loss doesn't taint a whole call.
    let loss = receiver?.fractionLost
    const packets = video?.packetsReceived ?? video?.packetsSent
    const lost = video?.packetsLost
    let stalled = 0
    if (previous && previous.ssrc===video?.ssrc && valid(packets)) {
      const received = packets-previous.packets
      if (received===0) stalled=previous.stalled+1
      if (received>=0 && valid(lost) && valid(previous.lost) && lost>=previous.lost) {
        const missed = lost-previous.lost
        if (received+missed>0) loss=missed/(received+missed)
      }
    }
    previous = valid(packets) ? {ssrc:video.ssrc,packets,lost,stalled} : undefined
    const fraction = valid(loss) && loss<=1 ? loss : undefined
    const lossPercent = fraction===undefined ? undefined : Math.round(fraction*1000)/10
    const delay = latencyMs ?? 0
    const quality = stalled>=2 || delay>=350 || (fraction??0)>=.05 ? 'Poor'
      : delay>=150 || (fraction??0)>=.02 ? 'Fair'
      : latencyMs===undefined ? 'Unavailable' : 'Good'
    return {route,quality,latencyMs,lossPercent}
  }
}

// Conservative per-session guard on reported transport bytes. A relayed
// session can include earlier direct traffic. These are not provider meters.
export function watchConnection(pc:RTCPeerConnection, signal:AbortSignal, update:(value:Connection)=>void,
    stopAtLimit:()=>void) {
  if (signal.aborted) return
  const read = connectionReader()
  const offline = () => pc.connectionState==='disconnected' || pc.iceConnectionState==='disconnected'
  let pending = false
  async function poll() {
    if (signal.aborted) return
    if (offline()) return update(interrupted)
    if (pending) return update(unavailable)
    pending=true
    let value:Connection
    let bytes = 0
    try {
      const stats = await pc.getStats()
      value=read(stats)
      if(value.route==='Relay') {
        for (const s of stats.values()) if (s.type==='transport') {
          bytes += (valid(s.bytesSent)?s.bytesSent:0) + (valid(s.bytesReceived)?s.bytesReceived:0)
        }
        if (bytes >= 350_000_000) value.usageWarning=true
      }
    }
    catch { value=unavailable }
    pending=false
    if (!signal.aborted && bytes >= 400_000_000) return stopAtLimit()
    if (!signal.aborted) update(offline() ? interrupted : value)
  }
  const timer=setInterval(poll,3000)
  signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
  void poll()
}
