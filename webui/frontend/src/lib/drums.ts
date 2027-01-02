/** The kit: General MIDI number, place on the staff (step and octave as in MusicXML) and notehead. */
export type Drum = { midi: number; step: string; octave: number; head?: "x" | "circle-x" | "diamond" | "cross" }
export const DRUMS: Drum[] = [
  { midi: 36, step: "F", octave: 4 },
  { midi: 38, step: "C", octave: 5 },
  { midi: 42, step: "G", octave: 5, head: "x" },
  { midi: 46, step: "G", octave: 5, head: "circle-x" },
  { midi: 44, step: "D", octave: 4, head: "x" },
  { midi: 51, step: "F", octave: 5, head: "x" },
  { midi: 53, step: "F", octave: 5, head: "diamond" },
  { midi: 49, step: "A", octave: 5, head: "x" },
  { midi: 52, step: "B", octave: 5, head: "cross" },
  { midi: 50, step: "E", octave: 5 },
  { midi: 47, step: "D", octave: 5 },
  { midi: 43, step: "A", octave: 4 },
]
export const drumOf = (midi: number) => DRUMS.find((d) => d.midi === midi) ?? DRUMS[1]

/** Drums whose sign not every drummer knows; a footnote under the notes explains it. */
const EXPLAINED = [52, 53]
export const footnotes = (notes: { p: number }[]) => DRUMS.filter((d) => EXPLAINED.includes(d.midi) && notes.some((n) => n.p === d.midi))

/** Staff position of a drum, counted like pitchAtStep. */
export const drumStep = (midi: number) => {
  const { step, octave } = drumOf(midi)
  return octave * 7 + "CDEFGAB".indexOf(step)
}
/** The drum written nearest to a staff position. */
export const drumAtStep = (step: number) => DRUMS.reduce((best, d) => (Math.abs(drumStep(d.midi) - step) < Math.abs(drumStep(best.midi) - step) ? d : best)).midi

const noises = new WeakMap<BaseAudioContext, AudioBuffer>()
function noise(ctx: BaseAudioContext) {
  let buffer = noises.get(ctx)
  if (!buffer) {
    buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    noises.set(ctx, buffer)
  }
  return buffer
}

/** Simple synthesized drums; returns the sources so that playback can stop them. */
export function hit(ctx: BaseAudioContext, to: AudioNode, at: number, midi: number, strength = 1): AudioScheduledSourceNode[] {
  const fade = (plain: number, length: number) => {
    const level = plain * strength
    const gain = new GainNode(ctx, { gain: 0 })
    gain.gain.setValueAtTime(level, at)
    gain.gain.exponentialRampToValueAtTime(0.001, at + length)
    gain.connect(to)
    return gain
  }
  const skin = (from: number, down: number, level: number, length: number) => {
    const osc = new OscillatorNode(ctx, { frequency: from })
    osc.frequency.setValueAtTime(from, at)
    osc.frequency.exponentialRampToValueAtTime(down, at + length * 0.6)
    osc.connect(fade(level, length))
    osc.start(at)
    osc.stop(at + length)
    return osc
  }
  const hiss = (above: number, level: number, length: number) => {
    const source = new AudioBufferSourceNode(ctx, { buffer: noise(ctx) })
    source.connect(new BiquadFilterNode(ctx, { type: "highpass", frequency: above })).connect(fade(level, length))
    source.start(at)
    source.stop(at + length)
    return source
  }
  switch (midi) {
    case 36: return [skin(130, 45, 0.8, 0.25)]
    case 42: return [hiss(7500, 0.18, 0.05)]
    case 44: return [hiss(6000, 0.1, 0.06)]
    case 46: return [hiss(7000, 0.18, 0.3)]
    case 51: return [hiss(6000, 0.1, 0.4), skin(3100, 3000, 0.04, 0.3)]
    case 53: return [hiss(6000, 0.06, 0.3), skin(3100, 3000, 0.1, 0.5)]
    case 52: return [hiss(4500, 0.22, 0.14)]
    case 49: return [hiss(4000, 0.22, 0.9)]
    case 50: return [skin(260, 170, 0.45, 0.3)]
    case 47: return [skin(190, 120, 0.45, 0.35)]
    case 43: return [skin(130, 80, 0.5, 0.4)]
    default: return [hiss(1400, 0.35, 0.17), skin(220, 160, 0.3, 0.12)]
  }
}
