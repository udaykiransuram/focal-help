// Limit only the outgoing WebRTC preview. This is a browser encoding hint,
// not a byte quota. Captures use the unmodified local video track.
async function limitPreview(sender:RTCRtpSender) {
  for (const includeFrameRate of [true,false]) {
    try {
      const params=sender.getParameters()
      if (!params.encodings?.length) return
      let changed=false
      const rate=Math.floor(1_200_000/params.encodings.length)
      for (const encoding of params.encodings) {
        if (encoding.maxBitrate===undefined || encoding.maxBitrate>rate) {
          encoding.maxBitrate=rate
          changed=true
        }
        if (includeFrameRate && (encoding.maxFramerate===undefined || encoding.maxFramerate>24)) {
          encoding.maxFramerate=24
          changed=true
        }
      }
      if (changed) await sender.setParameters(params)
      return
    } catch { /* Some mobile browsers accept only a bitrate limit. */ }
  }
}

export async function replacePreview(sender:RTCRtpSender, track:MediaStreamTrack|null, signal:AbortSignal) {
  if (signal.aborted) return
  if (track) await limitPreview(sender)
  if (signal.aborted) return
  await sender.replaceTrack(track)
  // Some engines expose encodings only once a track exists, or reset them
  // on a camera switch. Recheck and write only if needed.
  if (track && !signal.aborted) await limitPreview(sender)
}
