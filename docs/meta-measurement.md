# Local business facts and Meta eligibility

Checked against Meta's official pages on 2026-11-29 (task T1423). Unless a line says "updated" or "effective", the page showed no revision date. Recheck before any external test.

**Status: external server measurement is OFF.** There is no production dispatcher, no transport that calls Meta, and no event from this work has been sent to Meta. Nothing here claims that a destination accepted an event or that a campaign was credited.

"Off" covers the server side (Conversions API). It does not describe the browser Pixel that the public site already has: public layouts load it when `NODE_ENV=production` and `NEXT_PUBLIC_PIXEL_ID` is set (`app/(marketing)/tracking.tsx`). It sends `PageView`, `ViewContent`, `Contact` (WhatsApp or phone click) and `Lead` (only after the request is saved). Deployment settings were not read, so this document does not say whether it is active. The panel loads no advertising Pixel.

## Business fact to event

| CEJ fact                                                                                      | Meta event                                      | Event ID                                             | Event time                              |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------- | --------------------------------------- |
| Customer request captured on the website                                                      | `Lead`                                          | The browser's request ID, shared by Pixel and server | Capture time                            |
| Customer request recorded in the panel                                                        | `Lead`                                          | `request:<company>:<idempotency key>`                | The time staff recorded for the request |
| Accepted offer confirmed as an order by CEJ                                                   | `Purchase`, with `value` and `currency` (`MXN`) | `sale:<order id>`                                    | First confirmation time                 |
| Calculation, quote saved, copy, download, share, export, import, payment, delivery, test data | None                                            | —                                                    | —                                       |

This mapping is CEJ's decision to confirm, not something Meta prescribes. Meta describes `Lead` as a completed sign-up and `Purchase` as a completed purchase or checkout; no page read says which event a quote or delivery request maps to. `Purchase` here is a commercial fact, independent of collection and delivery. `Contact` stays a browser-only click signal and creates no outbox row. ([Pixel standard events](https://developers.facebook.com/docs/meta-pixel/reference))

## Current Meta requirements

### Required fields

- Each server event needs `event_name`, `event_time`, `user_data` and `action_source`. `Purchase` also needs `custom_data.value` (number) and `custom_data.currency` (ISO 4217). `order_id` is optional. ([server event](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/server-event), [custom data](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/custom-data))
- `event_time` is the Unix time in seconds when the fact happened, at most seven days before sending. Meta says one older event makes it reject the whole request. It also documents a 62-day upload period for `physical_store` transactions; CEJ keeps the seven-day limit for every channel. A timestamp is never moved to get an old fact in. ([server event](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/server-event), [using the API](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api), [offline events](https://developers.facebook.com/documentation/ads-commerce/conversions-api/offline-events))
- `action_source` must be the real channel, and using the API means agreeing that it is accurate. Documented values: `email`, `website`, `app`, `phone_call`, `chat`, `physical_store`, `system_generated`, `business_messaging`, `other`. ([server event](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/server-event))
- `website` events also need `event_source_url` (it should match the verified domain) and `client_user_agent`. A customer's phone call or counter visit is not a `website` event. ([server event](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/server-event), [best practices](https://developers.facebook.com/documentation/ads-commerce/conversions-api/best-practices))

| CEJ channel (panel and website)                            | `action_source`                  |
| ---------------------------------------------------------- | -------------------------------- |
| `website`, `phone_call`, `physical_store`, `chat`, `other` | Same value                       |
| Unknown (`null`)                                           | None: the event stays ineligible |

CEJ does not use `email`, `app`, `system_generated` or `business_messaging`. The last one is for conversations started from click-to-Messenger, Instagram or WhatsApp ads and has its own rules: `messaging_channel` and channel identifiers in every sample, other event names (`LeadSubmitted`, not `Lead`), extra token permissions and no deduplication by Meta. A WhatsApp sale must not be relabelled as `business_messaging` without designing that integration. ([business messaging](https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging))

### Customer matching and hashing

- At least one `user_data` parameter is required, and Meta lists weak combinations it rejects. CEJ is stricter: it requires a customer phone or email. ([customer information](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/customer-information-parameters), [best practices](https://developers.facebook.com/documentation/ads-commerce/conversions-api/best-practices))
- Hash with SHA-256 after normalizing. `em`: trim and lowercase. `ph`: digits only, no leading zeros, with country code. Never hash `client_ip_address`, `client_user_agent`, `fbp` or `fbc`. ([customer information](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/customer-information-parameters))
- `normalizePhone` assumes a 10-digit number is Mexican and adds `52`. A 10-digit foreign number would be hashed wrongly.
- Meta also says to always include a hashed `country`, and recommends `external_id`. CEJ sends neither today.

### Destination, token and testing

- A destination is a Pixel or dataset ID; browser and server use the same one. Endpoint: `POST https://graph.facebook.com/{API_VERSION}/{PIXEL_ID}/events`, with up to 1,000 events in `data`. ([get started](https://developers.facebook.com/documentation/ads-commerce/conversions-api/get-started), [using the API](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api))
- On 2026-11-29 the [Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog) listed v27.0 as the latest version (introduced 2026-11-04).
- The token comes from Events Manager (Pixel → Settings → Conversions API → Generate access token) or from a system user assigned to the Pixel. The get-started page says this needs no App Review. ([get started](https://developers.facebook.com/documentation/ads-commerce/conversions-api/get-started))
- **A test event code is not a sandbox.** Meta says events sent with `test_event_code` are not dropped: they reach Events Manager and are used for targeting and measurement. A rehearsal therefore needs its own dataset, never the production one. The code goes at the top level of the request and must not be used in production. ([using the API](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api))
- The [events reference](https://developers.facebook.com/docs/marketing-api/reference/ads-pixel/events/) lists `events_received`, `messages` and `fbtrace_id` among its return structures, with types only and no description of their meaning. It lists errors 100 (invalid parameter), 190 (invalid token) and 200 (permissions). CEJ treats `events_received = 1` with HTTP success as accepted; confirm that reading on the rehearsal dataset.
- Events can take up to 20 minutes to appear. Acceptance, Event Match Quality and attribution are different things. ([verifying setup](https://developers.facebook.com/documentation/ads-commerce/conversions-api/verifying-setup))

### Deduplication

- For the same fact, Pixel `eventID` (fourth `fbq` argument) must equal server `event_id`, and the Pixel event name must equal `event_name`. Meta discards the later copy within 48 hours on the same Pixel ID. Between two server events with the same ID and name, it keeps the first. ([deduplication](https://developers.facebook.com/documentation/ads-commerce/conversions-api/deduplicate-pixel-and-server-events), [using the API](https://developers.facebook.com/documentation/ads-commerce/conversions-api/using-the-api))
- Do not assume a retry sent more than 48 hours after the first receipt is deduplicated. Offline events have separate rules, with a window of up to seven days. ([offline events](https://developers.facebook.com/documentation/ads-commerce/conversions-api/offline-events))

### Terms and permission

The [Meta Business Tools Terms](https://www.facebook.com/legal/terms/businesstools) (served in Spanish, effective 2025-11-03) require the rights, permissions and legal basis to share the data; hashed contact data outside the JavaScript Pixel; and none of the prohibited data, including data about children under 13 and health, financial or other sensitive categories. Their section on cookies and device storage requires a clear notice on every page with a Meta Pixel, including how to opt out, and prior consent where the law requires it. CEJ's public notice has not been checked against this. The linked data processing terms were not read, and this is not legal advice for Mexico.

CEJ also requires explicit customer permission before an event is eligible. That is project policy. The website's `privacy_accepted` field is not stored as marketing permission.

## Outbox and eligibility review

### What holds

- Stable IDs: the table above. `marketing_outbox` is unique on `event_id` and on `(company, event name, fact id)`. `event_id` is unique across companies, and on the website it comes from the browser.
- The fact and its outbox row are written in one transaction (panel request, website request, first order confirmation). A second confirmation returns before inserting.
- A website retry reuses the same request ID while name, phone and quote are unchanged. The database locks per company and ID and returns the existing lead.
- Quotes, copies, exports, shares, imports and payments create no `Lead` or `Purchase`. Imported orders get no outbox row.
- Staff cookies, IP, user agent and identity are never matching inputs. Unknown origin stays `null`.
- The dispatcher needs an enabled, verified destination matching dataset and API version, a test code and a supplied transport. The database only allows `test_only = true`. Rows are leased with `FOR UPDATE SKIP LOCKED` for two minutes; an old lease cannot overwrite a newer result.
- A failed send touches only the outbox row. It never reverses a request or a sale.

### Fixed in T1423

- **A payload could age out while waiting.** The seven-day window was checked only when the payload was built, so a `ready` or `retry` row could be sent later than that. The dispatcher now checks `event_time` just before sending. Outside the window (or without a time) the row goes back to local `pending_eligibility` with `last_error = event_time_outside_window`.
- **Website payloads could send `client_ip_address: null`.** An unknown IP is now left out.

Unit tests cover both. The transport in tests is synthetic: it proves local behavior, not acceptance by the Meta API.

### Limits to settle before a real transport

- Delivery is at least once. If saving the receipt fails, or a batch of ten outlasts the two-minute lease, a row can be sent again with the same ID. Duplicates rely on Meta's deduplication and its 48-hour limit. The transport needs its own timeout (Meta suggests 1,500 ms). ([support](https://developers.facebook.com/documentation/ads-commerce/conversions-api/support))
- A failed receipt save stops the rest of the batch; those rows wait for their lease to expire.
- Every failure is retried, including invalid requests and bad tokens, which Meta's support page says not to retry. Waits are 60, 120, 240 and 480 seconds, and the fifth failure marks the row `dead`.
- The dispatcher does not compare the stored payload's `event_name` and `event_id` with the row's columns.

### Gaps

- Nothing moves a row from `pending_eligibility` to `ready`: only tests build payloads. `prepareBusinessEvent` returns the reasons for ineligibility, but they are not stored.
- The panel shows only a count of marketing intentions that are not accepted (including `dead`). It does not show **what is missing** for each one. The owner's 2026-11-16 decision (do not stop for missing data; show it in the UX) still needs that view.
- Website capture does not store marketing permission, source URL, user agent, IP, `fbp` or `fbc`, and the panel collects none of them. These events stay pending, which does not block the sale.
- While the site's domain has no enabled `company_websites` binding, requests are saved without a company or outbox row, although the browser Pixel `Lead` can still fire.

## Missing external prerequisites

All are needed before the first external test. Never commit a token or test code.

| #   | Prerequisite                                                                                                                                                                                                                                                                                                        | Who provides it                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 1   | For each company, a dedicated rehearsal Pixel or dataset, separate from production, and access to its Events Manager                                                                                                                                                                                                | Owner                                              |
| 2   | Confirmation of the mapping: request → `Lead`, confirmed order → `Purchase`                                                                                                                                                                                                                                         | Owner                                              |
| 3   | Test Events code for that dataset                                                                                                                                                                                                                                                                                   | Owner                                              |
| 4   | Access token for that dataset, loaded by the owner into the secret store                                                                                                                                                                                                                                            | Owner                                              |
| 5   | Eligibility data for the events to test: explicit customer permission, the customer's own phone or email that can match a Meta account (Meta may discard test events that do not), and the real channel. `website` also needs source URL and user agent, with the domain verified. `Purchase` needs value and `MXN` | Owner and customer; capturing it needs development |
| 6   | Privacy notice and consent text checked against Meta's terms and the applicable law. Review and drafts to approve: [meta-privacy-review.md](meta-privacy-review.md) (T1636)                                                                                                                                         | Owner                                              |
| 7   | Specific authorization for the external test: which company, dataset and facts                                                                                                                                                                                                                                      | Owner                                              |
| 8   | After 1–7: a real HTTP transport with a timeout, a verified `marketing_destinations` row (`dataset_id`, `api_version`, `verified`, `enabled`, `test_only`), and a way to build payloads and set rows to `ready`                                                                                                     | Development                                        |

### Rehearsal test status (2026-12-02)

- Prerequisites 1–4 and 6 are provided (dataset «CEJ ensayo» `1905174943820664`; token and test code in the secret store; T1636 review merged in PR 37). Paco authorized the test on 2026-12-02 (a second send was approved after the first): his own request, company CEJ, only that dataset. Production, other datasets and other people's data stay out.
- **Run on 2026-12-02 by Paco, in his own shell** (the agent may not read the secret store). Two sends, both to dataset `1905174943820664` only:
  1. 09:11 (UTC−7): HTTP 200, `events_received: 1`, `fbtrace_id` `AXZkZ94YYuS61j85_o5lXRV`. Meta warned that the test code did not match an active Test Events session for `website` events, so the event was received but not shown in Test Events. Paco approved a second send.
  2. 09:17 (UTC−7): HTTP 200, `events_received: 1`, no messages, `fbtrace_id` `A-ttYLE0WbT3mKVAJy0rN_Y`. Code taken from Test Events with the source set to **Website**. Paco confirmed the `Lead` appears in Events Manager → Test events.
- The test uses [`scripts/meta-test-event.mjs`](../scripts/meta-test-event.mjs), not the dispatcher (prerequisite 8, the real transport, is still open). It sends one `Lead` (`action_source: website`, hashed phone or email, event ID `test:t1423:<uuid>`) to the hard-coded dataset with `test_event_code`. Dry run by default; `--send` calls Meta. Variables: `META_TEST_TOKEN`, `META_TEST_EVENT_CODE`, `META_TEST_PHONE` or `META_TEST_EMAIL`, `META_TEST_SOURCE_URL` (full URL with `https://` on the verified domain), optional `META_TEST_USER_AGENT`, `META_API_VERSION` (default `v27.0`).
- The Test Events code must come from a session opened with the **Website** source; a code from another source is accepted with HTTP 200 but the event does not show.
- On Windows with Node 24 the script may end with `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)` after printing Meta's response. It happens at process exit and does not affect the send.

Production sending is outside this list. It needs a separate decision, because the database currently makes a production destination impossible.
