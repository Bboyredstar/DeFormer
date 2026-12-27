import { api, type SongData } from "@/lib/api"

const CHUNK = 4 // seconds, same as CHUNK_SECONDS in server.py

/** Plays all stems in sync: 4 s slices are scheduled ahead on one audio clock, so memory stays small. */
export class Player {
  playing = false
  onChange = () => {}
  onError = (_error: unknown) => {}
  private song: SongData
  private position = 0
  private ctx?: AudioContext
  private gains: GainNode[] = []
  private audible: boolean[]
  private nodes = new Set<AudioBufferSourceNode>()
  private run = 0
  private origin: number | null = null // audio-clock time of song position 0

  constructor(song: SongData) {
    this.song = song
    this.audible = song.stems.map(() => true)
  }

  get time() {
    if (!this.playing || this.origin === null) return this.position
    const now = Math.max(this.position, this.ctx!.currentTime - this.origin)
    if (now < this.song.duration) return now
    this.halt()
    this.position = 0
    this.onChange()
    return 0
  }

  setAudible(audible: boolean[]) {
    this.audible = audible
    this.gains.forEach((g, i) => g.gain.setTargetAtTime(audible[i] ? 1 : 0, this.ctx!.currentTime, 0.01))
  }

  toggle() {
    if (this.playing) this.pause()
    else void this.play()
  }

  pause() {
    this.position = this.time
    this.halt()
    this.onChange()
  }

  seek(time: number) {
    const resume = this.playing
    this.halt()
    this.position = Math.min(Math.max(0, time), this.song.duration)
    if (resume) void this.play()
  }

  dispose() {
    this.halt()
    void this.ctx?.close()
    this.ctx = undefined
    this.gains = []
  }

  private halt() {
    this.run++
    this.nodes.forEach((n) => {
      n.onended = null
      n.stop()
    })
    this.nodes.clear()
    this.playing = false
    this.origin = null
  }

  private async play() {
    const { duration, rate, stems, id } = this.song
    if (!this.ctx) {
      const created = new AudioContext()
      this.ctx = created
      this.gains = stems.map(() => {
        const gain = created.createGain()
        gain.connect(created.destination)
        return gain
      })
    }
    const ctx = this.ctx
    void ctx.resume()
    this.setAudible(this.audible)
    if (this.position >= duration - 0.05) this.position = 0
    const from = this.position
    const run = ++this.run
    this.playing = true
    this.onChange()
    try {
      for (let i = Math.floor(from / CHUNK); i * CHUNK < duration; i++) {
        while (this.origin !== null && i * CHUNK - this.time > 6) {
          await new Promise((r) => setTimeout(r, 250))
          if (run !== this.run) return
        }
        const pcm = new Int16Array(await (await api(`/${id}/chunk/${i}`)).arrayBuffer())
        if (run !== this.run) return
        this.origin ??= ctx.currentTime + 0.08 - from
        const frames = pcm.length / stems.length / 2
        const start = this.origin + i * CHUNK
        const skip = Math.max(0, from - i * CHUNK, ctx.currentTime + 0.02 - start)
        if (skip * rate >= frames) continue
        stems.forEach((_, k) => {
          const buffer = ctx.createBuffer(2, frames, rate)
          for (let c = 0; c < 2; c++) {
            const out = buffer.getChannelData(c)
            for (let f = 0, p = k * frames * 2 + c; f < frames; f++, p += 2) out[f] = pcm[p] / 32768
          }
          const node = new AudioBufferSourceNode(ctx, { buffer })
          node.connect(this.gains[k])
          node.start(start + skip, skip)
          node.onended = () => this.nodes.delete(node)
          this.nodes.add(node)
        })
      }
    } catch (error) {
      if (run !== this.run) return
      this.pause()
      this.onError(error)
    }
  }
}
