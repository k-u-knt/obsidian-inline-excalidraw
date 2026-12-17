# Inline Excalidraw

Draw on an Excalidraw embed right inside the note. An embed marked `inline`, as in
`![[Sketch.excalidraw|inline]]`, stops being a picture and becomes a sheet of paper in the note: as wide as
the note, edited in place with Excalidraw's own tools, and growing downward as you write, like handwriting in
Apple Notes. Every other embed stays exactly as the Excalidraw plugin shows it.

Requires the [Excalidraw plugin](https://github.com/zsviczian/obsidian-excalidraw-plugin). Built and tested
with Excalidraw 2.29.3 on Obsidian 1.14.5: on macOS, and in Obsidian's phone and tablet emulation. It has not
been verified on a real iPad or iPhone yet (see [Limits](#limits)).

## What it does

- **Fills the note.** The drawing is always as wide as the note. A drawing wider than the paper is fitted to
  the note; a small one keeps its natural size.
- **Draw in place.** The button at the top left of the drawing starts and finishes drawing; a click, a tap
  or a pen stroke on the drawing starts it too. Excalidraw's own tools appear while you draw: on iPad and
  iPhone in a bar along the bottom of the note, off the paper; on a computer on the drawing. When you
  finish, the drawing is saved and the tools go away. (The always-on mode has no button.)
- **The writing hand may rest.** While you draw, a finger, a palm or a pen on the note around the drawing
  does nothing: it places no cursor, opens no menu and does not end the drawing. A finger dragged over the
  note still scrolls it.
- **Two writing modes.** With the button, you say when drawing starts and finishes. Always on, the paper is
  ready for the pen all the time, drawing finishes by itself after a pause, and there is no button. See
  [Writing modes](#writing-modes).
- **A page, not an infinite canvas.** The left, right and top edges are fixed. You cannot scroll or zoom the
  drawing out of its page, so the wheel and a finger keep scrolling the note.
- **Grows downward, and only downward.** While you draw, blank paper stays below your last stroke and the
  page lengthens as you reach its end. Its width and its top are fixed: a stroke, or anything else you
  drag, that runs past the left, right or top edge of the paper stops at the edge, so the drawing is never
  rescaled or pushed down under the pen. It never shortens under the pen. When you finish, the page is trimmed back to what you
  drew. In the always-on mode the paper stays open instead, so the note does not move, and its end follows
  the drawing: erase the lower part and, once drawing has finished, the paper shortens to what is left.
- **Magnify when needed.** Pinch on a trackpad, or hold Ctrl/Cmd and turn the wheel, to zoom into the page
  with Excalidraw's own zoom, for finer drawing. Zooming out stops at the full page, and magnifying adds no
  paper: the page keeps its width. When drawing finishes, the page is shown whole again, in both modes.
- **Pen first.** A pen stroke on a drawing that is not being edited is drawn straight away. Writing always
  starts with Excalidraw's pen tool: any other tool you pick lasts until you finish.

Everything else is Excalidraw: its renderer, its tools, its file format, its saving, its settings and its
commands. This plugin stores nothing in the drawing.

## Using it

| To | Do |
|---|---|
| Add an inline drawing to a note | Command **Insert a new drawing here**. It is created exactly as Excalidraw's "create new drawing and embed" does (same name, folder, template), marked `inline`, without opening a tab |
| Make an existing embed inline | Right-click it and choose **Show inline**, or put the cursor on its line and run **Switch the drawing between inline and regular** |
| Make it a regular embed again | Right-click the drawing while it is not being edited and choose **Show as a regular embed**, or run the same command |
| Draw | Press the button on the drawing, click or tap the drawing, or touch it with a pen. Always on: no button |
| Finish | Press the button again, click in the note with a mouse, or run **Finish drawing**. Always on: no button; it finishes by itself after a pause |
| Zoom into the page | Ctrl/Cmd + wheel, pinch on a trackpad, or pinch with two fingers, while drawing |
| Use the full canvas | Command **Open the drawing in its own tab** |
| Turn it off for a while | Command **Turn inline drawings on or off** |

What an embed is, is written in the note itself: the word `inline` in its alias. The switch only writes or
removes that word, and keeps a width or a caption.

| Embed | Shown as |
|---|---|
| `![[Sketch.excalidraw]]` | Excalidraw's own embed, untouched |
| `![[Sketch.excalidraw\|inline]]` | Inline drawing, as wide as the note |
| `![[Sketch.excalidraw\|inline\|300]]` | Inline drawing, 300 px wide |
| `![inline](Sketch.excalidraw.md)` | Inline drawing, written as a Markdown link |
| `![[Sketch.excalidraw#^frame=…\|inline]]` | Excalidraw's own image: a link to a part of a drawing stays a picture |

## Writing modes

The setting **Writing mode** chooses how drawing starts and finishes.

| | Button (default) | Always on |
|---|---|---|
| Paper in the editing view | Open only while you draw | Always open: blank paper below, and on a computer room for the toolbar on top |
| Button at the top left | Yes | No |
| Start | Button, tap or click, pen stroke | Pen stroke, tap or click |
| Finish | Button, **Finish drawing**, mouse click in the note | By itself after the pause, **Finish drawing**, mouse click in the note |
| Palm or finger on the note while drawing | Ignored | Ignored |
| Reading view | Works as in the editing view | Display only |

- **Button.** Drawing lasts until you finish it. A tap or a palm on the note never ends it.
- **Always on.** Starting and finishing only show and hide Excalidraw's tools, so nothing in the note
  moves. The pause (5 seconds, adjustable) is counted from the moment the last finger or pen leaves the
  drawing. It does not end while a hand is on the screen, a menu or dialog of the drawing is open, or a text
  is being typed. With a mouse there is no pause: a click in the note finishes. Drawing that was started
  from a menu or with a command has no pause either, until a finger or pen is used on the drawing. In
  reading view a drawing takes no pen, tap or click; **Draw** in its right-click menu and the command
  **Draw in the drawing on screen** still start it.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| Inline drawings | On | Embeds marked `inline` are drawn on inside the note. Off: every embed is left to Excalidraw |
| Writing mode | Button | How drawing starts and finishes: **Button** or **Always on**. See [Writing modes](#writing-modes) |
| Pause before finishing | 5 s | Always on: time without a finger or pen on the drawing after which drawing finishes. 2 to 120 seconds |
| Paper width | 720 | Width of the paper in Excalidraw units. Smaller makes strokes look larger |
| Blank paper below | 220 px | Room kept below the last stroke while drawing |
| Tallest drawing | 3000 px | A longer page scrolls inside its own area |

## On iPad and iPhone

A pen always draws. What a finger does while you edit is decided by Excalidraw's own pen mode, the button
in its toolbar, so there is one switch for it and it is the one you already know:

| Excalidraw's pen mode | One finger | Two fingers |
|---|---|---|
| On | Scrolls the note. Pans the page first when it is zoomed in, unless Excalidraw's single-finger panning is off | Pinch to zoom, inside the page |
| Off | Draws | Pinch to zoom, inside the page |

Excalidraw turns pen mode on by itself at the first pen stroke, and its setting "Pen mode" can turn it on
for every drawing on mobile. On a phone without a pen, switch pen mode off in the toolbar to draw with a
finger. A drawing that is not being edited never takes a finger: dragging over it scrolls the note and a
tap starts editing.

### The tools are in a bar below the paper

While you draw, Excalidraw's tools are not on the paper. They are one bar along the bottom of the note's
pane: the tools, undo and redo, the menu, Excalidraw's side tools, the pen-mode switch, and the palette of
the tool in use. The note ends above the bar, so the bar covers neither the paper nor the text,
and it goes away when you finish. A menu or a colour picker opened from the bar lies over the paper for as
long as it is open.

- The bar is where the writing hand rests, so it takes a pen always, and a finger only while the pen is
  off the screen and was not lifted in the last half second. A finger that lay on the bar while the pen
  wrote does nothing when it is lifted.
- The bar keeps its height while you draw. The palette and the pen-mode switch come and go with the tool,
  so they are last, and nothing else moves when they do.
- On a phone the bar has three rows, and the row of tools scrolls sideways. Inside a note a phone gets
  Excalidraw's tablet layout, not its phone layout; a drawing opened in its own tab is not changed.
- The bar is made of Excalidraw's compact layout, the one it uses on tablets. On a computer the toolbars
  stay on the drawing, whichever layout Excalidraw uses there.

The hand that holds the pen rests on the screen, often on the note outside the drawing and often before the
pen touches down. While a drawing is being edited, the note around it therefore takes no tap and no long
press, and no touch outside the drawing ends the editing; dragging a finger over the note still scrolls it.
A tap on another drawing starts nothing either: touch it with the pen, or press its button, to move there.
To get back to the text, press the button; always on, wait for the pause.

## Installation

Not yet in the community plugin directory. Install the
[Excalidraw plugin](https://github.com/zsviczian/obsidian-excalidraw-plugin) first, then this one with
[BRAT](https://github.com/TfTHacker/obsidian42-brat) using `k-u-knt/obsidian-inline-excalidraw`, or manually:
download `main.js`, `manifest.json` and `styles.css` from the latest release into
`<vault>/.obsidian/plugins/inline-excalidraw/`, then enable **Inline Excalidraw** under Community plugins.
Without a release at hand, build the three files yourself (see [Development](#development)).

## Disclosures

- No network access, no telemetry, no accounts. The plugin reads and writes nothing itself: drawings are
  loaded and saved by the Excalidraw plugin, and the only file of its own is its settings (`data.json`).
- It depends on the Excalidraw plugin and on parts of Obsidian and Excalidraw that are not public API
  (listed under [How it works](#how-it-works)). When one of them is missing, embeds stay Excalidraw's images.

## For scripts and other plugins

```js
const inline = app.plugins.plugins["inline-excalidraw"].api;
inline.drawings();        // paths of the drawings shown inline
inline.edit(path);        // start drawing in one of them
inline.finish();          // stop, saving
inline.active();          // path being edited, or null
inline.switch();          // switch the embed on the cursor's line, or the drawing on screen, between inline and regular
await inline.setEnabled(true | false);
```

## How it works

The Excalidraw plugin's own view is opened in a workspace leaf that lives inside the embed instead of in a
tab. Three things are added around it:

1. **The page** (`src/page.ts`, pure and unit-tested). From the bounds of what is drawn it computes the
   rectangle of the canvas to show, the zoom at which that rectangle is as wide as the note, and the height
   of the area in the note.
2. **The lock** (`src/inline-drawing.ts`). Excalidraw's own viewport constraints (`setViewport` with a scroll
   and zoom lock) hold the canvas on that page. The plugin only decides which page.
3. **The input gate** (`src/input-gate.ts`). Before Excalidraw sees an event, it decides whether it belongs
   to the canvas or to the note: the wheel scrolls the note, a pen draws, a click or tap starts editing, and
   a finger follows Excalidraw's pen mode. Its two rules for what starts and what ends editing are pure
   functions, unit-tested.

A drawing has one state: being edited or not. Around the drawing being edited, `src/drawing-manager.ts`
ends the editing on a mouse press in the note and keeps a finger's or pen's tap from the note; in the mobile
app `styles.css` also takes the long press and the text cursor from the note, with a rule that follows the
drawing's own state. The always-on mode adds no second state: the page is laid out as for editing all the
time, and a timer finishes the editing.

`src/excalidraw.ts` is the only file that knows the Excalidraw plugin. Every part of it that is used is
feature-detected: with an Excalidraw that lacks one, embeds simply stay Excalidraw's images.

Three places reach beyond Obsidian's public API, all deliberately small:

- The leaf is created in a `WorkspaceSplit` outside the workspace tree, the same technique Excalidraw uses
  for the notes it embeds in a drawing.
- `Workspace.getLeavesOfType("excalidraw")` also returns the inline views, so that Excalidraw keeps them
  current as it does its tabs (reloading when the file changes elsewhere, applying a changed setting).
- On a phone or tablet Obsidian shows only the tab group of the active view. A drawing being edited is the
  active view and has no tab group, so `Workspace.updateMobileVisibleTabGroup` keeps its note's on screen.

## Limits

- **iPad and iPhone are not verified on real hardware.** The phone and tablet layouts, the button, tap to
  edit, finger scrolling, pen drawing, the resting palm and the pause were tested in Obsidian's mobile
  emulation on a Mac, with emulated touch and pen input. Safari's own handling of touch, of palms and of the
  Apple Pencil was not.
- In the button mode, scrolling the drawing out of sight does not finish it: the note keeps ignoring taps
  until you press the button.
- In the always-on mode every inline drawing in the editing view is as tall as writing needs: at least
  380 px, plus the blank paper below. That is the price of a note that does not move.
- A finger held still on a drawing that is being edited opens Excalidraw's own menu after half a second, as
  it does in Excalidraw.
- A drawing shown twice at once (two embeds, or an embed and a tab) is two editors of one file. They follow
  each other when one is saved, as two Excalidraw tabs do.
- The top of the page cannot be extended upward from the note, nor its sides outward. Open the drawing in
  its own tab for that.
- Only a pointer is held on the paper. Text typed past the edge, or a shape moved or resized over it, can
  still end up beside the paper: it is cut off while you draw, and the page is widened to show it once you
  finish.
- A drawing that was not made on the page (one from elsewhere, or one with content beside the 720 px
  paper) gets a page around its content with a small margin. Drawing into that margin makes the page that
  much wider the next time the note is opened.
- On a computer Excalidraw's toolbars are laid over the drawing. A page that is open for drawing gets a
  strip of blank paper under the top toolbar so nothing is hidden by it. Excalidraw's own menu button is
  moved aside for this plugin's button by its class name; a later Excalidraw that renames it may show the
  two overlapping.
- The bar on iPad and iPhone is Excalidraw's own controls, found by their class names and laid out by this
  plugin's styles. A later Excalidraw that renames them or builds its compact layout differently may show
  the tools on the drawing again, or the bar in another order.
- While you draw on iPad or iPhone, the bar stays at the bottom of the note also when the drawing is
  scrolled out of sight.

## Development

```bash
npm install
npm run build          # type-check and bundle to main.js
npm test               # unit tests
npm run lint           # Obsidian's lint rules
npm run install-vault  # build and copy into the vault named in .vault-path
```

## License

MIT
