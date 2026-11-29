# Sumtimer (sumtimer-web)

A timer app to record daily activities.

## How to build and run

### Create a Firebase project.

1. Go to [Firebase console](https://console.firebase.google.com/) and create a
   project.
2. Add a Web app to the project. Its configuration values go to `.env.local`
   (see below).
3. In Authentication, enable the Google sign-in provider.
4. Create a Firestore database.
5. Switch the project to the Blaze plan, which Cloud Functions requires.
6. Install the Firebase CLI and select the project. This creates `.firebaserc`,
   which is not checked in.

   ```bash
   npm install -g firebase-tools
   firebase login
   firebase use --add
   ```

Deploying (see below) sets up the rest: the Firestore security rules and
indexes, the Cloud Functions in `functions/` (they run in `asia-northeast2`),
and the hosting.

Optionally, create the document `configs/server` in Firestore to control the
clients: `latestVersion` and `requiredVersion` (numbers compared with
`appVersion` in `src/common/constants.ts`) and `signupDisabled` (boolean).

### Start the app in development mode (hot-code reloading, error reporting, etc.)

```bash
cp .env .env.local
# Edit .env.local to fill Firebase configuration here.
# EXTENSION_ID can be left empty.
npm install
npm run dev
```

### Lint the files

```bash
npm run lint
```

### Build the app for production

```bash
npm run build
```

### Deploy the app for production

```bash
(cd functions && npm ci) # Only once, to build the Cloud Functions.
npm run deploy
```

### Test the app (unit tests)

```bash
npm run test:unit
```

### Test the app (e2e tests with Firebase emulator)

E2E tests are written with [Playwright](https://playwright.dev/) in `e2e/`, and
run against the Firebase emulators with the seed data in `e2e/firebase/data/`.
They need the Firebase CLI (`npm install -g firebase-tools`) and Java.

```bash
npx playwright install chromium # Only once, to download the browser.
(cd functions && npm ci && npm run build) # Only once, for the functions emulator.
```

```bash
npm run build:emulator
npm run test:e2e:emulator # Run all tests on the built app.
```

```bash
npm run test:e2e:dev:emulator # Open the Playwright UI on the dev server.
```

### Build companion Chrome extension

```bash
cd chrome_extension
npm install
npm run build
```

### Install companion Chrome excension (in dev mode)

1. Open chrome://extensions/ in Chrome.
2. Turn Developer mode ON.
3. Click "Load unpacked" and select "./dist" directory.
4. Check loaded extention's ID and fill "EXTENSION_ID" in .env.local.
5. Reload the app.
