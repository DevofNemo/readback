# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Readback
"""The score, written to the cut rather than laid under it.

film/marks.json carries the frame each act and each click landed on, so the
music is composed against those times instead of a loop being stretched to fit.
Everything here is synthesised: no sample, no library, nothing borrowed.

A minor, 96 BPM, which puts a bar at 2.5 seconds and 36 bars across the piece.
The arrangement follows the argument: sparse and uneasy while the problem is
stated, a pulse once the run starts, fullest where the evidence is strongest,
thinner where the viewer is being invited to try it, and resolving at the end.

python3 film/score.py   ->  film/score.wav
"""

import json
import os
import numpy as np
from scipy.io import wavfile

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))

marks = json.load(open(os.path.join(HERE, "marks.json")))
FPS = marks["fps"]
DUR = marks["frames"] / FPS
AT = {m["name"]: m["frame"] / FPS for m in marks["marks"]}

n = int(DUR * SR)
t = np.arange(n) / SR
left = np.zeros(n)
right = np.zeros(n)

BPM = 96.0
BEAT = 60.0 / BPM
BAR = BEAT * 4


def place(buf, start, sig, gain=1.0, pan=0.0):
    """Mix a signal in at a time, with equal-power panning."""
    i = int(start * SR)
    if i >= n:
        return
    s = sig[: max(0, n - i)]
    a = np.sqrt((1.0 - pan) / 2.0)
    b = np.sqrt((1.0 + pan) / 2.0)
    buf[0][i : i + len(s)] += s * gain * a
    buf[1][i : i + len(s)] += s * gain * b


def env(length, attack, decay, sustain=0.0, release=None):
    m = int(length * SR)
    e = np.zeros(m)
    a = int(attack * SR)
    d = int(decay * SR)
    r = int((release if release is not None else 0.02) * SR)
    a, d = max(a, 1), max(d, 1)
    e[:a] = np.linspace(0, 1, a)
    e[a : a + d] = np.linspace(1, sustain, min(d, m - a))
    if sustain > 0:
        hold = m - a - d - r
        if hold > 0:
            e[a + d : a + d + hold] = sustain
            e[a + d + hold :] = np.linspace(sustain, 0, m - a - d - hold)
    return e[:m]


def note(freq, length, kind="tri", detune=0.0):
    m = int(length * SR)
    x = np.arange(m) / SR
    f = freq * (1 + detune)
    p = 2 * np.pi * f * x
    if kind == "sine":
        return np.sin(p)
    if kind == "tri":
        return 2 / np.pi * np.arcsin(np.sin(p))
    if kind == "saw":
        return 2 * (f * x - np.floor(0.5 + f * x))
    return np.sign(np.sin(p))


def lowpass(x, cutoff):
    """One-pole, enough for taking the edge off a saw."""
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.zeros_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc
        y[i] = acc
    return y


def pad(freq, length, voices=4):
    out = np.zeros(int(length * SR))
    for v in range(voices):
        out += note(freq, length, "saw", detune=(v - voices / 2) * 0.004)
    out = lowpass(out / voices, 2600)
    return out * env(length, length * 0.35, length * 0.2, 0.75, length * 0.4)


# A minor: A2 110, C 130.81, D 146.83, E 164.81, G 196
A2, C3, D3, E3, G3 = 110.0, 130.81, 146.83, 164.81, 196.0
A3, C4, D4, E4, G4, A4 = 220.0, 261.63, 293.66, 329.63, 392.0, 440.0

buf = (left, right)

# ---- the drone, present throughout, breathing with the acts ---------------
drone = note(A2 / 2, DUR, "sine") * 0.5 + note(A2, DUR, "sine") * 0.32
shape = np.interp(
    t,
    [0, AT["2"], AT["3"], AT["4"], AT["5"], AT["6"], AT["7"], AT["8"], DUR],
    [0.30, 0.46, 0.60, 0.72, 0.50, 0.58, 0.66, 0.50, 0.0],
)
drone *= shape
place(buf, 0, drone, 0.11, -0.08)
place(buf, 0.013, drone, 0.10, 0.10)

# ---- pads, one chord an act ------------------------------------------------
chords = [
    (0.0, [A3, C4, E4], 0.15),
    (AT["2"], [A3, D4, E4], 0.19),
    (AT["3"], [G3, C4, E4], 0.22),
    (AT["4"], [A3, C4, G4], 0.24),
    (AT["5"], [E3, A3, C4], 0.17),
    (AT["6"], [D3, G3, C4], 0.19),
    (AT["7"], [A3, E4, A4], 0.22),
    (AT["8"], [A3, C4, E4, A4], 0.26),
]
for i, (start, freqs, gain) in enumerate(chords):
    end = chords[i + 1][0] if i + 1 < len(chords) else DUR
    length = max(1.5, end - start + 1.2)
    for j, f in enumerate(freqs):
        place(buf, start, pad(f, length), gain / len(freqs) * 0.95,
              -0.5 + j / max(1, len(freqs) - 1))

# ---- the pulse, from the run onward ---------------------------------------
def kick(length=0.26):
    x = np.arange(int(length * SR)) / SR
    f = 110 * np.exp(-x * 26) + 44
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-x * 11)
    click = (np.random.default_rng(5).standard_normal(len(x))
             * np.exp(-x * 220) * 0.35)
    return body * 0.8 + click


def hat(length=0.055, bright=7000):
    m = int(length * SR)
    x = np.random.default_rng(7).standard_normal(m)
    x = x - lowpass(x, bright)
    return x * np.exp(-np.arange(m) / SR * 70)


beat = AT["2"]
while beat < AT["8"]:
    # Louder where the evidence is, quieter where the viewer is invited in.
    if beat < AT["3"]:
        g = 0.30
    elif beat < AT["5"]:
        g = 0.46
    elif beat < AT["6"]:
        g = 0.30
    elif beat < AT["7"]:
        g = 0.36
    else:
        g = 0.30
    place(buf, beat, kick(), g)
    place(buf, beat + BEAT / 2, hat(), g * 0.55, 0.25)
    place(buf, beat + BEAT / 4, hat(0.03), g * 0.20, -0.3)
    place(buf, beat + BEAT * 3 / 4, hat(0.03), g * 0.20, 0.3)
    beat += BEAT

# ---- the arpeggio, the moving part ----------------------------------------
figure = [A3, C4, E4, D4, E4, G4, E4, C4]
step = BEAT / 2
pos = AT["2"] + BAR
k = 0
while pos < AT["8"] - 0.4:
    # Act 5 invites the viewer to try it, so the arrangement thins out there.
    # Cutting the figure entirely read as the music stopping, so it keeps a
    # quarter of its notes instead of none.
    quiet = AT["5"] <= pos <= AT["6"]
    if (not quiet) or k % 4 == 0:
        f = figure[k % len(figure)]
        if AT["4"] <= pos < AT["5"]:
            f *= 2 if (k % 8 == 0) else 1
        body = lowpass(note(f, step * 1.7, "saw"), 5200)
        top = note(f * 2, step * 1.7, "tri") * 0.45
        a = (body + top) * env(step * 1.7, 0.004, step * 1.5)
        g = 0.20 if pos < AT["3"] else (0.27 if pos < AT["5"] else 0.22)
        if quiet:
            g *= 0.6
        place(buf, pos, a, g, -0.3 + 0.6 * ((k % 4) / 3))
        # a short echo, so it does not sit dry on top of the pad
        place(buf, pos + step * 0.75, a, g * 0.3, 0.3 - 0.6 * ((k % 4) / 3))
    pos += step
    k += 1

# ---- a riser into each act ------------------------------------------------
def riser(length=1.4):
    m = int(length * SR)
    x = np.random.default_rng(3).standard_normal(m)
    out = np.zeros(m)
    acc = 0.0
    for i in range(m):
        c = 300 + 5200 * (i / m) ** 2
        a = np.exp(-2 * np.pi * c / SR)
        acc = (1 - a) * x[i] + a * acc
        out[i] = x[i] - acc
    return out * (np.linspace(0, 1, m) ** 2.2)


for name in ["2", "3", "4", "6", "7", "8"]:
    place(buf, max(0, AT[name] - 1.3), riser(), 0.055)

# ---- the marks that are events, not acts ----------------------------------
def tick(freq=1760, length=0.07):
    return note(freq, length, "sine") * env(length, 0.002, length * 0.9)


def thunk(freq=180, length=0.5):
    x = np.arange(int(length * SR)) / SR
    return np.sin(2 * np.pi * freq * x) * np.exp(-x * 9)


# typing: one small click a character, across the range it was typed over
if "type:start" in AT and "type:end" in AT:
    span = AT["type:end"] - AT["type:start"]
    chars = 22
    rng = np.random.default_rng(11)
    for i in range(chars):
        p = AT["type:start"] + span * (i / chars)
        place(buf, p, tick(2400 + rng.integers(-320, 320), 0.030), 0.15,
              float(rng.uniform(-0.2, 0.2)))

# These sit under a busy arrangement, so the body alone was swallowed. The
# bright part is what carries a click: it is the part the ear locates in time.
for name, freq, gain in [("click:grade", 440, 0.15), ("click:unsupported", 330, 0.14),
                         ("click:lint", 392, 0.19), ("click:replay", 523, 0.14)]:
    if name in AT:
        place(buf, AT[name], thunk(freq * 0.5), gain)
        place(buf, AT[name] + 0.015, tick(freq * 4, 0.07), gain * 0.9, 0.15)
        place(buf, AT[name] + 0.055, tick(freq * 6, 0.05), gain * 0.45, -0.15)

if "ring:on" in AT:
    place(buf, AT["ring:on"], thunk(110, 0.9), 0.20)
    place(buf, AT["ring:on"], riser(0.5), 0.09)
    place(buf, AT["ring:on"] + 0.03, tick(1320, 0.22), 0.13, 0.2)

# ---- the close -------------------------------------------------------------
for j, f in enumerate([A2, A3, C4, E4, A4]):
    place(buf, AT["8"], pad(f, DUR - AT["8"] + 0.6, voices=5), 0.075,
          -0.6 + 0.3 * j)

# ---- mix -------------------------------------------------------------------
mix = np.vstack(buf).T

# a gentle fade either end, and a limiter so nothing clips
fade = int(0.9 * SR)
mix[:fade] *= np.linspace(0, 1, fade)[:, None]
out_fade = int(2.2 * SR)
mix[-out_fade:] *= np.linspace(1, 0, out_fade)[:, None]

# The first mix put 92 percent of its energy below 400 Hz and almost nothing
# above 1.2 kHz, which on a laptop speaker is a blanket over the whole piece.
# A high shelf opens it, and a gentle high-pass takes out sub energy no
# viewer's speaker will reproduce anyway.
def shelf(x, cutoff=2400, amount=1.0):
    return x + (x - lowpass(x, cutoff)) * amount


def highpass(x, cutoff=52):
    return x - lowpass(x, cutoff)


for ch in range(2):
    mix[:, ch] = highpass(shelf(mix[:, ch], 2200, 1.5), 50)

peak = np.max(np.abs(mix))
mix = np.tanh(mix / max(peak, 1e-9) * 1.25) * 0.82

wavfile.write(os.path.join(HERE, "score.wav"), SR, (mix * 32767).astype(np.int16))
print(f"score.wav  {DUR:.1f}s  peak before limit {peak:.2f}")
