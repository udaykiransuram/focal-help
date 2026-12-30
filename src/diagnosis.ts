import { articles } from './articles.ts'

export type Area = 'connection' | 'image' | 'battery' | 'storage'

export const areas: {
  id: Area
  title: string
  question: string
  options: {label: string, guide: string}[]
}[] = [
  {
    id: 'connection',
    title: 'Phone connection',
    question: 'What happens when you connect your camera?',
    options: [
      {label: 'I’ve never paired my camera', guide: 'pair'},
      {label: 'It used to connect', guide: 'reconnect'},
      {label: 'It connects but photos won’t transfer', guide: 'transfer'},
    ],
  },
  {
    id: 'image',
    title: 'Photo quality',
    question: 'What looks wrong in your photos?',
    options: [
      {label: 'Photos look blurry or out of focus', guide: 'focus'},
      {label: 'Photos are too dark or too bright', guide: 'exposure'},
    ],
  },
  {
    id: 'battery',
    title: 'Battery & power',
    question: 'What’s happening with the battery?',
    options: [
      {label: 'My camera won’t turn on or charge', guide: 'charge'},
      {label: 'The battery runs out quickly', guide: 'power'},
    ],
  },
  {
    id: 'storage',
    title: 'Memory card',
    question: 'What do you need to do with your SD card?',
    options: [
      {label: 'Check a card my camera won’t read', guide: 'card'},
      {label: 'Format a card I’ve already backed up', guide: 'format'},
    ],
  },
]

export function areaForGuide(id: string): Area | undefined {
  return areas.find(area => area.options.some(option => option.guide === id))?.id
}

// Correct whole words only. A partial match like "repair" should never become "pair".
const spellings = new Map(Object.entries({
  camra: 'camera', camara: 'camera', conect: 'connect', connnect: 'connect', conecting: 'connecting',
  conection: 'connection', conected: 'connected', paring: 'pairing', pairng: 'pairing', parring: 'pairing',
  bluetooh: 'bluetooth', bluetoth: 'bluetooth', bluetoot: 'bluetooth', tranfer: 'transfer',
  trasnfer: 'transfer', transfering: 'transferring', downlod: 'download', downlaod: 'download',
  batery: 'battery', battary: 'battery', batterry: 'battery', battrey: 'battery', battries: 'batteries',
  battry: 'battery', batttery: 'battery', battrery: 'battery', focous: 'focus', focu: 'focus',
  charing: 'charging', chargng: 'charging', chaging: 'charging', chagre: 'charge', charg: 'charge',
  blury: 'blurry', blurr: 'blur', blurrry: 'blurry', focuss: 'focus', foucs: 'focus', focas: 'focus',
  foccus: 'focus', memroy: 'memory', crad: 'card', formating: 'formatting', sdcard: 'sd card',
  pics: 'photos', pic: 'photo', recognise: 'recognize', recognising: 'recognizing', recognised: 'recognized',
}))

function normalize(query: string) {
  return query.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/\bwi fi\b/g, 'wifi').replace(/\bblue tooth\b/g, 'bluetooth')
    .replace(/\bauto focus\b/g, 'autofocus').replace(/\bset up\b/g, 'setup')
    .replace(/\b(unable to|wont|cant|cannot|doesnt|dont|isnt|arent|couldnt|didnt)\b/g, 'not')
    .replace(/[a-z]+/g, word => spellings.get(word) ?? word)
}

// These requests share words with the guides but the help center has no answer for them.
const unrelated = [
  /\b(credit|debit|bank|payment|gift|business|playing|sim|graphics|loyalty|prepaid|id|greeting) cards?\b/,
  /\b(refunds?|warranty|warranties|billing|invoice|payment|money|price|discount|shipping|order status)\b/,
  /\b(password|sign in|log in|login|account|subscription|phone number|customer (service|care|support)|contact support)\b/,
  /\b(return policy|return (my|the|this|a) camera|serial number|in the box|firmware)\b/,
  /\b(laptop|computer|printer|headphones|earbuds|airpods|speakers?)\b/,
  /\b(download|install|update) (the )?(focal )?app\b/,
]

type Query = {text: string, area?: Area, guide?: string}

// Search and guided troubleshooting use the same evidence. A guide hint adjusts ranking only.
export function analyzeQuery(query: string): Query | undefined {
  const text = normalize(query)
  if (!text || unrelated.some(pattern => pattern.test(text))) return

  const photo = /\b(photos?|pictures?|shots?|images?)\b/.test(text)
  const phone = /\b(phone|iphone|smartphone|android|mobile|app)\b/.test(text)
  const files = photo || /\b(files?|album)\b/.test(text)
  // Recovery takes priority over formatting and transfer keywords, even if the
  // visitor never names an SD card. The assistant uses this same classification.
  const recovery = /\b(recover(y|ing)?|restor(e|ing)|undelete|deleted|erased|gone|lost|missing|disappeared|overwritten)\b/.test(text)
  const storage = /\b(sd|sdhc|sdxc|cards?|storage|format(ted|ting)?)\b/.test(text)
  if (recovery && (storage || files && !/\b(connection|bluetooth|wifi|pairing)\b/.test(text))) {
    return {text, area: 'storage', guide: 'card'}
  }
  if (/\b(no internet|without internet|internet unavailable)\b/.test(text) ||
    /^(not |failed to )?(transfer|sync|download)( failed| not working)?$/.test(text) ||
    files && /\bnot (loading|appearing)\b/.test(text) && !/\bcards?\b/.test(text)) {
    return {text, area: 'connection', guide: 'transfer'}
  }
  const moving = /\b(sync(ing|s)?|transfer(ring|s)?|send(ing)?|copy(ing)?|import(ing)?|download(ing)?|mov(e|ing)|shar(e|ing))\b/
  if ((phone || files) && moving.test(text) ||
    files && /\b(to|onto|on) (my |the )?(phone|iphone|android)\b/.test(text) ||
    /^(file )?(transfers?|downloads?|sync|import)$/.test(text)) {
    return {text, area: 'connection', guide: 'transfer'}
  }
  if (/\b(remote|selfie|film recipes?)\b/.test(text)) return {text}

  const card = /\b(sd|sdhc|sdxc|memory cards?|write protect(ed)?|storage|v30)\b/.test(text)
  const cardSymptom = /\b(read(ing)?|recogniz(e|ing|ed)|detect(ed)?|see|write|unlock|lock(ed)?|full|compatible|[0-9]+ ?gb)\b/.test(text)
  const format = /\b(format(ting)?|erase|initialize)\b/.test(text)
  const fault = /\b(errors?|fail(s|ed|ing|ure)?|unreadable|unrecogniz(ed|able)|damaged|corrupt(ed|ion)?|(un)?formatted|recover(y|ing)?|lost|missing|deleted)\b/.test(text)
  const shortFormat = /^format(ting)?( errors?| (has )?failed| failure| not working)?$/.test(text)
  if (card || shortFormat || /\bcards?\b/.test(text) && (cardSymptom || format || fault)) {
    // A format prompt or failure is a card problem. Lead with the recovery warning, never erase instructions.
    const prompt = /\b(ask(s|ed|ing)?|say(s|ing)?|said|tells?|told|wants?|prompt(s|ed|ing)?|warnings?|messages?|requests?|require[sd]?|needs|must)\b/.test(text)
    const erase = format && !fault && !prompt && !/\b(not|without|avoid|havent|no backup|lose|losing)\b/.test(text)
    return {text, area: 'storage', guide: erase ? 'format' : /^sd cards?$/.test(text) ? undefined : 'card'}
  }
  if (/\bcards?\b/.test(text)) return {text, guide: 'card'}

  if (/\b(drain(s|ing)?|battery life|dies? (so |too )?(fast|quickly)|last longer|auto (power )?off)\b/.test(text) ||
    /\b(battery|power|charge)\b/.test(text) && /\b(runs? out|short|few|long|fast|quickly|drops?)\b/.test(text)) {
    return {text, area: 'battery', guide: 'power'}
  }
  if (/\b(charg(e[rsd]?|ing)|usb ?c|power button|dead battery|amber (lamp|light)|blinking (lamp|light))\b/.test(text) ||
    /\bnot (turn(ing)? on|switch on|power(ing)? (up|on)|start)\b/.test(text) ||
    /\bcamera (is )?(dead|unresponsive)\b/.test(text)) {
    return {text, area: 'battery', guide: 'charge'}
  }
  if (/\b(batter(y|ies)|power)\b/.test(text)) return {text, area: 'battery'}

  if (/\b(blur(ry|red)?|fuzzy|(?:auto)?focus(s?ing)?|camera shake|af [cs])\b/.test(text) ||
    photo && /\b(soft|sharp|streaks?|shaky|smeared)\b/.test(text)) {
    return {text, area: 'image', guide: 'focus'}
  }
  if (/\b(exposure|(over|under) ?exposed|too (dark|bright)|washed out|blown out)\b/.test(text) ||
    photo && /\b(dark|bright|dim|black)\b/.test(text)) {
    return {text, area: 'image', guide: 'exposure'}
  }
  if (/\bphoto quality\b/.test(text)) return {text, area: 'image'}

  const connection = /\b(pair(ing|ed)?|(re|dis)?connect(s|ion|ing|ed)?|bluetooth|wifi)\b/.test(text)
  const missing = /\b(find|see|detect|recognize|offline|discover|show(ing)? up|appear(ing)?|missing|disappeared)\b/.test(text)
  if (connection || phone && missing || /\bcamera (is )?(offline|not (showing up|found|detected))\b/.test(text)) {
    const first = /\b(never|first time|new pairing)\b/.test(text)
    const failed = /\b(not|fail(ed|s|ing)?|trouble|lost|stopped|used to|before|again|keeps|dropped|reconnect(ing)?|disconnect(s|ed|ing)?)\b/.test(text)
    return {text, area: 'connection', guide: !first && (failed || missing) ? 'reconnect' : 'pair'}
  }
  return {text, area: text === 'connectivity' ? 'connection' : undefined}
}

export function matchArea(query: string): Area | undefined {
  return analyzeQuery(query)?.area
}

// The extra check comes from a specific guide. Keep the article ID with the text for citations.
const extraChecks: Record<string, {text: string, guide: string}> = {
  pair: {
    text: 'If you use two phones, turn off Bluetooth on the other one. Then compare the codes on the camera and phone again.',
    guide: 'reconnect',
  },
  transfer: {
    text: 'Try downloading one photo at 2 MP. It makes a smaller copy and keeps the original on the camera.',
    guide: 'transfer',
  },
  exposure: {
    text: 'The camera remembers exposure compensation even after you switch it off. Return the dial to 0 and take another test shot.',
    guide: 'exposure',
  },
  card: {
    text: 'If you need to recover photos, stop using the card. Try a different unlocked card. Formatting permanently erases every file.',
    guide: 'card',
  },
}

export function alternativeFor(id: string): {text: string, guide: string} | undefined {
  if (!areaForGuide(id)) return
  const article = articles.find(item => item.id === id)
  if (!article) return
  return extraChecks[id] ?? {text: article.note, guide: id}
}
