import type { Grid } from "@/lib/rhythm"
import { api, type SongData } from "./api.ts"
import { hit } from "./drums.ts"
import type { Sound } from "./marks.ts"
import { audibleLevel, flowsInto, type Channel } from "./mix.ts"

const CHUNK = 4 // seconds, same as CHUNK_SECONDS in server.py
const HOP = 1024 // samples; half of the time-stretch window
const SEARCH = 480 // samples the stretcher may move a window to keep the waves aligned
const AHEAD = 0.7 // seconds of sound prepared in advance

export type Settings = {
  channels: Channel[]
  notes: (Sound[] | undefined)[]
  grid: Grid
  metronome: boolean
  metronomeVolume: number
  countIn: boolean
  countInRepeat: boolean
  loop: { from: number; to: number } | null
  speed: number
}

const SEAM = 220 // samples; blends the loop end into its start without a click

const RISE = Float32Array.from({ length: HOP }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / HOP))

export function click(ctx: BaseAudioContext, to: AudioNode, at: number, accent: boolean) {
  const osc = new OscillatorNode(ctx, { type: "square", frequency: accent ? 1760 : 1180 })
  const gain = new GainNode(ctx, { gain: 0 })
  gain.gain.setValueAtTime(accent ? 0.4 : 0.22, at)
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05)
  osc.connect(gain).connect(to)
  osc.start(at)
  osc.stop(at + 0.06)
  return osc
}

function tone(ctx: BaseAudioContext, to: AudioNode, at: number, length: number, pitch: number, level: number, slide?: number) {
  const hertz = (p: number) => 440 * 2 ** ((p - 69) / 12)
  const osc = new OscillatorNode(ctx, { type: "triangle", frequency: hertz(pitch) })
  const gain = new GainNode(ctx, { gain: 0 })
  const end = at + Math.max(0.08, length)
  gain.gain.setValueAtTime(0, at)
  if (slide !== undefined) {
    osc.frequency.setValueAtTime(hertz(pitch), at + length / 2)
    osc.frequency.exponentialRampToValueAtTime(hertz(slide), at + length)
  }
  gain.gain.linearRampToValueAtTime(0.28 * level, at + 0.008)
  gain.gain.exponentialRampToValueAtTime(0.09 * level, end)
  gain.gain.linearRampToValueAtTime(0, end + 0.02)
  osc.connect(gain).connect(to)
  osc.start(at)
  osc.stop(end + 0.03)
  return osc
}

/** One sound, as a drum or as a plain tone. */
export const playNote = (ctx: BaseAudioContext, to: AudioNode, stem: string, at: number, length: number, { p, level = 1, to: slide }: Pick<Sound, "p" | "level" | "to">) =>
  stem === "drums" ? hit(ctx, to, at, p, level) : [tone(ctx, to, at, length, p, level, slide)]

/** Stems arrive in 4 s slices; only the last few stay in memory. */
export class Tape {
  readonly song: SongData
  private slices = new Map<number, Promise<Int16Array>>()
  constructor(song: SongData) {
    this.song = song
  }
  get length() {
    return Math.round(this.song.duration * this.song.rate)
  }
  slice(i: number) {
    let slice = this.slices.get(i)
    if (!slice) {
      slice = api(`/${this.song.id}/chunk/${i}`).then(async (r) => new Int16Array(await r.arrayBuffer()))
      slice.catch(() => this.slices.delete(i))
    }
    this.slices.delete(i)
    this.slices.set(i, slice)
    if (this.slices.size > 8) this.slices.delete(this.slices.keys().next().value!)
    return slice
  }
  /** Samples [from, to) as [stem][channel]; silence outside the song. */
  async read(from: number, to: number) {
    const { rate, stems } = this.song
    const size = CHUNK * rate
    const out = stems.map(() => [new Float32Array(to - from), new Float32Array(to - from)])
    const first = Math.max(0, Math.floor(from / size))
    const last = Math.floor((Math.min(to, this.length) - 1) / size)
    for (let i = first; i <= last; i++) {
      const pcm = await this.slice(i)
      const frames = pcm.length / stems.length / 2
      const a = Math.max(from, i * size)
      const b = Math.min(to, i * size + frames)
      for (let k = 0; k < stems.length; k++)
        for (let c = 0; c < 2; c++) {
          const target = out[k][c]
          for (let s = a, p = (k * frames + a - i * size) * 2 + c; s < b; s++, p += 2) target[s - from] = pcm[p] / 32768
        }
    }
    return out
  }
}

/** Finds how far to move the next window so that it continues the previous one in phase. */
function align(data: Float32Array[][], wanted: number, next: number) {
  const mono = (i: number) => {
    let sum = 0
    for (const stem of data) sum += stem[0][i] + stem[1][i]
    return sum
  }
  const target = Float32Array.from({ length: HOP / 4 }, (_, i) => mono(wanted + i * 4))
  const area = Float32Array.from({ length: (2 * SEARCH + HOP) / 4 }, (_, i) => mono(next - SEARCH + i * 4))
  let best = 0
  let top = -Infinity
  for (let d = 0; d <= (2 * SEARCH) / 4; d++) {
    let dot = 0
    let power = 1e-6
    for (let i = 0; i < target.length; i++) {
      dot += target[i] * area[d + i]
      power += area[d + i] ** 2
    }
    const score = dot / Math.sqrt(power)
    if (score > top) {
      top = score
      best = d
    }
  }
  return best * 4 - SEARCH
}

type Piece = { at: number; from: number; to: number; speed: number }

/** Plays the stems, the found notes and the metronome from one clock. */
export class Player {
  playing = false
  private onChange = () => {}
  private onError = (_error: unknown) => {}
  readonly tape: Tape
  private settings: Settings
  private position = 0
  private ctx?: AudioContext
  private strips: { recording: GainNode; notes: GainNode; pan: StereoPannerNode; level: GainNode }[] = []
  private clicks?: GainNode
  private counter?: GainNode
  private nodes = new Set<AudioScheduledSourceNode>()
  /** Sound from before a jump. It keeps playing until the new place is ready, so a jump leaves no hole. */
  private leaving = new Set<AudioScheduledSourceNode>()
  private pieces: Piece[] = []
  /** Song time up to which sound is prepared. */
  private next = 0
  private run = 0

  constructor(song: SongData, settings: Settings) {
    this.tape = new Tape(song)
    this.settings = settings
  }

  listen(onChange: () => void, onError: (error: unknown) => void) {
    this.onChange = onChange
    this.onError = onError
  }

  /** Song time that is heard right now. */
  get time() {
    if (!this.playing || !this.ctx) return this.position
    const now = this.ctx.currentTime
    const piece = this.pieces.findLast((p) => p.at <= now)
    return piece ? Math.min(piece.to, piece.from + (now - piece.at) * piece.speed) : this.position
  }

  update(settings: Settings) {
    const old = this.settings
    this.settings = settings
    this.apply()
    const loopMoved = settings.loop?.from !== old.loop?.from || settings.loop?.to !== old.loop?.to
    if (!this.playing) return
    const range = settings.loop ?? { from: 0, to: this.tape.song.duration }
    const cut = loopMoved && !(this.pieces.length && flowsInto(range, this.time, this.next))
    if (settings.speed !== old.speed || settings.grid !== old.grid || cut) this.seek(this.time)
  }

  toggle() {
    if (this.playing) this.pause()
    else void this.play(this.settings.countIn)
  }
  pause() {
    this.position = this.time
    this.halt()
    this.onChange()
  }
  seek(time: number) {
    const resume = this.playing
    if (resume) {
      this.nodes.forEach((n) => this.leaving.add(n))
      this.nodes.clear()
      this.run++
      this.pieces = []
    } else this.halt()
    this.position = Math.min(Math.max(0, time), this.tape.song.duration)
    if (resume) void this.play(false)
    else this.onChange()
  }
  /** Lets the user hear a note of a stem with its grace strokes, whether or not the song plays. */
  sound(stem: string, sounds: Sound[]) {
    const ctx = this.ctx ?? this.open()
    void ctx.resume()
    const start = Math.min(...sounds.map((s) => s.on))
    for (const s of sounds) if (s.on - start < 1) playNote(ctx, ctx.destination, stem, ctx.currentTime + 0.01 + s.on - start, Math.min(0.3, s.off - s.on), s)
  }
  dispose() {
    this.halt()
    void this.ctx?.close()
    this.ctx = undefined
    this.strips = []
  }

  private halt() {
    this.run++
    for (const n of [...this.nodes, ...this.leaving]) n.stop()
    this.nodes.clear()
    this.leaving.clear()
    this.pieces = []
    this.playing = false
  }

  private keep(node: AudioScheduledSourceNode) {
    this.nodes.add(node)
    node.onended = () => {
      this.nodes.delete(node)
      this.leaving.delete(node)
    }
  }

  private apply() {
    const { ctx, settings } = this
    if (!ctx) return
    this.strips.forEach((s, i) => {
      const channel = settings.channels[i]
      const to = (param: AudioParam, value: number) => param.setTargetAtTime(value, ctx.currentTime, 0.012)
      to(s.level.gain, audibleLevel(settings.channels, i))
      to(s.pan.pan, channel.pan)
      to(s.recording.gain, channel.source === "notes" ? 0 : 1)
      to(s.notes.gain, channel.source === "recording" ? 0 : 1)
    })
    this.clicks!.gain.setTargetAtTime(settings.metronome ? settings.metronomeVolume : 0, ctx.currentTime, 0.012)
    this.counter!.gain.setTargetAtTime(settings.metronomeVolume, ctx.currentTime, 0.012)
  }

  private open() {
    // Same rate as the recording: neighbouring pieces then join without resampling clicks.
    const ctx = new AudioContext({ sampleRate: this.tape.song.rate })
    this.ctx = ctx
    // The system can stop the output, for example when the headphones change.
    ctx.onstatechange = () => {
      if (this.playing && ctx.state !== "running" && ctx.state !== "closed") void ctx.resume().catch(() => {})
    }
    this.strips = this.tape.song.stems.map(() => {
      const strip = { recording: ctx.createGain(), notes: ctx.createGain(), pan: ctx.createStereoPanner(), level: ctx.createGain() }
      strip.recording.connect(strip.pan)
      strip.notes.connect(strip.pan)
      strip.pan.connect(strip.level).connect(ctx.destination)
      return strip
    })
    this.clicks = new GainNode(ctx, { gain: 0 })
    this.clicks.connect(ctx.destination)
    this.counter = ctx.createGain()
    this.counter.connect(ctx.destination)
    return ctx
  }

  private async play(countIn: boolean) {
    const ctx = this.ctx ?? this.open()
    void ctx.resume()
    this.apply()
    const { rate } = this.tape.song
    const { speed, grid } = this.settings
    const end = this.tape.length
    let loop = this.settings.loop
    const edges = () => (loop ? [Math.round(loop.from * rate), Math.min(end, Math.round(loop.to * rate))] : [0, end])
    let [a, z] = edges()
    if (this.position >= this.tape.song.duration - 0.05) this.position = 0
    if (loop && (this.position < loop.from - 0.01 || this.position >= loop.to - 0.02)) this.position = loop.from
    let from = Math.round(this.position * rate)
    let last: number | null = null // where the previous stretch window was taken from
    let tail: Float32Array[][] | null = null // sound that fades out under the next window
    let begin = from // this pass: where it started, how many stretch windows it has and how many are done
    let total = 0
    let done = 0
    const measurePass = () => {
      begin = from
      done = 0
      total = Math.max(1, Math.round((z - from) / (HOP * speed)))
    }
    measurePass()
    /** Takes over a loop that changed while playing. */
    const loopChanged = () => {
      const now = this.settings.loop
      if (now?.from === loop?.from && now?.to === loop?.to) return false
      loop = now
      ;[a, z] = edges()
      measurePass()
      return true
    }
    this.next = this.position
    const run = ++this.run
    this.playing = true
    this.onChange()
    try {
      await this.tape.read(from, from + 1)
      if (run !== this.run) return
      let at = Math.ceil((ctx.currentTime + 0.08) * rate) // in samples of the audio clock
      const count = () => {
        const beat = Math.round((60 / grid.bpm / speed) * rate)
        const start = from / rate
        this.pieces.push({ at: at / rate, from: start, to: start, speed: 0 })
        for (let i = 0; i < grid.perBar; i++) this.keep(click(ctx, this.counter!, (at + i * beat) / rate, i === 0))
        at += grid.perBar * beat
      }
      if (countIn) count()
      while (from < end) {
        while (at / rate - ctx.currentTime > AHEAD) {
          await new Promise((r) => setTimeout(r, 60))
          if (run !== this.run) return
        }
        loopChanged()
        let to: number
        let length: number
        let sound: Float32Array<ArrayBuffer>[][]
        if (speed === 1) {
          to = Math.min(z, from + rate / 2)
          length = to - from
          sound = await this.tape.read(from, to)
          if (loopChanged()) continue
          if (tail) {
            for (let k = 0; k < sound.length; k++)
              for (let c = 0; c < 2; c++)
                for (let i = 0; i < Math.min(SEAM, length); i++) sound[k][c][i] = (sound[k][c][i] * i + tail[k][c][i] * (SEAM - i)) / SEAM
            tail = null
          }
        } else {
          // Whole windows fill the pass exactly, so a loop always has the same length.
          const step = (z - begin) / total
          const hops = Math.min(20, total - done)
          done += hops
          to = done === total ? z : Math.round(begin + done * step)
          length = hops * HOP
          const low = Math.min(from, last ?? from) - SEARCH - HOP
          const data = await this.tape.read(low, Math.max(to, (last ?? 0) + HOP) + 3 * HOP + SEARCH)
          if (loopChanged()) continue
          sound = data.map(() => [new Float32Array(length), new Float32Array(length)])
          for (let h = 0; h < hops; h++) {
            const place = Math.round(from + h * step)
            const take: number = last === null ? place : place + align(data, last! + HOP - low, place - low)
            for (let k = 0; k < data.length; k++)
              for (let c = 0; c < 2; c++) {
                const source = data[k][c]
                const target = sound[k][c]
                for (let i = 0; i < HOP; i++) {
                  const before: number = last !== null ? source[last + HOP - low + i] : (tail?.[k][c][i] ?? 0)
                  target[h * HOP + i] = before * (1 - RISE[i]) + source[take - low + i] * RISE[i]
                }
              }
            last = take
            tail = null
          }
          const after = last! + HOP - low
          tail = data.map((stem) => stem.map((channel) => channel.slice(after, after + HOP)))
        }
        if (loop && this.settings.countInRepeat && to >= z)
          for (const stem of sound)
            for (const channel of stem) for (let i = 1; i <= Math.min(SEAM, length); i++) channel[length - i] *= i / SEAM
        if (run !== this.run) return
        at = Math.max(at, Math.ceil((ctx.currentTime + 0.02) * rate))
        const when = at / rate
        this.leaving.forEach((n) => n.stop(when))
        this.leaving.clear()
        sound.forEach((channels, k) => {
          const buffer = ctx.createBuffer(2, length, rate)
          channels.forEach((data, c) => buffer.copyToChannel(data, c))
          const node = new AudioBufferSourceNode(ctx, { buffer })
          node.connect(this.strips[k].recording)
          node.start(when)
          this.keep(node)
        })
        const pace = (to - from) / length
        const start = from / rate
        const stop = to / rate
        const place = (time: number) => when + (time - start) / pace
        this.settings.notes.forEach((notes, k) => {
          for (const n of notes ?? [])
            if (n.on >= start && n.on < stop)
              playNote(ctx, this.strips[k].notes, this.tape.song.stems[k].name, place(n.on), (n.off - n.on) / pace, n).forEach((s) => this.keep(s))
        })
        if (this.settings.grid.known)
          for (const c of this.settings.grid.clicks(start, stop)) this.keep(click(ctx, this.clicks!, Math.max(when, place(c.time)), c.accent))
        this.pieces.push({ at: when, from: start, to: stop, speed: pace })
        if (this.pieces.length > 40) this.pieces.shift()
        at += length
        from = to
        this.next = from / rate
        if (loop && from >= z) {
          from = a
          this.next = from / rate
          last = null
          measurePass()
          if (this.settings.countInRepeat) {
            tail = null
            count()
          } else if (speed === 1) tail = await this.tape.read(z, z + SEAM)
        }
      }
      await new Promise((r) => setTimeout(r, Math.max(0, (at / rate - ctx.currentTime) * 1000)))
      if (run !== this.run) return
      this.halt()
      this.position = 0
      this.onChange()
    } catch (error) {
      if (run !== this.run) return
      this.pause()
      this.onError(error)
    }
  }
}
