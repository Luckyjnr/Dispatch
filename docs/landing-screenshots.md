# Landing screenshots

These are real screenshots captured from https://dispatchrefunds.tech using the
read-only demo account on 18 December 2026. No refunds, approvals or payments were
triggered while capturing them. The screenshots contain seeded demo data.

- `web/public/landing/case-timeline.png`: the DSP-0008 case, showing its agent
  checks, **Approved by Noah L.**, and **Paid through Stripe**. Captured at a
  1440px viewport and cropped to the timeline card.
- `web/public/landing/approvals-waiting.png`: `/inbox?status=waiting`, showing a
  $550 request above the default $500 limit. Captured at 1440px and cropped to
  the header, filters and waiting row; empty space below the row is omitted.
- `web/public/landing/captured-customer-email.png`: the DSP-0008 case's captured
  customer payment receipt, expanded with **View full email**. Captured at 800px
  so the case layout stacks and the complete email is readable.

To refresh them, sign in with the demo account, open those existing states,
expand the email preview, and wait for its logo and fonts before capturing.
Keep customer email addresses out of the images. Do not approve a refund just
to recreate a screenshot. Update the image dimensions in `web/app/page.tsx` if
the crops change. Each screenshot opens at its original size from the landing page.

## Validation

The production page was checked in Chrome at 375px and 1440px. Neither viewport
had horizontal overflow or elements extending outside the page. All three
screenshots loaded, headings stayed in order, and all 21 keyboard link targets
had visible focus outlines. axe-core 4.14.0 reported zero violations and 42
passing checks at each width. Its mobile-only manual contrast check for the
rotated race note was reviewed: green `#1F7A34` on white is 5.4:1.

With reduced motion, every race row was immediately visible. With JavaScript
disabled, the server-rendered result still contained ten requests: one Paid
and nine Refused. The giant background REFUNDS word was removed; the existing
mockup, condensed headlines, colours, spacing and dark safety panel remain.
