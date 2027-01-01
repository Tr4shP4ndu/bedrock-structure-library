"""Makes the little fella's voice from scratch: python3 scripts/make-sounds.py."""
import math, os, struct, wave

OUT = os.path.join(os.path.dirname(__file__), "../packs/bench/resource/sounds/slib")
RATE = 22050

def voice(start, end, length, wobble=0.0, loud=1.0):
    """A small voice that glides from one pitch to another."""
    out, phase = [], 0.0
    n = int(length * RATE)
    for i in range(n):
        t = i / n
        pitch = start * (end / start) ** (t * t * (3 - 2 * t)) * (1 + wobble * math.sin(2 * math.pi * 11 * i / RATE))
        phase += 2 * math.pi * pitch / RATE
        shape = min(1, i / (0.012 * RATE)) * (1 - t) ** 0.7 * min(1, (n - i) / (0.02 * RATE))
        tone = math.sin(phase) + 0.28 * math.sin(2 * phase + 0.4) + 0.1 * math.sin(3 * phase)
        out.append(loud * shape * tone)
    return out

def pause(length):
    return [0.0] * int(length * RATE)

SOUNDS = {
    "idle1": voice(700, 1060, 0.13) + pause(0.05) + voice(980, 790, 0.17, 0.01),
    "idle2": voice(880, 920, 0.07, loud=0.8) + pause(0.05) + voice(1040, 1090, 0.07, loud=0.9) + pause(0.05) + voice(1310, 1420, 0.13),
    "idle3": voice(640, 720, 0.24, 0.02, 0.8) + voice(720, 610, 0.3, 0.025, 0.7),
    "idle4": voice(1150, 820, 0.09) + pause(0.03) + voice(820, 1240, 0.16, 0.01),
    "happy": voice(784, 830, 0.08) + pause(0.02) + voice(988, 1040, 0.08) + pause(0.02) + voice(1175, 1240, 0.08) + pause(0.02) + voice(1480, 1680, 0.3, 0.03),
    "bye": voice(1180, 1000, 0.13) + pause(0.06) + voice(880, 600, 0.3, 0.02),
}
os.makedirs(OUT, exist_ok=True)
for name, samples in SOUNDS.items():
    top = max(map(abs, samples))
    # One channel, or the game couldn't tell where a sound comes from.
    with wave.open(f"{OUT}/{name}.wav", "wb") as f:
        f.setnchannels(1); f.setsampwidth(2); f.setframerate(RATE)
        f.writeframes(b"".join(struct.pack("<h", int(v / top * 24000)) for v in samples))
