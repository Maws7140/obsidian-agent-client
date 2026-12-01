# Agent Avatars

Every agent can carry its own image. Avatars appear in chat headers, the agent
selector, embedded `agent-client` chat and button blocks, quick-action buttons
and recent chat shortcuts, and they can be turned off entirely with
**Show agent images** in the plugin settings.

## Setting an image

Each agent section in the plugin settings has an **Avatar image** row. It
accepts:

- an `https://` URL,
- a `data:` URL,
- a vault-relative path such as `Attachments/claude.png`.

A thumbnail of the current image is shown next to the field, and the **x**
button clears it.

## Designing an avatar

The **Design** button next to the field opens the avatar designer, which
generates an avatar locally with [DiceBear](https://www.dicebear.com) and lets
you crop it before saving. Nothing is uploaded and no network request is made:
the styles are bundled with the plugin.

### Generate

- **Style**: twenty bundled DiceBear styles, from robots and pixel art to
  initials and abstract marks.
- **Seed**: the same seed with the same options always produces the same
  avatar. The dice button rolls a new one.
- **Background**: transparent, a solid color, or a linear gradient with an
  adjustable angle.
- **Corner radius, scale, rotation, offset, mirror**: framing controls. A
  radius of 50 gives a circular avatar.
- **Style options**: every option the chosen style defines, read from the
  style's own schema. Leave an option on **Random** to let the seed decide it.

The preview updates as you change anything, and a checkerboard behind it shows
where the avatar is transparent.

### Crop

**Crop** opens a square crop box over the rendered avatar. Drag the box or its
handles, then **Save avatar**. **Save without cropping** skips this step and
exports the whole square.

### Output

- **Image size**: 64, 128, 256 (default) or 512 pixels.
- **Save as**: a PNG file in the vault (default) or an embedded data URL that
  lives in the plugin settings.

PNG files are written to the folder named in the **Avatar folder** setting,
`Agent Client/Avatars` by default, and the agent's avatar field is filled with
the saved path.

### Resuming a design

The last design for each agent is remembered, including the crop, so reopening
the designer continues from where you left off instead of starting over. The
**Reset** button returns the controls to their defaults.

## Floating button

The floating chat button uses the same row and the same designer, so it can be
given a designed avatar too.
