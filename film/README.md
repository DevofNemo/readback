# The film

`make.mjs` films the pages in `docs/` into a piece of about two minutes at 25 frames a second.

The site serves a smaller copy of it, `docs/film.mp4`. The film shows the site as it was on the day it was filmed: compare the result hash
on screen with the one at the foot of the report page.

Every frame shows the pages in `docs/`, with real clicks and typing sent by the script. The run on
screen is the page's replay of the recorded run. A fake clock steps it frame by frame, so its speed
is not the speed of a real run.

```
node film/make.mjs
ffmpeg -y -framerate 25 -i film/frames/f%05d.jpg \
  -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -movflags +faststart \
  film/readback.mp4
```

Needs playwright and a Chromium. Point `READBACK_CHROME` at the binary if the
default path is wrong.

Three things on the page have to be handled for the camera:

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

Two things to measure after a change to the mix:

- The share of energy above 1.2 kHz. With too little, laptop speakers sound muffled.
- Whether each click can be heard through the music. Each one carries two short high components.

```
python3 film/score.py
ffmpeg -y -framerate 25 -i film/frames/f%05d.jpg -i film/score.wav \
  -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -shortest -movflags +faststart film/readback.mp4
```

The copy the site serves:

```
ffmpeg -y -i film/readback.mp4 -vf scale=1440:-2 -c:v libx264 -preset veryslow -crf 28 \
  -c:a aac -b:a 96k -movflags +faststart docs/film.mp4
```
