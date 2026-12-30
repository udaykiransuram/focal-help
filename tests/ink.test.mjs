import test from 'node:test'
import assert from 'node:assert/strict'
import {readInk, fitVideo, extendStroke, drawStroke, updateMarks} from '../src/remote/ink.ts'

const stroke = {action:'draw', id:'abcdef0123456789', tool:'pen', points:[0,5000,10000,8000], final:true}

test('ink packets carry only bounded normalized points and known drawing instructions', () => {
  for (const tool of ['pen','arrow','circle']) {
    const packet = {...stroke,tool}
    const copy = readInk({...packet,unexpected:'ignore'})
    assert.deepEqual(copy,packet)
    assert.notEqual(copy.points,packet.points)
  }
  const clear = {action:'clear'}
  const undo = {action:'undo',id:stroke.id}
  assert.deepEqual(readInk(undo),undo)
  assert.deepEqual(readInk(clear),clear)
  for (const invalid of [
    null, [], 'clear', {}, {action:'undo'}, {...stroke,action:'camera'}, {...stroke,id:'../'},
    {...stroke,tool:'unknown'}, {...stroke,final:1}, {...stroke,tool:'circle',points:[1,2]},
    {...stroke,tool:'arrow',points:[1,2,3,4,5,6]},
    ...[[], [0], [1,2,3], new Array(4), new Array(258).fill(5), [1,-1], [10001,1],
      [NaN,0], [Infinity,3], [.1,0], ['0',5], [null,0]].map(points => ({...stroke,points})),
  ]) assert.equal(readInk(invalid),null)
})

test('video bounds follow contain sizing across portrait, landscape and unloaded video', () => {
  assert.deepEqual(fitVideo(320,320,1920,1080),{width:320,height:180})
  assert.deepEqual(fitVideo(640,320,1080,1920),{width:180,height:320})
  assert.deepEqual(fitVideo(320,320,0,0),{width:0,height:0})
  assert.deepEqual(fitVideo(0,320,640,480),{width:0,height:0})
})

test('pen samples remain bounded through long gestures and captured pointers stay in frame', () => {
  const draft = {...stroke,points:[]}
  extendStroke(draft, -1, .3)
  for (let i=0; i<2000; i++) {
    extendStroke(draft, i/2000, i%2)
    assert.ok(draft.points.length <= 256)
  }
  extendStroke(draft, 1.5, 1.7)
  assert.deepEqual(draft.points.slice(0,2),[0,3000])
  assert.deepEqual(draft.points.slice(-2),[10000,10000])
  assert.deepEqual(readInk(draft),draft)
  assert.ok(JSON.stringify({kind:'ink',mark:{...draft,points:Array(256).fill(10000)}}).length < 4096)
})

test('shapes keep only start and endpoint, and map the same coordinates onto a scaled preview', () => {
  for (const tool of ['circle','arrow']) {
    const draft = {...stroke,tool,points:[]}
    extendStroke(draft,.5,.5)
    extendStroke(draft,.2,.7)
    extendStroke(draft,.75,.5)
    assert.deepEqual(draft.points,[5000,5000,7500,5000])
    for (const width of [200,800]) {
      const calls = []
      const ctx = {
        beginPath(){}, stroke(){}, moveTo(){},
        arc(...p){calls.push(p)}, lineTo(...p){calls.push(p)},
      }
      drawStroke(ctx,draft,width,width/2)
      if (tool === 'circle') assert.deepEqual(calls[0].slice(0,3),[width/2,width/4,width/4])
      else {
        assert.deepEqual(calls[0],[width*.75,width/4])
        assert.equal(calls.length,3)
      }
    }
  }
})

test('peers replace previews, expire abandoned marks and undo by ID rather than local order', () => {
  const other = {...stroke,id:'0123456789abcdef'}
  const preview = {...stroke,final:false}
  let history = updateMarks([],preview,0)
  assert.deepEqual(updateMarks(history,other,2000).map(s => s.id),[other.id])
  history = updateMarks(history,stroke,100)
  assert.equal(history.length,1)
  assert.equal(history[0].final,true)
  assert.deepEqual(updateMarks(history,preview,3000),history)
  history = updateMarks(history,other,5000)
  assert.deepEqual(updateMarks(history,{action:'undo',id:stroke.id},6000).map(m=>m.id),[other.id])
  assert.deepEqual(updateMarks(history,{action:'undo',id:other.id},30100),[])
  assert.deepEqual(updateMarks(history,{action:'clear'},6000),[])
})

test('a long session keeps only the latest 24 drawings', () => {
  let history = []
  for (let i=0; i<100; i++) {
    history = updateMarks(history,{...stroke,id:String(i).padStart(16,'0')},i)
  }
  assert.equal(history.length,24)
  assert.equal(history[0].id,'0000000000000076')
})
