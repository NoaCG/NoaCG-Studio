// Runs one paid layered-SVG generation and records it. A person starts it by hand; nothing in the product calls it.
// node scripts/ai-svg-generate-spike.mjs <case> --out <dir> [--image picture.png] [--cap 4]
// The spending record lives in <dir>/ledger.json, and a call that could pass the cap is refused.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const [name, ...rest] = process.argv.slice(2)
const option = (flag, fallback) => (rest.includes(flag) ? rest[rest.indexOf(flag) + 1] : fallback)
const cases = JSON.parse(readFileSync(new URL('../benchmarks/ai-svg/cases.json', import.meta.url), 'utf8'))
const dir = option('--out')
const cap = Number(option('--cap', '4'))
if (!cases[name] || !dir || !(cap > 0)) {
  console.error(`usage: <${Object.keys(cases).join('|')}> --out <dir> [--image file.png] [--cap usd]`)
  process.exit(2)
}

// USD per token, read from Google's price page on 2026-12-22.
const PRICE = { input: 1.5e-6, text: 7.5e-6, image: 30e-6 }
const MAX_OUTPUT_TOKENS = 32768
const reserve = MAX_OUTPUT_TOKENS * PRICE.image + 5000 * PRICE.input

mkdirSync(dir, { recursive: true })
const ledgerFile = path.join(dir, 'ledger.json')
const ledger = existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, 'utf8')) : []
const spent = ledger.reduce((sum, call) => sum + call.usd, 0)
if (spent + reserve > cap) {
  console.error(`stopped: $${spent.toFixed(2)} spent, the next call could cost $${reserve.toFixed(2)}, the cap is $${cap}`)
  process.exit(3)
}

const id = `${name}-${String(ledger.length + 1).padStart(2, '0')}`
const parts = [{ text: cases[name] }]
const image = option('--image')
if (image) parts.push({ inlineData: { mimeType: 'image/png', data: readFileSync(image).toString('base64') } })
const request = {
  contents: [{ role: 'user', parts }],
  generationConfig: {
    responseModalities: ['TEXT', 'IMAGE'],
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    imageConfig: { task: 'SVG_LAYERING', aspectRatio: '16:9', imageSize: '2K' },
  },
}
const requestFile = path.join(dir, `${id}.request.json`)
const responseFile = path.join(dir, `${id}.response.json`)
writeFileSync(requestFile, JSON.stringify(request))

// The full reserve is recorded before the call, so a crash or a lost connection still counts as spent.
const entry = { id, usd: reserve, state: 'unknown' }
ledger.push(entry)
const save = () => writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2))
save()

const started = Date.now()
// The key is added to the request by the network layer, so the header holds a placeholder.
const status = execFileSync('curl', [
  '-sS', '--max-time', '900', '-o', responseFile, '-w', '%{http_code}',
  '-H', 'content-type: application/json', '-H', 'x-goog-api-key: placeholder', '-d', `@${requestFile}`,
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent',
], { encoding: 'utf8' })
entry.seconds = Math.round((Date.now() - started) / 1000)
entry.status = Number(status)

const response = JSON.parse(readFileSync(responseFile, 'utf8'))
if (entry.status !== 200) {
  // A refused request (4xx) is not billed. A server error may be, so it keeps the reserve.
  if (entry.status >= 400 && entry.status < 500) entry.usd = 0
  entry.state = 'refused'
  entry.message = String(response.error?.message ?? '').slice(0, 300)
} else {
  const usage = response.usageMetadata
  if (usage) {
    const output = usage.candidatesTokenCount ?? 0
    const images = (usage.candidatesTokensDetails ?? []).find((part) => part.modality === 'IMAGE')
    // Without a breakdown, all output is counted at the image price, which can only overstate the cost.
    const imageTokens = usage.candidatesTokensDetails ? (images?.tokenCount ?? 0) : output
    entry.usd = (usage.promptTokenCount ?? 0) * PRICE.input
      + (output - imageTokens + (usage.thoughtsTokenCount ?? 0)) * PRICE.text + imageTokens * PRICE.image
    entry.usage = usage
  }
  const candidate = response.candidates?.[0]
  const files = (candidate?.content?.parts ?? []).flatMap((part) => (part.inlineData ? [part.inlineData] : []))
  for (const file of files) {
    const extension = file.mimeType.includes('svg') ? 'svg' : file.mimeType.split('/')[1]
    writeFileSync(path.join(dir, `${id}.${extension}`), Buffer.from(file.data, 'base64'))
  }
  entry.types = files.map((file) => file.mimeType)
  entry.finish = candidate?.finishReason
  // A picture without an SVG is a failed generation, even though it looks finished.
  entry.state = files.some((file) => file.mimeType.includes('svg')) ? 'svg' : 'no-svg'
}
save()
console.log(JSON.stringify({ ...entry, usage: undefined }))
process.exit(entry.state === 'svg' ? 0 : 1)
