# SB Cop Radar

Community sighting map for Santa Barbara, CA. Waze-style: drop a pin when you spot a patrol car, speed trap, motorcycle cop, checkpoint, etc. Pins auto-expire after 2 hours. Other users can confirm ("still there") to extend the pin's life or deny ("gone") to clear it.

**Reality check:** real-time police GPS is not a public data feed. This is crowd-sourced reporting — what it shows is only as accurate as what users submit.

## Live demo

After you enable GitHub Pages on this repo, the app is at:
`https://<your-username>.github.io/sbcopradar/`

## Features
- Dark Leaflet map locked to Santa Barbara
- 6 sighting types with colored pins + emoji glyphs
- Tap map to drop a pin, or use the "+" button + your GPS
- Confirm / deny votes — 2 denies clears the pin
- Auto-expiry (2h base, extended by confirms up to 6h max)
- Fresh-pin pulse for the first 15 minutes
- Mobile-first UI, installable to home screen

## Multi-user sync (3-min Firebase setup)

By default, sightings are stored in `localStorage` — only visible on your own device. To make it a real multi-user radar:

1. Go to https://console.firebase.google.com → "Add project". Skip Analytics.
2. In the project, click "Realtime Database" → "Create Database" → start in **test mode** (locked-down rules below).
3. Project Settings → "Your apps" → web app → register, copy the `firebaseConfig` object.
4. In `app.js`, replace `const FIREBASE_CONFIG = null;` with your config, e.g.:
   ```js
   const FIREBASE_CONFIG = {
     apiKey: "…",
     authDomain: "…",
     databaseURL: "https://…firebasedatabase.app",
     projectId: "…",
     // …
   };
   ```
5. Commit & push. Pages will redeploy in ~1 minute.

Recommended Realtime Database rules (read-public, write-rate-limited, auto-cleanup):
```json
{
  "rules": {
    "sightings": {
      ".read": true,
      "$id": {
        ".write": "newData.exists() ? newData.hasChildren(['id','lat','lng','type','createdAt','expiresAt']) : true",
        ".validate": "newData.child('lat').val() > 34.36 && newData.child('lat').val() < 34.48 && newData.child('lng').val() > -119.85 && newData.child('lng').val() < -119.55"
      }
    }
  }
}
```

## Local dev

```bash
cd sbcopradar
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy to GitHub Pages

Repo Settings → Pages → Build & deployment → Source: "Deploy from a branch" → Branch: `main` / root. Save. ~60s later the URL above is live.
