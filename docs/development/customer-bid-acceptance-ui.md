# Customer bid acceptance UI

## Changes

- Offer cards use **View Offer Details** for navigation. The bottom of an eligible offer has one primary **Choose This Provider** button. It fills the available width on small screens and sits beside **Back to Offers** on larger screens. The existing confirmation dialog and acceptance call handle the choice.
- After confirmation, the customer sees **Your Provider Is Confirmed!**, **Job Confirmed**, and the provider's name. The winning offer card and detail have a green outline and a check-circle paired with a **Selected Provider** label.
- Competing offers remain visible. Their details explain that the job has already been assigned and provide no selection action.
- The action has a visible keyboard focus outline and a large touch target. The native dialog keeps its accessible name and description, starts focus on Cancel, and supports Escape when idle. Confirmation feedback uses a status region. Offer statuses use plain English.

## Persisted selection

After acceptance, the validated acceptance response supplies immediate confirmation feedback while the existing reads refresh. On a fresh visit, the customer offers response provides `request.selectedBidId`. The UI matches this ID to the accepted offer. Offer order and the request's generic status do not determine the winner. The existing API provides all required data.

## Files changed

- `Frontend/Fixly-Client/src/pages/customer/CustomerRequestsPage.jsx`
- `Frontend/Fixly-Client/test/customerRequests.test.js`
- `docs/development/customer-bid-acceptance-ui.md`

## Verification

- Focused customer suite passed all 57 tests. It covers the single footer action, dialog cancellation, acceptance and replay, confirmation feedback, and reopening a confirmed request with the winning offer second in the response. The suite also checks responsive classes, selected styling, and competing-offer behavior.
- Full frontend test run passed 10 of 12 files. The unrelated header suite has a Messages navigation lookup failure. The provider auth suite has two route-source assertion failures.
- Lint passed for both changed frontend files. Full frontend lint reported six errors and one warning in `ProviderOnboardingPage.jsx`.
- The production build passed with a bundle-size warning for a chunk larger than 500 kB.

## Manual browser checklist

1. Open a request with at least two pending offers. At phone and desktop widths, open an offer and verify that the single selection button is at the bottom, with no horizontal overflow.
2. Tab to **Choose This Provider** and press Enter. Check the visible focus indicator, dialog title, and initial Cancel focus. Cancel using both the button and Escape, then verify the request stays open.
3. Reopen the dialog and confirm. Check the success feedback, then verify that only the chosen offer has the green outline and check-circle label.
4. Reload the offers URL, then return to My Requests and reopen the same request. Verify that the same offer remains highlighted.
5. Open a competing offer. Verify that it remains readable and has no selection action. Open a cancelled request and verify that its historical offers remain read-only.

## Known limitations

The automated tests verify the responsive markup and mocked API flows. Live browser layout, keyboard behavior, and announcement timing were not exercised in this change. The detailed offer highlight depends on the offers read completing. During the post-confirmation refresh, the success banner uses the validated acceptance response.
