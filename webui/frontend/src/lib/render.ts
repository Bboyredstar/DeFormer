import type { SongData } from "@/lib/api"
import { audibleLevel } from "@/lib/mix"
import { click, playNote, Tape, type Settings } from "@/lib/player"

/** 16-bit stereo WAV. */
export function wav(channels: Float32Array[], rate: number) {
  const frames = channels[0].length
  const view = new DataView(new ArrayBuffer(44 + frames * 4))
  const word = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  word(0, "RIFF")
  view.setUint32(4, 36 + frames * 4, true)
  word(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 4, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 16, true)
  word(36, "data")
  view.setUint32(40, frames * 4, true)
  let peak = 1
  for (const channel of channels) for (const v of channel) peak = Math.max(peak, Math.abs(v))
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < 2; c++) view.setInt16(44 + i * 4 + c * 2, Math.round((channels[c][i] / peak) * 32767), true)
  return new Blob([view.buffer], { type: "audio/wav" })
}

/** The song at full speed with the current volumes, pans, mutes and note sounds. */
export async function renderSong(song: SongData, settings: Settings, what: { mix: boolean; metronome: boolean }) {
  const { rate, stems } = song
  const tape = new Tape(song)
  const total = tape.length
  const extra = new OfflineAudioContext(2, total, rate)
  if (what.metronome) {
    const level = new GainNode(extra, { gain: settings.metronomeVolume })
    level.connect(extra.destination)
    settings.grid.clicks(0, song.duration).forEach((c) => click(extra, level, c.time, c.accent))
  }
  if (what.mix)
    stems.forEach((stem, k) => {
      const channel = settings.channels[k]
      if (channel.source === "recording" || !audibleLevel(settings.channels, k)) return
      const pan = new StereoPannerNode(extra, { pan: channel.pan })
      pan.connect(new GainNode(extra, { gain: audibleLevel(settings.channels, k) })).connect(extra.destination)
      settings.notes[k]?.forEach((n) => playNote(extra, pan, stem.name, n.on, n.off - n.on, n.p))
    })
  const base = await extra.startRendering()
  const out = [base.getChannelData(0), base.getChannelData(1)]
  if (!what.mix) return wav(out, rate)
  for (let from = 0; from < total; from += 4 * rate) {
    const size = Math.min(4 * rate, total - from)
    const part = new OfflineAudioContext(2, size, rate)
    const data = await tape.read(from, from + size)
    data.forEach((channels, k) => {
      const channel = settings.channels[k]
      if (channel.source === "notes") return
      const buffer = part.createBuffer(2, size, rate)
      channels.forEach((d, c) => buffer.copyToChannel(d, c))
      const node = new AudioBufferSourceNode(part, { buffer })
      node
        .connect(new StereoPannerNode(part, { pan: channel.pan }))
        .connect(new GainNode(part, { gain: audibleLevel(settings.channels, k) }))
        .connect(part.destination)
      node.start()
    })
    const done = await part.startRendering()
    out.forEach((target, c) => done.getChannelData(c).forEach((v, i) => (target[from + i] += v)))
  }
  return wav(out, rate)
}
