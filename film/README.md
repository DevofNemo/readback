# The film

`make.mjs` films the published site into a 35 second piece at 25 frames a second.

Nothing in it is a mockup. Every frame is `docs/`, driven by real clicks and real
typing, with the page's own replay animation stepped by a fake clock so the result
is frame-accurate rather than whatever the machine managed that second.

```
node film/make.mjs
ffmpeg -y -framerate 25 -i film/frames/f%05d.jpg \
  -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -movflags +faststart \
  film/readback.mp4
```

Needs playwright and a Chromium. Point `READBACK_CHROME` at the binary if the
default path is wrong.

Three things the page does for readers that a camera has to undo, each of which
cost a take:

- Smooth scrolling is an animation, and a frozen clock never advances it, so
  every `scrollTo` did nothing at all until it was turned off.
- Playwright's own click waits for an element to stop moving between animation
  frames, which under a frozen clock never happens. Clicks and typing are
  dispatched from inside the page instead.
- The run restarts whenever its console scrolls back into view, so the counters
  were still climbing under the closing captions. Skip is pressed after the
  scroll lands, because the scroll is what re-triggers it.
