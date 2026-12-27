// Match sounds, synthesized with WebAudio (no audio files to ship):
// referee whistle for cards/penalties, crowd celebration for a goal
// scored, a sad crowd groan for a goal conceded, and a fanfare +
// crowd for lifting a trophy. Mute choice persists on the device.

const MUTE_KEY = "tktyk-sound-muted";
const MUTE_EVENT = "tktyk-sound-muted-changed";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

export function isSoundMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // storage is a bonus; the in-session choice still applies below
  }
  window.dispatchEvent(new CustomEvent(MUTE_EVENT, { detail: muted }));
  if (!muted) unlockAudio();
}

export function onSoundMutedChange(fn: (muted: boolean) => void): () => void {
  const handler = (e: Event) => fn(Boolean((e as CustomEvent).detail));
  window.addEventListener(MUTE_EVENT, handler);
  return () => window.removeEventListener(MUTE_EVENT, handler);
}

/** Create/resume the context. Browsers require a user gesture first;
 *  match sounds fire after the manager pressed play, so this succeeds. */
export function unlockAudio(): void {
  if (typeof window === "undefined") return;
  try {
    if (!ctx) {
      const AC = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    // sound is a bonus, never a blocker
  }
}

function ready(): { ctx: AudioContext; master: GainNode } | null {
  if (isSoundMuted()) return null;
  unlockAudio();
  if (!ctx || !master || ctx.state !== "running") return null;
  return { ctx, master };
}

/** One referee-whistle blast: a shrill tone with a fast trill. */
function whistleBlast(
  c: AudioContext, out: GainNode, start: number, duration: number,
): void {
  const osc = c.createOscillator();
  osc.type = "square";
  osc.frequency.value = 2350;
  const trill = c.createOscillator();
  trill.type = "sine";
  trill.frequency.value = 42;
  const trillGain = c.createGain();
  trillGain.gain.value = 260;
  trill.connect(trillGain);
  trillGain.connect(osc.frequency);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(0.16, start + 0.02);
  gain.gain.setValueAtTime(0.16, start + Math.max(0.02, duration - 0.04));
  gain.gain.linearRampToValueAtTime(0, start + duration);
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 2350;
  filter.Q.value = 2.2;
  osc.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  osc.start(start);
  trill.start(start);
  osc.stop(start + duration + 0.05);
  trill.stop(start + duration + 0.05);
}

/** Whistle for a yellow card (one short), a penalty (one long),
 *  or a red card (three sharp blasts). */
export function playWhistle(kind: "yellow" | "penalty" | "red"): void {
  const r = ready();
  if (!r) return;
  const t = r.ctx.currentTime + 0.01;
  if (kind === "yellow") {
    whistleBlast(r.ctx, r.master, t, 0.45);
  } else if (kind === "penalty") {
    whistleBlast(r.ctx, r.master, t, 0.9);
  } else {
    whistleBlast(r.ctx, r.master, t, 0.28);
    whistleBlast(r.ctx, r.master, t + 0.36, 0.28);
    whistleBlast(r.ctx, r.master, t + 0.72, 0.7);
  }
}

/** Crowd noise: filtered white noise with a swell envelope. */
function crowdNoise(
  c: AudioContext, out: GainNode, start: number, duration: number,
  peak: number, filterFrom: number, filterTo: number, type: BiquadFilterType,
): void {
  const length = Math.ceil(c.sampleRate * duration);
  const buffer = c.createBuffer(1, length, c.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    // Slightly smoothed noise reads more like a crowd than raw hiss.
    const white = Math.random() * 2 - 1;
    last = last * 0.55 + white * 0.45;
    data[i] = last * 1.6;
  }
  const source = c.createBufferSource();
  source.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(filterFrom, start);
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(60, filterTo), start + duration,
  );
  filter.Q.value = 0.7;
  const gain = c.createGain();
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, start + duration * 0.14);
  gain.gain.setValueAtTime(peak, start + duration * 0.55);
  gain.gain.linearRampToValueAtTime(0, start + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(out);
  source.start(start);
  source.stop(start + duration + 0.05);
}

/** Goal for your team: the crowd erupts. */
export function playGoalFor(): void {
  const r = ready();
  if (!r) return;
  const t = r.ctx.currentTime + 0.01;
  crowdNoise(r.ctx, r.master, t, 3.0, 0.5, 500, 1400, "bandpass");
  crowdNoise(r.ctx, r.master, t + 0.08, 2.6, 0.3, 900, 2200, "bandpass");
  // A few joyful chant tones riding on top of the roar.
  [523.25, 659.25, 783.99].forEach((freq, i) => {
    const osc = r.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const gain = r.ctx.createGain();
    const at = t + 0.25 + i * 0.22;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.07, at + 0.05);
    gain.gain.linearRampToValueAtTime(0, at + 0.7);
    osc.connect(gain);
    gain.connect(r.master);
    osc.start(at);
    osc.stop(at + 0.75);
  });
}

/** Goal against your team: a sad, descending crowd groan. */
export function playGoalAgainst(): void {
  const r = ready();
  if (!r) return;
  const t = r.ctx.currentTime + 0.01;
  crowdNoise(r.ctx, r.master, t, 2.2, 0.32, 700, 180, "lowpass");
  // Descending "oooh" voices.
  [392, 349.23, 311.13].forEach((freq, i) => {
    const osc = r.ctx.createOscillator();
    osc.type = "sine";
    const at = t + i * 0.28;
    osc.frequency.setValueAtTime(freq, at);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.82, at + 0.75);
    const gain = r.ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.09, at + 0.12);
    gain.gain.linearRampToValueAtTime(0, at + 0.85);
    osc.connect(gain);
    gain.connect(r.master);
    osc.start(at);
    osc.stop(at + 0.9);
  });
}

/** Trophy lift: fanfare arpeggio over a long crowd celebration. */
export function playTrophy(): void {
  const r = ready();
  if (!r) return;
  const t = r.ctx.currentTime + 0.01;
  crowdNoise(r.ctx, r.master, t, 4.5, 0.45, 500, 1500, "bandpass");
  crowdNoise(r.ctx, r.master, t + 0.4, 4.0, 0.28, 1000, 2400, "bandpass");
  const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
  notes.forEach((freq, i) => {
    const at = t + 0.15 + i * 0.24;
    const dur = i === notes.length - 1 ? 1.5 : 0.42;
    for (const type of ["triangle", "square"] as OscillatorType[]) {
      const osc = r.ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const gain = r.ctx.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(type === "triangle" ? 0.16 : 0.045, at + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
      osc.connect(gain);
      gain.connect(r.master);
      osc.start(at);
      osc.stop(at + dur + 0.05);
    }
  });
  // Final whistle of champions at the end of the fanfare.
  whistleBlast(r.ctx, r.master, t + 1.75, 0.35);
  whistleBlast(r.ctx, r.master, t + 2.18, 0.35);
  whistleBlast(r.ctx, r.master, t + 2.6, 1.0);
}
