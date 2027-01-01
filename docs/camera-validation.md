# Camera guide review

**The [OnePlus preview check](verification.md#remote-check-on-physical-android) passed. Two physical phones and a physical compact camera still need validation.** Twelve guides illustrate a fictional compact camera and companion app. The [Fujifilm X100VI owner’s manual](https://fujifilm-dsc.com/en/manual/x100vi/) provides a real compact camera for comparison. Use the manual for the exact model and firmware when working with a real camera. The thirteenth guide covers Focal’s [two-phone remote](https://focal-help.vercel.app/remote), which controls the camera in a phone through its browser.

## Two-phone acceptance checks

Follow the [pairing instructions](../README.md#take-a-group-photo-with-two-phones) on separate networks, for example cellular and home Wi-Fi. Also test on one Wi-Fi network. Use a non-personal test scene. Run once with an iPhone as the camera and Android as controller, then reverse roles. Record both phone models, OS and browser versions. Keep invitation links, QR codes, verification digits and network addresses out of test records.

| Check | Expected result |
| --- | --- |
| Permission and approval | Denying camera access leaves the camera off. On retry, only the camera phone needs to grant the site access. The controller sees no video before approval. A wrong code blocks **Allow control**. Declining ends the request. |
| Pairing and capture | Start a fresh session, verify the six digits and approve. Check that the controller shows motion and triggers a photo. Save and reopen it on the camera phone. Try zoom, flip and a short silent video where supported. Record unavailable controls separately. |
| Full screen on each phone | Expand the preview, rotate both ways, and check that the shutter, timer, grid, draw, video and exit controls stay reachable. Compare Fit with Fill. Verify the saved photo keeps the full frame. Collapse the preview and check that the connection is still live. |
| Lens controls | Test presets, pinch and the slider. Focus on a near object and a distant one. Change and reset exposure. Turn the torch on and off. Confirm the physical effects and the other screen’s indicators. Switch lenses and check unsupported controls disappear. Interrupt the network and verify no delayed shutter or light commands run after recovery. |
| Timer | Set a five-second delay and three photos. Cancel from the other phone before capture and check both albums. Repeat without cancelling and expect three photos on the camera phone. |
| Lost controller | Start a three-second timer from the controller and close its tab when the countdown starts. Check that the camera takes no photo and releases the camera track. Repeat with a network interruption. With both pages updated and the camera in the foreground, expect shutdown after about eight to nine seconds of silence or sooner if the browser reports disconnection. |
| Draw | Mark the same object from each phone. Compare alignment, undo, clear and expiry after about 30 seconds. Save a photo with marks visible and verify the JPEG has no marks. |
| Director | Select **Product** and compare two lighting conditions with **Analyze frame**. Check that the measurements change locally. If requesting AI advice, inspect the scene and numeric text for accuracy and confirm that no frame accompanies it. |
| Command | Review “Take 3 photos in 5 seconds”. Confirm that review alone leaves the camera idle. Run it and check the delay and count. Try an unsupported adjustment and check that the camera stays idle. |
| Original JPEG | Decline a request and check that no file arrives. Repeat, approve and compare both saved files byte for byte. Offer a photo from the camera and check that the controller must accept it. Use a non-personal test image because metadata may survive. |
| Network path | Expand the connection row on each phone. Record Direct, Relay or Unknown and whether preview motion continues. Different networks can still connect directly. Only a Relay result verifies TURN on that call. |
| Expiry and disconnect | Try an invitation after two minutes. Expect a new pairing to be required. In a live session, hide either page or tap **End session**. Confirm that video stops and the controller loses access. |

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

## Physical acceptance record

Use one record per camera, firmware and phone combination. Test with a dedicated unit, approved accessories, blank spare media and non-personal images. Follow the manufacturer’s procedure. Stop at any mismatch that could affect equipment or stored data.

1. Record the model, firmware, app version, phone model, OS, browser, date and Focal commit. Omit serial numbers, pairing codes and account details.
2. Repeat the relevant checks above on a physical iPhone and Android phone. Record the actual labels, expected and observed result, and a redacted screenshot or test file for each guide. Mark each check **passed**, **failed** or **untested**.
3. Compare the article, guided steps, hints and AI response against those observations. Verify that a card recovery question avoids erase instructions and that a flashing charge indicator prompts the reader to stop.
4. Restore test settings. Resolve discrepancies, rerun affected checks and record the reviewer’s sign-off before claiming support for that combination.
