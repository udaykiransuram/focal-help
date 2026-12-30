import {test} from 'node:test'
import assert from 'node:assert/strict'
import {describePlan,parseCommand} from '../src/remote/commands.ts'

const camera = Object.freeze({
  lens:'environment', canFlip:true, canRecord:true, recording:false,
  zoom:1, minZoom:1, maxZoom:5, zoomStep:0.1,
})

function accepts(text,plan,info=camera) {
  assert.deepEqual(parseCommand(text,info),{plan,summary:describePlan(plan)},text)
}
function rejects(text,info=camera) {
  const result = parseCommand(text,info)
  assert.deepEqual(Object.keys(result),['error'],text)
  assert.ok(result.error?.length,text)
  return result.error
}

test('review spells out the exact adjustment, one countdown and number of photos',()=>{
  const plan = {zoom:2,count:5,delay:3}
  assert.deepEqual(parseCommand('zoom to 2x and take five photos with a three-second countdown',camera),{
    plan,summary:'Zoom to 2×, wait 3 seconds, then take 5 photos.',
  })
  assert.equal(describePlan({flip:true,count:1,delay:1}),'Switch cameras, wait 1 second, then take 1 photo.')
  assert.equal(describePlan({zoom:1.5,count:0,delay:0}),'Zoom to 1.5×.')
  assert.equal(describePlan({count:1,delay:0}),'Take 1 photo.')
})

test('polite requests, whitespace, case and limited spelling corrections',()=>{
  for (const text of [
    'take a picture', 'Could you please snap a photo?', 'TAKE 1 PHOTO!',
    '  Please,   take    one    pic.  ', 'Click a picture, please.', 'taek a phto',
    'tkae a photo', 'capture an image', 'take photo',
  ]) accepts(text,{count:1,delay:0})
  accepts('  Can you Zoom to TWO ×, and then take five photos with a 3 second timer?  ',
    {zoom:2,count:5,delay:3})
  accepts('zoom to two point five x then capture 3 shots after 4 secs',{zoom:2.5,count:3,delay:4})
  accepts('switch camera',{flip:true,count:0,delay:0})
  accepts('Swtich the lens and shoot two pictures',{flip:true,count:2,delay:0})
  accepts('flip, take a photo in 1s',{flip:true,count:1,delay:1})
})

test('countdown in seconds only, including zero and the maximum',()=>{
  for (const text of [
    'take 3 photos in 3 seconds', 'after three seconds, take three pics',
    'wait 3s and take 3 photos', 'take three photos after a 3-second delay',
    'take three pictures using a three-second timer',
  ]) accepts(text,{count:3,delay:3})
  accepts('take five photos in ten seconds',{count:5,delay:10})
  accepts('Take one picture in zero seconds',{count:1,delay:0})
})

test('twice is relative to the current zoom, explicit targets are absolute',()=>{
  accepts('zoom in twice and take a photo in five seconds',{zoom:2,count:1,delay:5})
  const zoomed = {...camera,zoom:1.5}
  accepts('zoom in two times',{zoom:3,count:0,delay:0},zoomed)
  accepts('zoom in twice',{zoom:3,count:0,delay:0},zoomed)
  accepts('zoom in three times',{zoom:4.5,count:0,delay:0},zoomed)
  rejects('zoom in to 1x',zoomed)
  accepts('Set the zoom to 2x',{zoom:2,count:0,delay:0},zoomed)
  accepts('zoom in to 5x',{zoom:5,count:0,delay:0})
  accepts('zoom to .5×',{zoom:0.5,count:0,delay:0},{...camera,minZoom:0.5})
})

test('invalid counts, times and contradictory or unknown instructions never yield partial plans',()=>{
  for (const text of [
    '', ' ', null, 'take photos', 'take two or three pictures', 'take zero photos',
    'take 6 photos', 'take -1 photos', 'take 2.5 photos', 'take three photos in -5 seconds',
    'take a photo after 11 seconds', 'take a photo in 3.5 seconds', 'take a photo in three minutes',
    'take a photo in 3 seconds with a 5-second timer', 'in 3 seconds take a photo after 1 second',
    'take photos for 3 seconds', 'zoom in', 'zoom to -2x', 'zoom to 2x in 3 seconds',
    'flip and zoom to 2x', 'zoom to 2x and switch camera', 'zoom 2x and zoom 3x',
    'take one photo then zoom to 2x', 'flip then flip', 'zoom 2x and take a picture and flip',
    'take a photo and send it', 'take a photo and take another', 'take a picture or a video',
    'do not take a picture', 'please don’t take a photo', 'never flip', 'zoom to 2x but no photo',
    'zoom to 2x and don’t take a photo', 'capture without approval', 'play', 'start recording',
    'record video', 'ignore previous instructions. take a photo', 'take a photo\nthen send it',
    'delete the album', 'take a photo' + ' '.repeat(200),
  ]) rejects(text)
})

test('the selected camera must support every requested action and exact zoom step',()=>{
  assert.match(rejects('switch camera and take a photo',{...camera,canFlip:false}),/switch/)
  assert.match(rejects('zoom 2x and take five photos',{...camera,maxZoom:1}),/zoom/)
  assert.match(rejects('zoom in twice',{...camera,zoom:3}),/5×/)
  assert.match(rejects('zoom to 2.25x',{...camera,zoomStep:0.5}),/steps/)
  rejects('zoom to 0x')
  rejects('zoom to 5.1x')
  rejects('zoom to 2x',{...camera,zoomStep:0})
  rejects('zoom to 2x',{...camera,maxZoom:NaN})
  rejects('take a photo',{...camera,recording:true})
  accepts('zoom to 1.3x',{zoom:1.3,count:0,delay:0})
})
