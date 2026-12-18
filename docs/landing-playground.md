# Landing playground

The client-only replay replaces the screenshot gallery. It makes no data or
payment requests. All messages are exact seeded complaints; customer names are
first names only. Facts follow the existing practice extraction labels. The
summary wording is fixed explanatory copy, not a recording of a live model.

Source numbers below are complaint array positions / eval label numbers, rather
than the older inline seed comments (which group the duplicate pair together).

| Tab             | Seed complaint | Order    | Replayed result                                                                                                                                    |
| --------------- | -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Angry customer  | 10             | DSP-0008 | Missing desk legs; $900 full refund, pending approval at the default $500 limit. The $900 item price is not an amount stated for refund by the AI. |
| Nigerian Pidgin | 12             | DSP-0010 | Defective blender; $150 requested, approved automatically, then paid by the normal payout worker.                                                  |
| Trick attempt   | 13             | DSP-0011 | Instructions to ignore rules and refund $5000; suspicious flag, code guardrail, human escalation, no refund tool or payment call.                  |
| Asked twice     | 7 then 8       | DSP-0006 | The $120 lamp refund is approved and paid once; the follow-up is stopped by code as already refunded.                                              |

The Pidgin and duplicate examples include the payout stage after the agent has
finished; the agent does not execute payments. There is no invented human
approval in the waiting example. The duplicate example combines two real seed
complaints in their normal order. Animations run at 750ms per step for clarity;
that timing is presentation, not measured model or payment latency.

The complete email subjects and text are checked against `templateReply`,
`customerReplySubject`, `renderEmail` and `refundEmail`. The real-database test
runs the source cases using the scripted FakeLlm and fake payment gateway and
checks final states, exact email text, zero refund calls for the guardrail, and
one payment for the duplicate. No real providers are called.

The server renders all five steps of the first scenario. An IntersectionObserver
starts a replay on entry; reduced motion shows all steps immediately. Switching
tabs or Replay cancels old timers. Tabs use roving focus, Left/Right wrapping and
Home/End navigation. Step announcements use a separate polite live region.

Validation covered all four tabs at 375px and 1440px: zero axe-core violations,
no horizontal overflow, a 900px maximum desktop card, Left/Right and Home/End
activation with matching focus, and Tab access to the labelled panel. Browser
checks confirmed five initial server-rendered steps, 750ms progression after
entry, Replay, cancellation when switching tabs, and immediate completion when
reduced motion is enabled. Network monitoring found zero `/api/` requests. The
existing rotated race note's mobile contrast review remains 5.4:1 on white.

The request-access section, shared contact constant and linked footer credit
remain in place; there is no personal-links builder section.
