export type QAyah = { numberInSurah: number; text: string; page: number }
export type QSurah = { number: number; name: string; ayahs: QAyah[] }

let cache: Promise<QSurah[]> | null = null

// Quran text is bundled with the app (/quran.json) so it works offline.
export function loadQuran(): Promise<QSurah[]> {
  if (!cache) {
    cache = fetch('/quran.json')
      .then((r) => { if (!r.ok) throw new Error('quran.json'); return r.json() })
      .then((data: { n: number; name: string; a: [number, string, number][] }[]) =>
        data.map((s) => ({ number: s.n, name: s.name, ayahs: s.a.map(([numberInSurah, text, page]) => ({
          numberInSurah,
          // the basmala is shown as a heading, not as part of the first verse
          text: numberInSurah === 1 && s.n !== 1 && s.n !== 9 && text.startsWith('بِسْمِ') ? text.split(' ').slice(4).join(' ') : text.replace(/^\uFEFF/, ''),
          page,
        })) })))
      .catch((e) => { cache = null; throw e })
  }
  return cache
}

export const AUDIO_CACHE = 'nour-audio-v1'

export type Reciter = { value: string; label: string; source: 'quranicaudio' | 'mp3quran'; audioBaseUrl?: string }

export const reciters: Reciter[] = [
  { value: 'mishaari_raashid_al_3afaasee', label: 'مشاري راشد العفاسي', source: 'quranicaudio' },
  { value: 'abdul_basit_murattal', label: 'عبد الباسط عبد الصمد', source: 'quranicaudio' },
  { value: 'yasser_ad-dussary', label: 'ياسر الدوسري', source: 'quranicaudio' },
  { value: 'minshawi', label: 'محمد صديق المنشاوي', source: 'mp3quran' },
  { value: 'husr', label: 'محمود خليل الحصري', source: 'mp3quran' },
  { value: 'maher_al_muaiqly', label: 'ماهر المعيقلي', source: 'mp3quran', audioBaseUrl: 'https://cdn.mp3quran.net/audio/maher-muaiqly/r1/' },
  { value: 'khalid_al_jalil', label: 'خالد الجليل', source: 'mp3quran', audioBaseUrl: 'https://cdn.mp3quran.net/audio/khalid-jalil/r1/' },
]

const audioFilenamePart = (text: string) => text.replace(/[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g, '').replace(/ٱ/g, 'ا').replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim()

export function audioFilename(surah: string, reciter: string) {
  return `${audioFilenamePart(surah).replace(/^سورة\s+/, '')} - ${audioFilenamePart(reciter)}.mp3`
}

export function isAudioMime(type: string | null) {
  return /^(audio\/(mpeg|mp3)|application\/octet-stream)(?:\s*;|$)/i.test(type || '')
}

export function audioUrl(reciter: Reciter, surah: number) {
  const file = String(surah).padStart(3, '0')
  if (reciter.audioBaseUrl) return `${reciter.audioBaseUrl}${file}.mp3`
  return reciter.source === 'mp3quran'
    ? `https://server8.mp3quran.net/${reciter.value}/${file}.mp3`
    : `https://download.quranicaudio.com/quran/${reciter.value}/${file}.mp3`
}

export function directAudioDownloadUrl(reciter: Reciter, surah: number) {
  const paths: Record<string, string> = {
    minshawi: 'muhammad-minshawi',
    husr: 'mahmoud-husary',
    maher_al_muaiqly: 'maher-muaiqly',
    khalid_al_jalil: 'khalid-jalil',
  }
  const path = paths[reciter.value]
  if (reciter.source !== 'mp3quran' || !path) return null
  return `https://cdn.mp3quran.net/download/audio/${path}/r1/${String(surah).padStart(3, '0')}.mp3`
}

export async function isAudioSaved(url: string) {
  if (typeof caches === 'undefined') return false
  return Boolean(await (await caches.open(AUDIO_CACHE)).match(url))
}
export async function saveAudio(url: string, onProgress?: (p: number) => void) {
  const res = await fetch(url, { mode: 'cors' })
  if (!res.ok || !res.body) throw new Error('download failed')
  const total = Number(res.headers.get('content-length')) || 0
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value); got += value.length
    if (total) onProgress?.(got / total)
  }
  const blob = new Blob(chunks as BlobPart[], { type: 'audio/mpeg' })
  await (await caches.open(AUDIO_CACHE)).put(url, new Response(blob, { headers: { 'Content-Type': 'audio/mpeg' } }))
}
export async function downloadAudioFile(url: string, filename: string, reciter: string, surah: number) {
  // Use the saved copy when offline; online, let the browser stream directly to its download manager.
  if (!navigator.onLine) {
    const objectUrl = await savedAudioBlobUrl(url)
    if (!objectUrl) throw new Error('audio not saved for offline use')
    clickDownload(objectUrl, filename)
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
    return
  }
  const query = new URLSearchParams({ reciter, surah: String(surah) })
  clickDownload(`/api/audio/download?${query}`, filename)
}

function clickDownload(href: string, filename: string) {
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.hidden = true
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export async function removeAudio(url: string) {
  await (await caches.open(AUDIO_CACHE)).delete(url)
}
export async function savedAudioBlobUrl(url: string) {
  const hit = await (await caches.open(AUDIO_CACHE)).match(url)
  return hit ? URL.createObjectURL(await hit.blob()) : null
}

let tafsirCache: Promise<string[][]> | null = null
// Tafsir al-Muyassar (King Fahd Complex), bundled for offline use.
export function loadTafsir(): Promise<string[][]> {
  if (!tafsirCache) tafsirCache = fetch('/3-tafsir-data.json').then((r) => { if (!r.ok) throw new Error('tafsir'); return r.json() }).catch((e) => { tafsirCache = null; throw e })
  return tafsirCache
}
