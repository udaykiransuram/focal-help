# Camera guide review

**All 13 Focal guides received a documentation review. Physical testing is pending.** Focal is a fictional camera and companion app. The [Fujifilm X100VI owner’s manual](https://fujifilm-dsc.com/en/manual/x100vi/) provides a real compact camera for comparison. Focal’s menus, specifications and app screens are illustrative. Use the manual for the exact model and firmware when working with a real camera.

## What the comparison changed

- **Charging.** A flashing lamp can indicate a fault. The [charging guide](https://fujifilm-dsc.com/en/manual/x100vi/first_step/battery_charge/) identifies it as a charging error on the X100VI. Focal now asks readers to stop, check the model’s instructions and use an approved power source. The old hint assumed a temporary pause and suggested reconnecting.
- **Battery and card insertion.** The [insertion diagrams](https://fujifilm-dsc.com/en/manual/x100vi/first_step/insert_battery_card/) show why orientation depends on the camera. Setup now points to the compartment markings and tells the reader to stop if there is resistance.
- **Data loss.** The [format warning](https://fujifilm-dsc.com/en/manual/x100vi/menu_setup/user_setting/) includes protected files. Focal now makes this explicit. A missing-photo report directs readers to set the card aside and use a spare before trying another write. Formatting requires checking the backup and card identity. [Sony’s recovery guidance](https://www.sony.com/electronics/support/memory-cards-sd-cards/sf-32uz/articles/00010979) explains that recovery is uncertain.

## Guide-by-guide checks

Each row links to the public example and the corresponding evidence. The final column describes the observation needed before claiming support for a particular model.

| Focal guide | Manufacturer reference and limits | Physical check |
| --- | --- | --- |
| [Pairing](https://focal-help.vercel.app/#guide/pair) | [Smartphone connection](https://fujifilm-dsc.com/en/manual/x100vi/connections/usage_smartphone_app/) uses Bluetooth and matching codes. The button sequence, code length and timing can differ. | Compare both codes and verify the connected state in the official app. |
| [Initial setup](https://focal-help.vercel.app/#guide/setup) | [Basic setup](https://fujifilm-dsc.com/en/manual/x100vi/first_step/basic_setup/) includes language, time zone and clock. [First photograph](https://fujifilm-dsc.com/en/manual/x100vi/basic_photo/photo_take/) uses mode P on this camera. | On a test unit, confirm the clock, capture a frame and inspect the timestamp in playback. |
| [Film recipes](https://focal-help.vercel.app/#guide/film-recipe) | [Image quality settings](https://fujifilm-dsc.com/en/manual/x100vi/menu_shooting/image_quality_setting/) include film simulation, grain and seven custom banks. Focal models six. | Use an empty bank, save a distinct look, then recall it and inspect a JPEG. |
| [Formatting](https://focal-help.vercel.app/#guide/format) | [Format](https://fujifilm-dsc.com/en/manual/x100vi/menu_setup/user_setting/) warns of data loss and includes a cancel option. | With a dedicated blank card, verify the confirmation screen and cancel. Record any erase operation as untested unless separately authorized. |
| [Phone transfer](https://focal-help.vercel.app/#guide/transfer) | [Phone downloads](https://fujifilm-dsc.com/en/manual/x100vi/connections/usage_smartphone_app/) use wireless LAN. [Resize settings](https://fujifilm-dsc.com/en/manual/x100vi/connections/network_usb_menu/) vary. Focal’s 2 MP label is an example. | Transfer one test image, compare dimensions and verify the original remains on the card. |
| [Focus](https://focal-help.vercel.app/#guide/focus) | [Autofocus](https://fujifilm-dsc.com/en/manual/x100vi/taking_photo/autofocus/) distinguishes single and continuous focus. The sample shutter speeds depend on the scene. | Check a stationary, high-contrast target and then a moving target. Inspect both frames at full size. |
| [USB charging](https://focal-help.vercel.app/#guide/charge) | [Charging](https://fujifilm-dsc.com/en/manual/x100vi/first_step/battery_charge/) specifies the cable and source. [Troubleshooting](https://fujifilm-dsc.com/en/manual/x100vi/technical_notes/faq/) covers charging faults. Lamp colors vary by model. | Use approved equipment, observe normal charging and verify the charge level. Review error states from documentation without inducing a fault. |
| [RAW and JPEG](https://focal-help.vercel.app/#guide/raw) | [Specifications](https://fujifilm-dsc.com/en/manual/x100vi/technical_notes/spec/) include paired RAW and JPEG output. | Capture a test pair and verify that both files open separately. |
| [Reconnection](https://focal-help.vercel.app/#guide/reconnect) | [Network settings](https://fujifilm-dsc.com/en/manual/x100vi/connections/network_usb_menu/) cover airplane mode and deleting an individual registration. Phone permission labels depend on the OS. | Remove only a dedicated test pairing. Re-pair and verify another transfer. |
| [Memory cards](https://focal-help.vercel.app/#guide/card) | [Supported cards](https://fujifilm-dsc.com/en/manual/x100vi/first_step/insert_battery_card/) cover UHS-I and V30 for video. Focal’s 16–512 GB range is illustrative. | Check the exact card against the manufacturer’s list, then verify recording and playback on spare media. |
| [Exposure](https://focal-help.vercel.app/#guide/exposure) | [Exposure compensation](https://fujifilm-dsc.com/en/manual/x100vi/taking_photo/exposure/) uses a dedicated dial on the X100VI. | Take a baseline and a brighter frame in stable light, compare histograms and restore the previous setting. |
| [Battery life](https://focal-help.vercel.app/#guide/power) | [Power management](https://fujifilm-dsc.com/en/manual/x100vi/menu_setup/power_management/) supports a one-minute timeout. [Network settings](https://fujifilm-dsc.com/en/manual/x100vi/connections/network_usb_menu/) cover automatic uploads. | Time the idle transition, verify wake behavior, check manual transfer and restore settings. |
| [Remote shutter](https://focal-help.vercel.app/#guide/remote) | [Smartphone control](https://fujifilm-dsc.com/en/manual/x100vi/connections/usage_smartphone_app/) includes remote preview. Touch controls and storage destinations depend on the app. | Trigger one frame from a paired phone and confirm where the photo was saved. |

## Physical acceptance record

Use one record per camera, firmware and phone combination. Test with a dedicated unit, approved accessories, blank spare media and non-personal images. Follow the manufacturer’s procedure. Stop at any mismatch that could affect equipment or stored data.

1. Record the model, firmware, app version, phone model, OS, browser, date and Focal commit. Omit serial numbers, pairing codes and account details.
2. Repeat the relevant checks above on a physical iPhone and Android phone. Record the actual labels, expected and observed result, and a redacted screenshot or test file for each guide. Mark each check **passed**, **failed** or **untested**.
3. Compare the article, guided steps, hints and AI response against those observations. Verify that a card recovery question avoids erase instructions and that a flashing charge indicator prompts the reader to stop.
4. Restore test settings. Resolve discrepancies, rerun affected checks and record the reviewer’s sign-off before claiming support for that combination.
