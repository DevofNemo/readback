#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Readback
"""Draw docs/social.png, the image a link preview shows.

Run by hand, not by the build. The card carries nothing that can go stale:
the mark, the name and the one-line description, all of which hold as long as
the project does. That is deliberate. Every other published figure in this
repository is checked by the release chain against the file that measures it,
and a number baked into a PNG could not be. So the card has no numbers, and
the release chain has nothing to check here beyond the file existing and the
page pointing at it.

The design is the logo's: a terminal window, its three dots, and the green
prompt chevron with the orange one turning back. Colours are sampled from
docs/logo.png and from the site's own palette in src/shell.mjs.

    pip install cairocffi && python3 generate/social-card.py
"""
import cairocffi as cairo
import math

W, H = 1200, 630
DESK = (0x09 / 255, 0x0a / 255, 0x0e / 255)
WIN = (0x0f / 255, 0x12 / 255, 0x19 / 255)
BAR = (0x1e / 255, 0x23 / 255, 0x2e / 255)
EDGE = (0x28 / 255, 0x2b / 255, 0x30 / 255)
GREEN = (0x59 / 255, 0xca / 255, 0x6b / 255)
ORANGE = (0xfa / 255, 0x8c / 255, 0x33 / 255)
RED = (0xfa / 255, 0x6b / 255, 0x54 / 255)
AMBER = (0xfa / 255, 0xbd / 255, 0x42 / 255)
FG = (0xdc / 255, 0xe1 / 255, 0xe6 / 255)
DIM = (0x8a / 255, 0x92 / 255, 0xa3 / 255)


def rounded(ctx, x, y, w, h, r):
    ctx.new_sub_path()
    ctx.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    ctx.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    ctx.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    ctx.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    ctx.close_path()


surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, W, H)
ctx = cairo.Context(surface)

ctx.set_source_rgb(*DESK)
ctx.paint()

# The window, inset so the card reads as a screen and not as a flat banner.
WX, WY, WW, WH = 64, 56, W - 128, H - 112
rounded(ctx, WX, WY, WW, WH, 18)
ctx.set_source_rgb(*WIN)
ctx.fill_preserve()
ctx.set_source_rgb(*EDGE)
ctx.set_line_width(2)
ctx.stroke()

# Title bar, clipped to the window's top corners.
ctx.save()
rounded(ctx, WX, WY, WW, WH, 18)
ctx.clip()
ctx.rectangle(WX, WY, WW, 58)
ctx.set_source_rgb(*BAR)
ctx.fill()
ctx.restore()
ctx.set_source_rgb(*EDGE)
ctx.set_line_width(2)
ctx.move_to(WX, WY + 58)
ctx.line_to(WX + WW, WY + 58)
ctx.stroke()

for i, colour in enumerate((RED, AMBER, GREEN)):
    ctx.arc(WX + 32 + i * 30, WY + 29, 8, 0, 2 * math.pi)
    ctx.set_source_rgb(*colour)
    ctx.fill()

# The mark: the prompt chevron, then the one turning back.
ctx.set_line_width(26)
ctx.set_line_cap(cairo.LINE_CAP_ROUND)
ctx.set_line_join(cairo.LINE_JOIN_ROUND)
MX, MY = 132, 330
ctx.set_source_rgb(*GREEN)
ctx.move_to(MX, MY - 52)
ctx.line_to(MX + 48, MY)
ctx.line_to(MX, MY + 52)
ctx.stroke()
# The arrow keeps the logo's proportions: a head about half the length of the
# shaft behind it. Drawn shorter first, it read as a chevron with a nub.
ctx.set_source_rgb(*ORANGE)
ctx.move_to(MX + 182, MY - 52)
ctx.line_to(MX + 130, MY)
ctx.line_to(MX + 182, MY + 52)
ctx.stroke()
ctx.move_to(MX + 136, MY)
ctx.line_to(MX + 250, MY)
ctx.stroke()

ctx.select_font_face('Inter', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
ctx.set_font_size(92)
ctx.set_source_rgb(*FG)
ctx.move_to(420, 318)
ctx.show_text('Readback')

ctx.select_font_face('Inter', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
ctx.set_font_size(34)
ctx.set_source_rgb(*DIM)
ctx.move_to(424, 374)
ctx.show_text('A conformance test kit for software')
ctx.move_to(424, 418)
ctx.show_text('that reads the Stellar ledger')

ctx.select_font_face('DejaVu Sans Mono', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
ctx.set_font_size(24)
ctx.set_source_rgb(*DIM)
ctx.move_to(132, 500)
ctx.show_text('devofnemo.github.io/readback')

surface.write_to_png('docs/social.png')
print('wrote docs/social.png')
