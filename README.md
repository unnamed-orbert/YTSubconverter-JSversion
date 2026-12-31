# ytsubconverter-js

**Use it online:** https://petekamusic.com.br/

JavaScript port (Node.js 18+, ESM, no dependencies) of
[YTSubConverter](https://github.com/arcusmaximus/YTSubConverter), which converts subtitles
to YouTube's `.ytt` (srv3) format, preserving colors, positions, shadows, karaoke, etc.

Current version: **YTSubConverter JS 1.18.0**, based on YTSubConverter 1.6.6 (shown in the page footer).

The goal is to produce **exactly** the same file as the original C# program. That's why the
code reproduces .NET details: `float` arithmetic (via `Math.fround`), the banker's rounding
of `Math.Round`, the .NET Framework's `DateTime.AddMilliseconds` and the seeded `System.Random`.

The bug fixes, the SAMI trick and the extra formats (json3, WebVTT, YouTube's TTML, detection by content) were also
taken back to a fork of the C# program, [unnamed-orbert/YTSubConverter](https://github.com/unnamed-orbert/YTSubConverter)
(Windows app, Portuguese interface, `--fade-shadow` and `--sami`); see its "Changes in this fork" section. The
rate/fps options exist only here.

## Usage

```sh
node bin/ytsubconverter.js subtitle.srt          # generates subtitle.ytt
node bin/ytsubconverter.js subtitle.ass output.ytt
node bin/ytsubconverter.js subtitle.ytt          # generates subtitle.srt
node bin/ytsubconverter.js subtitle.srt output.ass   # .ass with the default YT* styles
node bin/ytsubconverter.js subtitle.json3 output.ass # YouTube json3 to .ass (or output.ytt)
node bin/ytsubconverter.js subtitle.json3 output.srt # clean .srt, one line per sentence (see below)
node bin/ytsubconverter.js timedtext.ttml output.srt # YouTube TTML (fmt=ttml) to a clean .srt (or .ytt/.ass)
node bin/ytsubconverter.js subtitle.ass output.ttml  # writes TTML
node bin/ytsubconverter.js timedtext.vtt output.srt  # YouTube WebVTT (fmt=vtt) to a clean .srt (or .ytt/.ass)
node bin/ytsubconverter.js subtitle.ass output.vtt   # writes WebVTT
```

The input format is detected **from the content** (`src/detect.js`), not the extension: a json3
downloaded as `timedtext` with no extension, or a `.ytt` saved as `.txt`, work the same way in the CLI and
on the web page. The extension is only used when the content isn't recognized. If no output is given, the CLI never
overwrites the input (if the names would collide, it writes `nome.convertido.ext`).

Main options (all of them are in `node bin/ytsubconverter.js --help` and in the
[command line table](https://petekamusic.com.br/documentacao/#en-cli) of the documentation):

- `--fade-sombras[=40]`: in fades, removes the shadow/outline once the text opacity falls below the percentage, so the
  text fades out alone instead of leaving a dark trail ("true fade"; YouTube has no shadow opacity).
- `--modo-original`: turns the [tag hierarchy](#tag-hierarchy-fade--karaoke--chroma) off.
- `--sem-quebra`, `--bordas`: workarounds for the current player near the screen edges (see below).
- `--camadas=N`, `--sem-onda-alpha`, `--sem-animacao-fs`, `--sem-tremor`, `--sem-animacao-cor`, `--sem-chroma`,
  `--estatica`, `--quadros=N`: make the file lighter; `--fps=N|auto`, `--fps-alvo=80`, `--duracao=m:ss`: smoother
  animations (all experimental, see below).
- `--sami`: bold/underline on the mobile app (experimental, see below).
- `--manter-duplicacao`, `--corrigir-duplicacao`, `--interpretar-tags`: `.srt`/`.json3` cleanup (see below).
- `--recuperar-tags [--raio-captura=40]`: rebuild the `.ass` tags from a `.ytt`/`.json3` (see below).

```js
import { SrtDocument, YttDocument } from './src/index.js';
const ytt = new YttDocument(SrtDocument.parse(srtText)).save();
const doc = YttDocument.parse(yttText); // reads .ytt/.srv3 (undoes the writer's tricks)
```

## Web page

The page is hosted at **https://petekamusic.com.br/**: open it in the browser, no installation needed.

To link the page in a specific language, add `?lang=pt`, `?lang=en`, `?lang=es` or `?lang=fr` (for example
https://petekamusic.com.br/?lang=en). Search engines find the page through `robots.txt` and `sitemap.xml` at the root;
when adding a new page, list it in `sitemap.xml`. The documentation has an indexable URL per language
(`/documentacao/`, `/en/documentation/`, `/es/documentacion/`, `/fr/documentation/`); the last three are
generated from `documentacao/index.html` by `node documentacao/gerar-paginas-idioma.mjs`, so edit the
documentation there and rerun the generator instead of editing the generated pages.

`index.html` is a simple page: drag in an `.srt`, `.sbv` or `.ass` subtitle and download the `.ytt`
(or `.srt`). It runs entirely in the browser using the same modules from `src/`, with no server
and without sending the file anywhere.

After converting (or when you drop in a `.ytt`/`.srv3` directly), the page shows a **preview**: the subtitles
drawn in a 16:9 area with position, font, size, colors, background, outline/shadow, karaoke, ruby and
vertical text, with play/pause and a timeline. Drag a video onto the page (alone or together with the subtitles)
or click "Drop a video or audio file here or click to choose" to see the subtitles on top of it, including in fullscreen ("Fullscreen" button, F key or double-click). An audio file (MP3, M4A, WAV, FLAC, OGG/Opus…) works too: the subtitles play along with it. A YouTube video works as well: paste its link in "Or use a YouTube video" below the preview (or paste/drop the link anywhere on the page) and it plays through the embedded player (`web/youtubeEmbed.js`, IFrame Player API) with YouTube's own captions off; videos whose owner blocked embedding can't be used. The preview reads the generated `.ytt` itself (`web/preview.js`) and is an approximation
of the YouTube player; tricks that depend on exactly how YouTube renders things (for example, multiple
shadows on the same line) may look slightly different. Videos are recognized by their content
(`web/videoFile.js`), so a video dropped together with subtitles is never treated as a subtitle.

Under the preview there are also two simulations that only change the preview, never the downloaded file:

- **Simulate the YouTube subtitle editor**: the editor doesn't deal with `.ass` tags but with the `.ytt` XML, and saving
  there loses the `<head>`. The lines stay, but simple styles lose their properties. *Remove positions* (`<wp>`),
  *Remove window styles* (`<ws>`), *Remove styles* (`<pen>`) and *Remove all* (`src/youtubeEditor.js`). Without
  `<wp>`, lines go to the default window at the bottom center and the player **stacks** simultaneous lines (oldest on
  top) instead of overlapping them; the preview draws that collision too.
- **Simulate uploading the .srt/.sbv to YouTube** (`SrtDocument.parse(text, { youtube: true })`): YouTube only
  understands `<b>`, `<i>`, `<u>` and sometimes `<font color>`; `.ass` tags (`{\an8}`, `{\pos}`…) stay as literal text;
  if the entry has other tags (`<ws>`, `<wp>`…) even `<b>` stays as text; and a timing line with something after the
  times (`X1:… Y1:…`) drops the entry. Rules deduced from the .json3 YouTube returned for one test .srt.

To host your own copy: because it uses JavaScript modules, the page must be opened over HTTP, not by double-clicking the file:

- **GitHub Pages:** under *Settings → Pages*, choose *Deploy from a branch*, branch `main`, folder `/ (root)`.
  The page will be at `https://<user>.github.io/<repository>/`.
- **Locally:** run `npx serve .` (or `python3 -m http.server`) in the project folder and open the address shown.

**Your YouTube channel's subtitles** (experimental; `web/youtubePanel.js`, `web/captionHistory.js`): a panel below the
drop area that uses the YouTube Data API straight from the browser (OAuth client ID from the user's own Google Cloud
project). Paste a playlist or video link, list a video's tracks and download (opens in the converter), replace,
delete or upload a new track. Before replacing or deleting, the current track is saved in a history kept in
IndexedDB, since YouTube keeps no previous version. A quota calculator shows the 10,000 daily units left. The API
only reaches videos the signed-in account can edit; for another channel's video there's a bookmarklet that saves the
`.json3` the player loaded, using no quota.

The full documentation (formats, every tag, the options, the CLI and the limitations) is at
[`/documentacao`](https://petekamusic.com.br/documentacao/) (`documentacao/index.html`), also in the 4 languages.

The page is available in Portuguese, English, Spanish and French (`web/i18n.js`). The initial language is the
browser's (other languages fall back to English); it can be changed with the selector at the top and is saved in the browser.

## Status

| Format | Read | Write |
|---|---|---|
| .srt | ✅ | ✅ |
| .sbv | ✅ | — (the original doesn't write it either) |
| .ytt / .srv3 | ✅ | ✅ |
| .ass | ✅ | ✅ (without the "visual" mode of `VisualizingAssDocument`) |
| .json3 (YouTube) | ✅ (extra, not in the original) | — |
| .ttml / .dfxp | ✅ (extra) | ✅ (extra) |
| .vtt (WebVTT) | ✅ (extra) | ✅ (extra) |

### json3

`json3` is the format the YouTube player downloads (`/api/timedtext?...&fmt=json3`). It has the same
content as srv3/.ytt in JSON form (`pens`, `wsWinStyles`, `wpWinPositions`, `events` with `segs`), so
`src/formats/json3.js` translates the JSON to srv3 and uses the .ytt reader, which undoes
YTSubConverter's tricks (padding spaces, the extra copy for dark text, etc.). Files saved as
`subtitle.json3.txt`, or with another extension, are recognized by their content.

### TTML

TTML (`.ttml`/`.dfxp`, also served by YouTube at `/api/timedtext?...&fmt=ttml`) is read and written
(`src/formats/ttml.js`, an extra). Like json3, it is translated to srv3 and read by the .ytt reader. YouTube's
TTML is a hack on top of .ytt: positions, shadows, outline, karaoke and size are dropped, and each shadow layer
becomes an identical copy of the line (the copies are dropped on reading). Styles (`<style>` references,
inline `tts:*`, inheritance), regions (become positions), clock/offset/frame/tick times and `<span begin>`
(karaoke) are supported. A TTML that YouTube made from a YTSubConverter .ytt (sdp-us profile + zwsp padding) gets its
hidden text back: pure black text and the #A0AAB4 padding become invisible again and there is no box (YouTube
always writes `backgroundColor="black"`). Simultaneous lines are treated as stacked by the duplication fix, as in a .srt.

### WebVTT

WebVTT (`.vtt`, also served by YouTube at `/api/timedtext?...&fmt=vtt`) is read and written (`src/formats/vtt.js`,
an extra), the same way as TTML: translated to srv3 and read by the .ytt reader. YouTube's VTT keeps colors
(`c.colorRRGGBB` classes with `::cue` rules in a `Style:` header), bold/italic/underline and a rough position (top or
bottom via `line:0%`, the column via `position`/`align`, with the .ytt `ah` written as is); opacity, shadows,
outline, size and font are dropped. Reading supports `STYLE` blocks (`::cue`, `::cue(.class)`, `::cue(c.class)`,
`::cue(b)`, `::cue(#id)`, `::cue(v[voice=...])` with color/background with transparency, font, size and
`text-shadow`), the default color classes, `<c> <b> <i> <u> <v> <lang> <ruby>/<rt>`, `<00:01.500>` timestamps
inside a cue (karaoke), entities, `line`/`position`/`align` settings and `REGION`s (become positions). A VTT that
YouTube made from a YTSubConverter .ytt (zwsp padding) gets its hidden text back (#A0AAB4 zwsp and black text
invisible, no box), and identical consecutive cues are dropped. Writing produces a `STYLE` block with one class per
style, `<b>/<i>/<u>`, `line`/`position`/`align` for the anchor, `<ruby><rt>` and timestamps for karaoke.

### Fix massive duplication

A .json3/.ytt full of styles and animation (`\fade`, `\move`, `\t`, karaoke, multiple shadows) repeats the
same sentence across hundreds of lines, one per frame. When converting .json3/.ytt to **.srt**, `src/dedup.js`
merges these copies into one line per sentence, like Carlos's "YTT → SRT" tool (it's a port of it, and the .srt
output is identical to the tool's): it groups by on-screen position (20% grid), merges frames with the same text (or text that
grows) separated by less than 200 ms, discards sentences shorter than 300 ms, keeps the lower one when
they overlap and closes gaps of up to 500 ms.

It also works on a `.srt`/`.sbv` with massive duplication (at least 30% of the entries repeat a recent one, as
in a `.srt` exported from a heavy `.ytt`): for that input it applies to **every** output, not just `.srt`.

This is automatic for .srt output (on the page, the "Fix massive duplication" checkbox is checked by default). To
turn it off: uncheck the box, or use `--manter-duplicacao` in the CLI. For .ytt/.ass output from a .json3/.ytt the
subtitles are left untouched (the frames are the animation), unless you use `--corrigir-duplicacao` in the CLI.

### Interpret .ass/.ytt tags inside a .srt/.sbv

Off by default (a checkbox on the page, `--interpretar-tags` in the CLI; `src/srtTags.js`). For a `.srt`/`.sbv` with
`.ass` tags (`{\an8}`, `{\pos}`, `{\c}`, `{\fad}`…) or `.ytt` tags (`<wp>`, `<ws>`, `<p>`) in the text, which YouTube shows
as text. When on, the `.srt` becomes an `.ass`: `.ass` tags apply, `<b>`/`<i>`/`<u>`/`<font color>` become the equivalent
tags, and `.ytt` ids become styles with the same name (`wp="2"` becomes the style `wp2`, a copy of Default, to adjust in
Aegisub). With `.ass` output you get that `.ass`; with `.ytt` output the effects are converted.

### Tag hierarchy (fade + karaoke + chroma)

In the original, `\fad`/`\fade` and `\ytkt(Fade)` karaoke leave the shadow/outline opaque while the text fades,
because .ytt has no shadow opacity. With the tag hierarchy (off by default on the page since 1.9.0, on by default in the CLI; `--modo-original`
turns it off there) the tags compose instead of cancelling each other: while fading, the outline color moves to the text color and,
below 40% (adjustable), the outline is removed and the text fades alone, like libass. See
[docs/hierarquia-de-tags.md](docs/hierarquia-de-tags.md).

**Padding without line breaks** (`--sem-quebra` in the CLI, a checkbox on the page; off by default, experimental):
the converter surrounds every line with invisible padding (zero-width spaces and a space) to work around old
YouTube bugs. YouTube now shrinks the maximum width of subtitles that get close to the left/right edge of the
screen, and that padding wraps onto lines of its own, so the subtitle gets taller and jumps (mostly `\an5`, and
lines moving with `\move`). With this option the padding uses a word joiner (U+2060) and a no-break space, so it
never wraps; only the spaces of the text itself can.

**Anchor on the edge side** (`--bordas` in the CLI, a checkbox on the page; off by default, experimental): YouTube's
player (captions.js, 2026) now limits each caption window's `max-width` by the room left to the screen edge, measured
from the anchor point (`l = ah * 0.96 + 2`): left anchor `98 - l`, right anchor `l - 2`, center `2 * min(l - 2, 98 - l)`.
A centered subtitle touching the edge (e.g. a vertical column of letters with `\an2` at x = 48 px) gets under 2% of
width, so it wraps at every break point and grows upward. With this option, when the estimated text width doesn't fit,
the `wp` anchor moves to the edge side and `ah` is shifted so the text stays where it was; the window justification
(`ws`) keeps the original anchor, so multi-line text stays centered.

**Rate calculator** (top of the preview's debug area; `src/rate.js`, `web/ratePanel.js`): `.ytt` and json3 size,
`<p>`/`<s>`/`<pen>`/`<ws>`/`<wp>` counts, the compressed json3 in bits per second of video against the recommended 10240 bits/s browser
limit from the original README, the events-per-second peak and the heaviest 10 s stretches. Type the video length if
the video is longer than the subtitles.

**Lighter file for subtitles with effects** (experimental, off by default): the original README says YouTube's browser
player drops a `.ytt` whose compressed json3, in bits, divided by the video length in seconds goes over 10240 (see the
rate calculator in the debug area). In tests on 2026-12-04 that limit wasn't actually enforced: above it the subtitles
*may not work*, loading slowly or freezing the video page (a 13.8 MB `.ytt`, ~40% over, worked), so the page treats
10240 as a recommendation. The YouTube panel still uploads such files after a warning, and only refuses files over the
API's 100 MB. What weighs most is the same text repeated at the same instant and the frame-by-frame fades.
- *Simultaneous layers* (`--camadas=N` in the CLI, a select on the page): at most N copies of the same text at the
  same time. Copies at the same place (one per shadow type, since a `.ytt` pen has a single edge type) are merged and
  only N shadow types are written (outline first, then soft shadow, hard shadow, bevel); copies close to each other
  (`\ytchroma`, repeated lines) keep the most opaque ones. The bright copy for dark text on Android is dropped too.
- *No `\alpha` wave* (`--sem-onda-alpha`, a checkbox): in a run of frames with the same text at the same place, each
  letter going through an intermediate opacity (for less than 250 ms) jumps to the nearest stable state, so a fade
  becomes a hard cut in its middle and letter-by-letter/word-by-word reveals still happen at the same moments;
  identical frames are then merged. Color animation, karaoke and movement are kept.
- *No `\fs` animation* (`--sem-animacao-fs`, a checkbox): animated `\fs`/`\fscx`/`\fscy` change the `sz` of every
  frame, and each size is a new pen. In a run of frames with the same text at the same place, each letter keeps the
  size it has for the longest time (in a continuous growth, the final one); identical frames are then merged.
- *No shake* (`--sem-tremor`, a checkbox): the same text in consecutive frames whose position goes back and forth
  (at least two direction changes, within 5% of the screen) stays still at the median position. A `\move` doesn't change.
- *No fast color animation* (`--sem-animacao-cor`, a checkbox): in a run of frames with the same text at the same
  place, each letter state lasting less than 250 ms becomes the previous stable state (or the next one); a letter that
  never stops changing keeps the state that lasts longest. Rainbow cycling, `\ytchroma` colors and short color `\t`
  stop; `\k` karaoke still switches at the same moment.
- *No `\ytchroma`* (`--sem-chroma`, a checkbox): removes the colored copies of the effect (no outline,
  semi-transparent, pure red/green/blue). A line that only exists as those copies disappears too.
- *Static subtitle* (`--estatica`, a checkbox): the same text at the same place becomes a single frame with each
  letter in the last state it shows (no karaoke, reveal or color/size animation). The strongest cut.
- *Animation frames kept* (`--quadros=N`, a number on the page): the same text in consecutive short frames (< 150 ms)
  keeps about N% of the frames, evenly spread; each removed frame is covered by the previous one. A fine-tuning knob.

With either option on, the rate calculator also shows the rate without them. On a real 3:07 song with effects
(4 shadow types, `\ytchroma`, word-by-word `\alpha` reveal) the compressed json3 went from 184 KB (8023 bits/s) to
106 KB with 2 layers, 65 KB with 1 layer, 124 KB without the `\alpha` wave and 46 KB with 1 layer and no wave
(1992 bits/s); adding no `\fs` animation, 32 KB (1412 bits/s); adding no shake and 70% of the
animation frames, ~1250 bits/s; adding no fast color animation, ~650 bits/s. The code is in `src/formats/yttReduce.js`.

**Smoother animations (experimental, the opposite direction).** The original doesn't use the real video: animation
times live on a fixed pseudo-video (starting on 2000-01-01, 29.97 fps) and it makes one frame every 2 frames of it
(~15 per second) while an animation runs. When the file is still well under the browser limit, *Frames per second in
animations* (`--fps=N`, a select on the page) makes 20, 24 or 30 frames per second on that same grid (30 = every
pseudo-video frame; 20 and 24 alternate 1- and 2-frame steps); the file grows roughly in proportion. 60 is also
accepted, but it leaves the grid (steps of 1000/60 ms) and is untested: it's unknown whether the YouTube player redraws
subtitles more than 30 times per second. `--fps=auto` (and *automatic* on the page) tries 20, 24 and 30 and keeps the
highest that stays under `--fps-alvo=80` percent of 10240 bits/s. That limit divides by the length of the video the
subtitle is uploaded to, so the rate uses `--duracao=m:ss` (on the page: the typed duration or the loaded video); the
conversion itself never uses the video. A `.ytt`/`.json3` doesn't store the animations, so its tags are recovered
(`src/recover/recoverTags.js`) and the `.ytt` is rebuilt, which can differ from the original. Above ~500 bits/s the
subtitle may not show on TV (estimate from tests). The code is in `src/animationFps.js` and
`src/animations/animator.js`.

**Test as a smartphone user** (select under the preview: Android / iPhone, experimental): draws the subtitles with
the mobile limitations the original README documents: the background is always a black rectangle (background color
and transparency are ignored); on Android text transparency is ignored, the font size is always the same and dark
text shows its bright copy; on iOS dark text stays black on black; ruby becomes text in parentheses; sub/superscript
and vertical text are PC only. The rate calculator also shows a TV line: in tests (2026-11-29) a 310 bits/s subtitle showed on TV and the limit
seems to be below 500 bits/s, so it is green up to 310, untested up to 500 and red above (YouTube documents no number
for TV or mobile).

**Compatibility per file** (experimental, `src/compat.js`): for `.ytt`/`.srv3` output, each row of the converted files
list says whether the subtitles work on PC (browser), phone and TV. Rate: 10240 bits/s for PC and phone, 310/500 for TV,
counted up to the end of the last subtitle (on a longer video the rate is lower). Phone readability follows the same
rules as the smartphone test: text with contrast below 3:1 on the black box (e.g. pure blue, or black text, which iPhone
shows black on black) is flagged as unreadable; dark text only readable through a bright outline, transparency that
Android ignores (fades, `\alpha`, invisible text that shows up), colored boxes and PC-only features are warnings.
Bold/underline without the SAMI trick is a phone warning; with it, phone and TV warn that the trick is experimental.

**Bold/underline on phones — SAMI trick** (`--sami`, a checkbox, experimental, off by default; `addSamiTags` in
`src/formats/ytt.js`): the phone apps ignore the pen's `b`/`u`, but parse SAMI tags written in the text
(`&lt;b&gt;`). The converter writes them inside the parenthesis of a ruby group (base = ZWJ, parenthesis = tags, empty
ruby text, empty parenthesis), which browsers hide, and starts the line with an empty `<s></s>` so browsers ignore
the tags (otherwise they become line breaks). Phones have no ruby, so they read the tags. Italic (which may
already work there) goes too. The groups always use the same 3 pens, so the rate goes up only 4–13% on the test files. From [issue #101](https://github.com/arcusmaximus/YTSubConverter/issues/101) of the original,
declined there as a hack: YouTube may fix the behavior and break published subtitles, and TVs/consoles are untested
(the tags may show up as text). Reading the `.ytt` back removes the groups; the smartphone test reads the tags.

**Simulate YouTube's current player** (checkbox under the preview, experimental): the preview reads the `.ytt` as
written (padding included, `YttDocument.parse(text, { raw: true })`) and lays it out with the current captions.js
rules: 16 px font per 360 px of height, 1.375 line height, every `<s>` as an `inline-block` with `pre-wrap` (so the
player may wrap *between* segments, which is why the padding moves to lines of its own even with `--sem-quebra`),
`.25em` padding on the first/last segment of each line, max-width limited by the distance to the edge, and the
`\an4/5/6` height measured before that limit. When off, the preview shows the expected result, as before.

### Gradient karaoke (`\ytktGradient`)

A port extension: one more `\ytkt` type. `\ytktGradient(mode,[number],color1,color2,...)` (or
`\ytkt(Gradient,mode,...)`) splits the sung syllables into letters and pushes a color palette through them with the
karaoke timing. Modes: `Time` (each letter runs through the palette after it is sung; the number is the
duration in ms, default 800; as heavy as `\ytktFade`), `Stretch` (the whole palette covers what has
been sung) and `Trail` (the first color sits at the cursor and the rest trail behind; the number is letters
per color, default 2). Stretch and trail only change when a syllable starts, so they cost one frame per syllable.
Only the text RGB changes, so fades keep working. `\ytktFade` on the same line combines with it: each letter comes in from `\2c` (color and opacity) instead of switching at once. Lowercase `\ytktfade` is accepted too (the original ignored it). See `docs/karaoke-gradiente.md` and `exemplos/karaoke-gradiente.ass`.

### Recover the original tags (.ytt/.json3 → .ass)

A regular .ytt → .ass conversion returns each animation frame as a separate line. `src/recover/recoverTags.js`
(an extension, not in the original) does the reverse of `Animator.cs` and tries to reconstruct the source .ass:

- merges the copies of a line made for each shadow type into a single style (`YTGlowSoftShadowHardShadowBevel`...);
- merges consecutive frames with the same text into one line, and the lines into sentences following the deduplicator's scheme;
- looks at the whole line: opacity of all letters changing together → `\fad`/`\fade`, position moving in a straight line → `\move`,
  position jumping around a point → `\ytshake`;
- looks at each letter/syllable: colors changing in sequence → `\k` (and `\ytkt(Fade)` if the change is gradual), the native karaoke
  `t` attribute → `\k`, changes at different moments → one `\t` per segment;
- looks at text that changes from one frame to the next in the same place: a syllable that turns into a random character on the
  first frame in which it's sung → `\ytkt(Glitch)`; a short cursor ("_", "|"...) that moves along the line →
  `\ytkt(Cursor,...)` (after what has already been sung) or `\ytkt(LCursor,...)` (before the syllable being sung), with the
  interval and colors of each cursor;
- the "trail" of copies of the same text, with no shadow and each in a different color, that spread out around the text before
  it appears or after it disappears → `\ytchroma`.

Timings, radii and positions come out approximate (the .ytt stores positions as whole percentages and one state every two frames).
On the page: the "Try to recover original tags (heuristic)" button on each converted .ytt/.json3; the preview's
debug table shows the same recovery, with the reason for each tag. In the CLI:

```sh
node bin/ytsubconverter.js subtitle.ytt subtitle.recovered.ass --recuperar-tags
```

Styles with more than one shadow also go into a `.StyleOptions.xml` for the original YTSubConverter; this port
recognizes the shadow types from the style name when there's no StyleOptions for it.

#### Compare the original with the rebuilt version

After recovery, the "Compare original × rebuilt" button converts the recovered .ass back to .ytt and shows
both side by side, playing in sync. Every 100 ms, the on-screen lines from both sides are paired (by text and
position) and compared by text, position, color and opacity (`src/compare/compareYtt.js`). The page shows the
overall and per-property similarity, a time bar with the similarity and type of difference at each point, buttons
to jump between differences and, for the current instant, what differs in each line (orange outline: different line;
red: line that exists on only one side). The CLI with `--recuperar-tags` also prints the similarity.

## Tests

```sh
npm test
```

`test/files/ass/` contains the original project's test files (`X.ass` and the expected `X.ytt`,
generated by the C# program). They are compared byte by byte in both directions (.ass → .ytt and .ytt → .ass → .ytt).

## License

The original YTSubConverter is MIT (© 2018 arcusmaximus); see `LICENSE-YTSubConverter`.
The test files and the resources in `src/resources/` come from it.
