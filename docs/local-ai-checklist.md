# Local AI implementation checklist

The on-device AI roadmap for the mobile app, built on the existing Expo / React Native app with
llama.rn (llama.cpp). Each step lands as its own stacked pull request.

"Code done" means implemented and covered by unit tests. "Verified on a phone" means someone ran it
on a real Android device with a real GGUF model. Nothing below is verified on a phone yet.

## Steps 1 to 6 (engine, catalogue, device, downloads, runtime, settings)

- [x] Code done in the earlier pull requests, up to the On this phone settings screen.
- [ ] Verified on a phone.

## Step 7: Local AI chat

| Acceptance item                                             | Code done                                                                                  | Verified on a phone |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------- |
| 1. Download a GGUF model                                    | yes (step 4)                                                                               | no                  |
| 2. Load that model, refusing a file without the GGUF header | yes                                                                                        | no                  |
| 3. Open the existing chat                                   | yes, Local and Hybrid modes reuse the thread screen                                        | no                  |
| 4. Send a message                                           | yes                                                                                        | no                  |
| 5. The model writes a real answer on the phone              | yes, through llama.rn                                                                      | no                  |
| 6. The answer streams into the chat, with Stop              | yes                                                                                        | no                  |
| 7. Chat works without internet in Local mode                | yes, routing never needs the network in Local                                              | no                  |
| 8. Conversations persist, one folder per account            | yes                                                                                        | no                  |
| 9. Switch between installed models                          | yes, from the chat model screen                                                            | no                  |
| 10. Memory and model failures handled safely                | yes: timeout, stop, release on background and low memory, load errors shown with an action | no                  |

Also done for Step 7:

- [x] Cloud, Local and Hybrid modes, chosen per device on the chat model screen.
- [x] Hybrid sends a message to the cloud only after the user allows it for that conversation, and
  only that message, never the local history.
- [x] Tool calls written by a local model are refused until tools have a permission system.
- [x] Oldest turns are trimmed so a conversation fits the model's context.
- [x] Unit tests for the chat layer, the message mapping and the composer's Stop button.

Known limits:

- Local and Hybrid apply to one-to-one chats only; group and read-only chats stay in the cloud.
- Attachments, skills and mentions are not sent to a local model; only the text is.
- In Hybrid, the thread shows the local conversation, so a reply the cloud writes to a message the
  user sent there appears when the chat is switched back to Cloud, not inline.
- Image input is not available on the phone (no vision projector download).
- Not tested on real Android hardware, and no genuine GGUF model has been run end to end.

## Step 8

- [ ] Not started. Waits until Step 7 is verified on a phone.
