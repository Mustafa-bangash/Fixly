# Evidence form state during tracking refreshes

## What triggered the reset

The original reset was reproduced with a visibility-triggered read that returned an older `ARRIVED` booking snapshot after identity confirmation. Tracking adopted the older lifecycle state and removed the before-repair form. The form cleanup revoked its preview URLs and would abort an active upload. A subsequent confirmed snapshot mounted an empty form. Tracking now keeps an authorized snapshot when a response for the same booking omits an already recorded lifecycle timestamp. The stage animation is keyed on the heading, so the presentation key no longer controls the form's lifetime.

A later physical Android Chrome report narrowed the remaining issue to **Take a photo**. Gallery selection and submission worked on that device. The original camera control used a native `capture="environment"` file input, which hands control to the device camera. Its returned file went through the same selection handler, preview creation and upload code as gallery files. Unlike gallery selection, the handoff can suspend the Chrome document and can return a full-resolution still for Chrome to decode.

The inspected tracking code has no reload call on camera return. Visible `visibilitychange` and online events reconcile booking data, as do Socket.IO notifications, reconnect and the 15-second poll. A normal refresh retains the mounted form, and foregrounding has no separate authentication restore handler. A booking read that confirms lost access still clears the view. A full document reload starts the app and session restoration again and necessarily loses its in-memory draft. A React remount can also lose a draft without reloading the document. Automated tests exercise the same-document event sequence and the earlier React remount mechanism. The original Android run had no navigation or renderer trace, so its exact reload, remount or memory-pressure cause remains unconfirmed.

## Camera capture changes

**Take a photo** now requests the rear camera with `getUserMedia` and shows an inline video preview in the existing form. **Capture photo** encodes one frame as a JPEG at up to 1,920 pixels on its longest side. This removes the native camera handoff and avoids decoding a full-resolution camera still for preview. The resulting file goes through the existing selection limits, evidence preview and submission path. The gallery input remains available, including when camera access is unavailable or denied.

Before- and after-repair evidence and customer reviews use the same capture control. Closing the camera, capturing a photo, leaving the page or unmounting the control releases its stream. A late permission result after close or `pagehide` is discarded and its tracks are stopped. The camera cleanup does not clear an already captured file or description. On a back/forward-cache restore, `pageshow` triggers an authorized booking read without remounting the form. The existing visibility, Socket.IO and polling paths remain active.

Drafts, captured files and preview URLs remain in the current page's memory. Evidence permissions, booking eligibility, image validation, signed delivery and review visibility remain enforced by their existing paths. No draft is written to browser storage or sent before submission.

## Automated verification

From `Frontend/Fixly-Client`:

```sh
node --test test/bookings.test.js test/liveLocation.test.js test/providerReviews.test.js test/completedHistory.test.js test/authBoundary.test.js
npx eslint src/components/photos/CameraPhotoCapture.jsx src/components/reviews/BookingReviewActions.jsx src/hooks/useBookingJourneyUpdates.js src/pages/bookings/BeforeRepairEvidence.jsx test/bookings.test.js test/providerReviews.test.js
npm run build
```

Tests exercise inline capture with mocked media and canvas, bounded JPEG output, gallery selection, late permission cancellation, and cleanup. Captured evidence and descriptions survive hidden/visible transitions, focus, back/forward-cache events and repeated booking reconciliation. Both evidence stages retain previews, upload progress and retry keys. Review tests verify that a captured photo, stars and text survive reconciliation and that the form clears on access loss.

## Physical Android acceptance

The project maintainer confirmed in Android Chrome that **Take a photo** opened the inline camera for before-repair evidence. The captured image remained in the preview after capture, and **Start Job** submitted successfully. This confirms the before-repair path on the tested device. The earlier reset still has no renderer or navigation trace.

After-repair evidence and customer review camera acceptance remain pending.

## Remaining limitations

Inline camera access requires a secure origin and browser camera permission. The gallery remains available as a fallback. A full document reload, renderer termination, navigation away, loss of access or a committed lifecycle change ends the in-memory draft. The before-repair Android walkthrough did not establish behavior under renderer termination or memory pressure.
