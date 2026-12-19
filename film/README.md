# The film

`make.mjs` films the published site into a ninety second piece at 25 frames a second.

The site links the result, so a re-film has to be uploaded to replace what is linked.
Until it is, the published video shows whatever the site looked like when it was last
filmed: the corpus digest in the sidebar is the quickest way to tell, since it is on
screen for most of the piece and changes whenever the corpus does.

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

## The score

`score.py` composes the music and the effects against `marks.json`, which the
capture writes with the frame every act and every click landed on. So the music
is written to the cut rather than a loop stretched under it. Everything is
synthesised: no sample, no library, nothing borrowed. A minor at 96 BPM, which
puts a bar at 2.5 seconds.

The arrangement follows the argument: sparse while the problem is stated, a
pulse once the run starts, fullest where the evidence is strongest, thinner
where the viewer is invited to try it, resolving at the end.

Two things were caught by measuring the output rather than by listening, which
is worth writing down because the same measurements will catch them again:

- The first mix put 92 percent of its energy below 400 Hz and almost nothing
  above 1.2 kHz. On a laptop speaker that is a blanket over the whole piece.
  Opening the pad filter, brightening the figure, raising the hats and adding a
  high shelf spread it across the band.
- Half the effects were swallowed by the arrangement. The body of a click is
  not what the ear locates in time; the bright part is. Each one now carries
  two short high components above its body.

```
python3 film/score.py
ffmpeg -y -framerate 25 -i film/frames/f%05d.jpg -i film/score.wav \
  -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -shortest -movflags +faststart film/readback.mp4
```
