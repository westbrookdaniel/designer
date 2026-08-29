---
name: designer
description: A visual design canvas that lives in one self-contained HTML file. Frames of real HTML laid out on an infinite canvas, plus sticky notes. Use when the user wants to mock up or iterate on UI, wants to see a design rather than read code, asks for a wireframe, landing page, or screen flow they can look at and move around, or asks you to act on feedback left on a canvas.
---

# Designer

A design is one HTML file. That file is the design, the editor and the save
format at once. No server, no CLI, no project directory, nothing between you and
the work. You edit the file with Read and Edit like any other file, and the
browser shows the result.

## Starting a new design

A blank `template.html` sits beside this file. Copy it to wherever the design
should live and give it a real name:

```sh
cp <this skill's folder>/template.html ./marketing-site.html
```

Then set `title` in `ds-layout` and replace the starter frame. To work on a
design that already exists, skip straight to the next section.

## Starting it

From the folder holding the design file:

```sh
npx vite
```

Then open the design in the user's browser and tell them the URL:

```sh
open "http://localhost:<port>/marketing-site.html"
```

Two things about that URL. Vite serves the folder rather than a single file, so
the path needs the filename on the end. The bare root 404s unless the file
happens to be called `index.html`. The port may change so read the real port 
out of vite's output instead of assuming it.

Leave vite running. It watches the file and reloads the page on every edit you
make, so your changes reach the user without them doing anything.

## The shape of the file

Three regions, in order.

1. **The `<style>` in the head.** Editor chrome. Generated. Leave it alone.
2. **The design.** A `ds-layout` JSON block and one `text/html` block per frame.
   This is the part you edit.
3. **The editor `<script>`.** Canvas, inspector and save logic. Generated. Leave
   it alone.

The design region looks like this:

```html
<script type="application/json" id="ds-layout">
{
  "title": "Marketing site",
  "frames": [
    { "id": "hero", "name": "Hero page", "x": 0, "y": 0, "w": 800, "h": 600 }
  ],
  "notes": [
    { "id": "n1", "x": 880, "y": 0, "w": 240, "color": "#fde047",
      "text": "CTA feels loud" }
  ]
}
</script>

<script type="text/html" data-frame="hero">
<!doctype html>
<html>
<head><meta charset="utf-8"><style> h1 { font-size: 40px } </style></head>
<body>
  <h1>Ship design reviews in minutes</h1>
</body>
</html>
</script>
```

`ds-layout` says where things sit. Each `data-frame` block holds one complete
HTML document, which the editor renders into an iframe on the canvas.

Coordinates run x to the right and y down. The canvas is infinite and negative
values are fine. `w` and `h` set the frame's size in canvas pixels.

## The five rules

1. **Only edit `ds-layout` and `data-frame` blocks.** A generator writes the
   rest. Break the editor block and you break the tool, and the next save writes
   the break back out to disk.
2. **Frame ids must match in both places.** A `data-frame="hero"` block needs a
   `{"id": "hero", ...}` entry in `ds-layout`, and the other way round. A frame
   with no layout entry never renders. A layout entry with no block renders an
   empty box.
3. **Write any literal `</script>` inside frame markup as `<\/script>`.** The
   HTML parser ends the block at the first real one, truncating the frame and
   spilling the rest into the page. This is the rule people forget, and it bites
   the moment a frame contains inline JavaScript.
4. **Frames are complete HTML documents.** Doctype, head, inline style, all of
   it. That is what stops one frame's CSS reaching its neighbours. Do not reduce
   them to fragments.
5. **Keep the JSON valid.** A parse error in `ds-layout` loses the whole layout
   and the page falls back to an empty canvas. Read the block back after you
   edit it.

## Doing the usual things

**Add a frame.** Append a `data-frame` block after the existing ones and add a
matching entry to `frames`. Read the existing x and w values first, then put the
new frame 80px right of the rightmost edge so it lands clear of everything else.

**Move or resize a frame.** Edit x, y, w and h in `ds-layout`. Nothing else
changes.

**Change what a frame shows.** Edit the markup inside its `data-frame` block. It
is ordinary HTML and CSS.

**Leave a note.** Add an entry to `notes` with x, y and text. Newlines survive,
so use them for multi-point feedback. Put notes beside the frame they are about,
never on top of it.

**Rename the design.** Change `title` in `ds-layout`. It drives the browser tab
and the filename the editor suggests when the user saves.

**Delete something.** Remove its entry from `ds-layout`, and for a frame remove
its `data-frame` block too.

## What the user does on their side

They drag frames and notes around, click any element inside a frame to select
it, and edit it through the inspector. Size, position, typography, colour,
spacing and the text itself. Dragging an element inside a normal-flow layout
reorders it among its siblings instead of pinning it in place.

They can also export any single frame as HTML or PNG from the buttons above it.

## The one thing that will bite you

Nothing the user does in the browser reaches the file until they press Save,
which writes a fresh copy wherever they choose. Until then their work lives only
in the page.

Your edits trigger a vite reload, and a reload throws away everything they have
not saved. The browser does warn them, but it is the kind of warning people
click through without reading.

So if the user has been moving things around, ask them to save before you edit,
or at least tell them an edit is coming. And once they save to a new location,
that copy is the real design, not the file you have been working in. Ask which
path to use before you carry on.

The asymmetry runs the other way too, harmlessly. Your edits reach them on
reload, so you never need to ask anyone to refresh.

## Checking your work

After editing, read the region back. Confirm the JSON parses and that every
frame id appears in both places. When the page looks empty or a frame has
vanished, one of those two is almost always the cause. An unescaped
`</script>` is the next thing to check.
