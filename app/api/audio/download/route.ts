import { audioFilename, audioUrl, isAudioMime, reciters } from '@/lib/quran-data'
import quran from '@/public/quran.json'

const audioHosts = new Set(['download.quranicaudio.com', 'server8.mp3quran.net', 'cdn.mp3quran.net'])
const temporaryErrors = new Set([502, 503, 504])

async function fetchAudio(url: string, headers: Headers, requestSignal: AbortSignal) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8_000)
  const signal = AbortSignal.any([controller.signal, requestSignal])
  try {
    let current = new URL(url)
    for (let i = 0; i <= 2; i++) {
      if (current.protocol !== 'https:' || !audioHosts.has(current.host) || current.username || current.password) {
        throw new Error('invalid audio redirect')
      }
      const response = await fetch(current, { headers, signal, redirect: 'manual', cache: 'no-store' })
      if (![301, 302, 303, 307, 308].includes(response.status)) return response
      const location = response.headers.get('location')
      await response.body?.cancel()
      if (!location) throw new Error('missing audio redirect')
      current = new URL(location, current)
    }
    throw new Error('too many audio redirects')
  } finally {
    clearTimeout(timer)
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const surah = Number(searchParams.get('surah'))
  const reciter = reciters.find((r) => r.value === searchParams.get('reciter'))
  if (!reciter || !Number.isInteger(surah) || surah < 1 || surah > 114 ||
    String(surah) !== searchParams.get('surah') || [...searchParams].length !== 2) {
    return new Response('Invalid reciter or surah.', { status: 400 })
  }
  const upstreamHeaders = new Headers({ 'Accept-Encoding': 'identity' })
  const range = request.headers.get('range')
  if (range) {
    if (!/^bytes=(?:\d{1,12}-\d{0,12}|-\d{1,12})$/.test(range)) return new Response(null, { status: 416 })
    upstreamHeaders.set('Range', range)
    const ifRange = request.headers.get('if-range')
    if (ifRange && ifRange.length <= 256) upstreamHeaders.set('If-Range', ifRange)
  }

  const url = audioUrl(reciter, surah)
  let audio: Response | undefined
  for (let attempt = 0; attempt < 2 && !request.signal.aborted; attempt++) {
    try {
      const response = await fetchAudio(url, upstreamHeaders, request.signal)
      if (!temporaryErrors.has(response.status)) { audio = response; break }
      await response.body?.cancel()
    } catch { /* retry a failing connection once, without buffering the MP3 */ }
  }
  if (audio?.status === 416) {
    const contentRange = audio.headers.get('content-range')
    await audio.body?.cancel()
    return new Response(null, { status: 416, headers: contentRange ? { 'Content-Range': contentRange } : {} })
  }
  if (!audio?.body || ![200, 206].includes(audio.status) || !isAudioMime(audio.headers.get('content-type'))) {
    await audio?.body?.cancel()
    return new Response('Audio source unavailable. Please try again.', { status: 502 })
  }

  const entry = quran[surah - 1]
  if (entry?.n !== surah) return new Response('Surah not found.', { status: 404 })
  const filename = encodeURIComponent(audioFilename(entry.name, reciter.label)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  const headers = new Headers({
    'Content-Type': 'audio/mpeg',
    'Content-Disposition': `attachment; filename="${String(surah).padStart(3, '0')}.mp3"; filename*=UTF-8''${filename}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': range ? 'no-store' : 'public, max-age=3600, s-maxage=86400',
  })
  for (const name of ['content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const value = audio.headers.get(name)
    if (value) headers.set(name, value)
  }
  const length = audio.headers.get('content-length')
  const encoding = audio.headers.get('content-encoding')
  if (length && (!encoding || encoding === 'identity')) headers.set('Content-Length', length)
  return new Response(audio.body, { status: audio.status, headers })
}
