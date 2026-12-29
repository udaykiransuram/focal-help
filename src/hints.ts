type Hint = {text: string, guide: string}

// In article step order. Each hint cites the guide that explains its extra check.
const hints: Record<string, Hint[]> = {
  pair: [
    {
      text: 'Check airplane mode on both devices. Your phone needs Bluetooth to find the camera, even when Wi-Fi is already on.',
      guide: 'reconnect',
    },
    {
      text: 'Look for the six digits on the camera screen first. Keep New pairing open while you switch to the Focal app on your phone.',
      guide: 'pair',
    },
    {
      text: 'If the app never asked for access, open its permissions in your phone’s settings. Check Bluetooth and local network access there.',
      guide: 'reconnect',
    },
    {
      text: 'If the codes differ, pause before confirming. Turn off Bluetooth on any other phone you use with this camera, then compare all six digits again.',
      guide: 'reconnect',
    },
  ],
  reconnect: [
    {
      text: 'Your phone can have Bluetooth turned on while the app still lacks permission. Open the Focal app’s entry in phone settings and check its access.',
      guide: 'reconnect',
    },
    {
      text: 'Your phone keeps two records. If the camera has already disappeared from the app, look for its name in the phone’s Bluetooth list.',
      guide: 'reconnect',
    },
    {
      text: 'Look for your phone’s name in Paired devices on the camera. Removing that connection leaves the photos on your card intact.',
      guide: 'reconnect',
    },
    {
      text: 'After confirming the code on each screen, look for a solid Bluetooth symbol on the camera. That’s the sign that pairing worked.',
      guide: 'pair',
    },
  ],
  transfer: [
    {
      text: 'Check the camera for a solid Bluetooth symbol. If it’s missing, finish pairing in the Focal app before opening Browse photos.',
      guide: 'pair',
    },
    {
      text: 'The camera’s Wi-Fi carries the photos directly to your phone. The “no internet” message is expected, so stay on that network while the pictures load.',
      guide: 'transfer',
    },
    {
      text: 'Try one photo at 2 MP first. It gives you a small JPEG to check on your phone while the full-size original stays on the camera.',
      guide: 'transfer',
    },
    {
      text: 'Look at the last thumbnail in the app. A missing check mark means you should keep the app open a little longer before checking the Focal album.',
      guide: 'transfer',
    },
  ],
  focus: [
    {
      text: 'Try the edge of a book against a bright wall. The camera can pick out the outline more easily than a blank stretch of wall.',
      guide: 'focus',
    },
    {
      text: 'If the box stays red, step back a little. Keep the focus point on the same edge and pause halfway through the shutter press until the box turns green.',
      guide: 'focus',
    },
    {
      text: 'Compare the two shots. Streaks across the whole frame suggest camera movement. If the background is sharp but your subject is blurry, move the focus point back onto your subject.',
      guide: 'focus',
    },
    {
      text: 'Keep gentle pressure on the shutter as the subject moves. In AF-C, that half-press lets the camera keep following the subject until you take the shot.',
      guide: 'focus',
    },
  ],
  exposure: [
    {
      text: 'If the mode dial is on Auto or M, try P for this check. Press the shutter halfway and pause there to see the exposure.',
      guide: 'exposure',
    },
    {
      text: 'Start at 0 and keep the ± button down as you turn the rear dial. Move toward plus for a dark face or minus for a washed-out sky.',
      guide: 'exposure',
    },
    {
      text: 'Watch the brightest parts of the photo in Playback. If a detail you want to keep is flashing, lower the compensation slightly and take another shot.',
      guide: 'exposure',
    },
  ],
  charge: [
    {
      text: 'With the camera off, check that the battery contacts face inward. The latch should catch before you close the bottom door.',
      guide: 'setup',
    },
    {
      text: 'Look for a steady amber light after connecting the wall adapter. If the lamp stays dark with the camera switched off, try a second USB-C cable.',
      guide: 'charge',
    },
    {
      text: 'A blinking amber lamp means charging has paused. Unplug the cable, let the camera reach room temperature, then reconnect and watch for steady amber.',
      guide: 'charge',
    },
  ],
  power: [
    {
      text: 'If the display goes dark after a minute, give the shutter a half-press. A quick wake-up means the sleep timer is doing its job.',
      guide: 'power',
    },
    {
      text: 'Try a single step down in Display → Brightness while indoors. This adjusts the screen brightness. You can leave your exposure settings alone.',
      guide: 'power',
    },
    {
      text: 'You can still copy a photo with Auto transfer off. In the Focal app, open Cameras → Browse photos, select one image and tap Download.',
      guide: 'transfer',
    },
  ],
  card: [
    {
      text: 'Start with the letters beside the capacity. Look for full-size SDHC or SDXC from 16 to 512 GB. For 4K video, also check for UHS-I and V30 or faster.',
      guide: 'card',
    },
    {
      text: 'With the camera off, check the small slider on the card’s edge. It should sit toward the metal contacts. The card clicks into place when seated.',
      guide: 'card',
    },
    {
      text: 'If the frame count looks low, check your file type. RAW + JPEG saves two files per shot even though Playback shows just one preview.',
      guide: 'raw',
    },
  ],
  format: [
    {
      text: 'Wait for the card activity lamp to go out before opening the door. With the camera off, press the card inward once to release it and check the slider.',
      guide: 'card',
    },
    {
      text: 'Before going further, check the battery icon. If the charge is low, pause here and recharge with the camera switched off.',
      guide: 'charge',
    },
    {
      text: 'Pause at the confirmation screen. Compare the displayed capacity with the card you backed up and open the copies on another device. If anything is missing, stop here.',
      guide: 'format',
    },
    {
      text: 'While the progress indicator is visible, keep the camera on and the door closed. Wait until it disappears before checking a test shot in Playback.',
      guide: 'format',
    },
  ],
}

export function hintFor(guide: string, index: number): Hint | undefined {
  if (typeof guide !== 'string' || !Object.hasOwn(hints, guide) || !Number.isInteger(index) || index < 0) return
  return hints[guide][index]
}
