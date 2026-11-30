# Secret Santa

## Local preview

Run this command from the repository root.

```sh
bash _secret-santa/preview.sh
```

Open [Secret Santa](http://127.0.0.1:4000/game/SecretSanta). If port 4000 is busy, pass another port such as `bash _secret-santa/preview.sh 4001`. Creating a test room and submitting photos uses the live services.

Create a room, copy the three-line invite for your group chat, and save the six-digit admin code privately. Return to the lobby and join with the room code, just like any guest. Submit at least two gifts with different keyphrases and photos. Take turns submitting so each upload includes the latest room state. Submitting a gift or unlocking the vault takes you back to the lobby. Rejoin with the room code and draw using the same keyphrase you submitted. The language picker supports English, Simplified Chinese, Traditional Chinese, Japanese, and Korean.

The photo box opens the browser’s native photo picker. The game converts HEIC and HEIF to JPEG on the device, using [heic-to 1.6.7](../assets/vendor/heic-to-1.6.7/NOTICE.txt) when the browser lacks a native decoder.

## Storage and privacy

The frontend claims a random MantleDB namespace per room and reads the encrypted JSON directly with browser HTTP requests. is.gd maps a hash of the room code to the MantleDB address. That mapping may outlast the room. MantleDB requires the per-room write key for writes and deletion. The key is encrypted with the room code and transmitted to MantleDB only in a request header. Invited browsers can decrypt the key to submit gifts, so share room codes with a trusted group.

Gift photos go to TempFile.org first, then AISense, then Litterbox if the preceding provider is unavailable. All three keep photos for 24 hours, and anyone with a direct photo URL can open it. TempFile.org allows 200 upload requests per hour per IP. [TempFile.org API](https://tempfile.org/api)

The page uploads one photo at a time and reuses a successful upload when retrying a room save. Each provider pauses independently after repeated failures, or until its rate-limit headers indicate it can accept more uploads. Larger photos sent to AISense are resized to fit 30 uploads within the provider’s 80 MB per-IP daily allowance when that allowance is available. [AISense storage limits](https://aisense.no/free-public-api-storage-api-endpoint)

Every room has a fixed deadline 24 hours after creation. Updates preserve that deadline. When a browser encounters an expired room, it closes the room and attempts to delete its JSON. The free tier has no automatic cleanup, so an abandoned room can remain stored until a browser accesses it. The host can enter the admin code and choose **End room** after the draw to delete the settings immediately.

The host picks Round the Tree, Snowfall Shuffle, or Gift Swap when unlocking the vault. The selected method gives the same result every time a player enters their keyphrase. Each method gives one gift to each player and prevents self-matches.

## Publish

Publish the Jekyll changes through GitHub Pages and open `https://glucolte.github.io/game/SecretSanta`. The game uses anonymous uploads and requires no separate server configuration.
