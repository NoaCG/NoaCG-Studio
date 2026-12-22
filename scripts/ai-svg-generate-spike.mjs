// Runs one paid layered-SVG generation and records it. A person starts it by hand; nothing in the product calls it.
// node scripts/ai-svg-generate-spike.mjs <case> --out <dir> [--route google|vercel] [--image picture.png] [--cap 4]
// The google route reads GEMINI_API_KEY and the vercel route AI_GATEWAY_API_KEY. Neither is printed or written to a file.
// The spending record lives in <dir>/ledger.json, and a call that could pass the cap is refused.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const [name, ...rest] = process.argv.slice(2)
const option = (flag, fallback) => (rest.includes(flag) ? rest[rest.indexOf(flag) + 1] : fallback)
const cases = JSON.parse(readFileSync(new URL('../benchmarks/ai-svg/cases.json', import.meta.url), 'utf8'))
// A "-ruled" case also gets the shared house rules: our fonts, our layer names and sizes for television.
if (name?.endsWith('-ruled')) cases[name] += '\n\n' + readFileSync(new URL('../benchmarks/ai-svg/house-rules.txt', import.meta.url), 'utf8')
const dir = option('--out')
const cap = Number(option('--cap', '4'))
const route = option('--route', 'google')
const key = { google: process.env.GEMINI_API_KEY, vercel: process.env.AI_GATEWAY_API_KEY }[route]
if (!cases[name] || !dir || !(cap > 0) || !['google', 'vercel'].includes(route)) {
  console.error(`usage: <${Object.keys(cases).join('|')}> --out <dir> [--route google|vercel] [--image file.png] [--cap usd]`)
  process.exit(2)
}
if (!key) {
  console.error(`no key for the ${route} route: set ${route === 'google' ? 'GEMINI_API_KEY' : 'AI_GATEWAY_API_KEY'}`)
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

const id = `${name}-${route}-${String(ledger.length + 1).padStart(2, '0')}`
const image = option('--image')
// Picture options of the vercel route as JSON. Left out by default: 1920x1080 came back without them.
// About 1 call in 17 ends in a 400 after 50 seconds, with or without them, and is not billed.
const imageFormat = JSON.parse(option('--format', 'null'))
const picture = image && readFileSync(image).toString('base64')
const target = route === 'google'
  ? {
      url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent',
      headers: { 'x-goog-api-key': key },
      body: {
        contents: [{
          role: 'user',
          parts: [{ text: cases[name] }, ...(picture ? [{ inlineData: { mimeType: 'image/png', data: picture } }] : [])],
        }],
        generationConfig: {
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig: { task: 'SVG_LAYERING', aspectRatio: '16:9', imageSize: '2K' },
        },
      },
    }
  : {
      // The request that @ai-sdk/gateway 4.0.178 sends. The chat completions address drops imageConfig.
      url: 'https://ai-gateway.vercel.sh/v4/ai/language-model',
      headers: {
        authorization: `Bearer ${key}`,
        'ai-gateway-auth-method': 'api-key',
        'ai-gateway-protocol-version': '0.0.1',
        'ai-language-model-id': 'google/gemini-nano-banana-3',
        'ai-language-model-specification-version': '4',
        'ai-language-model-streaming': 'false',
      },
      body: {
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        prompt: [{
          role: 'user',
          content: [
            { type: 'text', text: cases[name] },
            ...(picture ? [{ type: 'file', mediaType: 'image/png', data: { type: 'data', data: picture } }] : []),
          ],
        }],
        // The gateway calls Google's Interactions API. It silently drops imageConfig.task and returns only a PNG.
        providerOptions: {
          google: {
            imageTask: 'svg_layering',
            ...(imageFormat ? { responseFormat: [imageFormat] } : {}),
          },
        },
      },
    }
const requestFile = path.join(dir, `${id}.request.json`)
const responseFile = path.join(dir, `${id}.response.json`)
writeFileSync(requestFile, JSON.stringify(target.body))

// The full reserve is recorded before the call, so a crash or a lost connection still counts as spent.
const entry = { id, usd: reserve, state: 'unknown' }
ledger.push(entry)
const save = () => writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2))
save()

const started = Date.now()
// Headers go in through stdin, so the key never shows in the process list.
const status = execFileSync('curl', [
  '-sS', '--max-time', '900', '-o', responseFile, '-w', '%{http_code}', '-K', '-', '-d', `@${requestFile}`, target.url,
], {
  encoding: 'utf8',
  input: Object.entries({ 'content-type': 'application/json', ...target.headers })
    .map(([header, value]) => `header = "${header}: ${value}"`).join('\n'),
})
entry.seconds = Math.round((Date.now() - started) / 1000)
entry.status = Number(status)

let response = {}
try {
  response = JSON.parse(readFileSync(responseFile, 'utf8'))
} catch {
  entry.message = 'the response is not JSON'
}
if (entry.status !== 200) {
  // A refused request (4xx) is not billed. A server error may be, so it keeps the reserve.
  if (entry.status >= 400 && entry.status < 500) entry.usd = 0
  entry.state = 'refused'
  entry.message ??= String(response.error?.message ?? '').slice(0, 300)
} else {
  const usage = response.usageMetadata ?? response.usage?.raw
  const charged = response.providerMetadata?.gateway?.cost
  if (charged !== undefined && Number.isFinite(Number(charged))) {
    entry.usd = Number(charged)
    entry.usage = response.usage
  } else if (usage?.candidatesTokenCount !== undefined) {
    const output = usage.candidatesTokenCount ?? 0
    const images = (usage.candidatesTokensDetails ?? []).find((part) => part.modality === 'IMAGE')
    // Without a breakdown, all output is counted at the image price, which can only overstate the cost.
    const imageTokens = usage.candidatesTokensDetails ? (images?.tokenCount ?? 0) : output
    entry.usd = (usage.promptTokenCount ?? 0) * PRICE.input
      + (output - imageTokens + (usage.thoughtsTokenCount ?? 0)) * PRICE.text + imageTokens * PRICE.image
    entry.usage = usage
  }
  const candidate = response.candidates?.[0]
  const files = route === 'google'
    ? (candidate?.content?.parts ?? []).flatMap((part) => (part.inlineData ? [part.inlineData] : []))
    : (response.content ?? []).filter((part) => part.type === 'file')
      .map((part) => ({ mimeType: part.mediaType, data: part.data?.data ?? part.data }))
  for (const file of files) {
    const extension = file.mimeType.includes('svg') ? 'svg' : file.mimeType.split('/')[1]
    writeFileSync(path.join(dir, `${id}.${extension}`), Buffer.from(file.data, 'base64'))
  }
  entry.types = files.map((file) => file.mimeType)
  entry.finish = candidate?.finishReason ?? response.finishReason?.unified ?? response.finishReason
  // A picture without an SVG is a failed generation, even though it looks finished.
  entry.state = files.some((file) => file.mimeType.includes('svg')) ? 'svg' : 'no-svg'
}
save()
console.log(JSON.stringify({ ...entry, usage: undefined }))
process.exit(entry.state === 'svg' ? 0 : 1)
