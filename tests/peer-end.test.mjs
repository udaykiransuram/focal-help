import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Peer} from '../src/remote/peer.ts'

function cameraPeer(t) {
  const sent = []
  const channel = {
    label:'focal-remote-v1', readyState:'open', bufferedAmount:0,
    send(data) { sent.push(JSON.parse(data)) },
    close: t.mock.fn(() => {
      channel.readyState = 'closed'
      channel.onclose()
    }),
  }
  const closed = t.mock.fn()
  class Connection {
    addTransceiver() { return {sender:{}} }
    createDataChannel() { return channel }
    close() {
      closed()
      this.connectionState = 'closed'
      this.onconnectionstatechange()
    }
  }
  for (const [name,value] of Object.entries({location:{hostname:'localhost'}, RTCPeerConnection:Connection})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(() => previous ? Object.defineProperty(globalThis,name,previous) : Reflect.deleteProperty(globalThis,name))
  }
  // Session cleanup calls close again when the peer reports a disconnect.
  const ended = t.mock.fn(() => peer.close())
  const peer = new Peer(null,{ended})
  return {peer,channel,sent,closed,ended}
}

test('a remote end closes immediately without echoing to the departing controller', t => {
  const {channel,sent,closed,ended} = cameraPeer(t)
  // WebKit can still report "open" after the other side has stopped receiving.
  channel.onmessage({data:'{"kind":"end"}'})
  assert.deepEqual(sent,[])
  assert.equal(channel.close.mock.callCount(),1)
  assert.equal(closed.mock.callCount(),1)
  assert.equal(ended.mock.callCount(),1)
})

test('the owner still sends exactly one end when closing locally', t => {
  const {peer,channel,sent,closed,ended} = cameraPeer(t)
  peer.close()
  peer.close()
  assert.deepEqual(sent,[{kind:'end'}])
  assert.equal(channel.close.mock.callCount(),1)
  assert.equal(closed.mock.callCount(),1)
  assert.equal(ended.mock.callCount(),0)
})
