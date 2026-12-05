#!/usr/bin/env node
// One-off Meta Conversions API rehearsal (T1423). Sends ONE Lead to the "CEJ ensayo"
// dataset with the Test Events code. The dataset ID is hard-coded: no variable can change it.
//
// Dry run (default, no network):  node scripts/meta-test-event.mjs
// Real send:                      node scripts/meta-test-event.mjs --send
//
// Inputs come only from environment variables (the owner loads them from the secret
// store in his own shell; never commit them):
//   META_TEST_TOKEN        access token of the rehearsal dataset
//   META_TEST_EVENT_CODE   Test Events code (TESTxxxxx)
//   META_TEST_PHONE        the owner's own phone (or META_TEST_EMAIL), used hashed
//   META_TEST_EMAIL
//   META_TEST_SOURCE_URL   page of the verified domain (action_source "website")
//   META_TEST_USER_AGENT   optional, defaults to a generic browser string
//   META_API_VERSION       optional, defaults to v27.0
import { createHash, randomUUID } from "node:crypto";

const DATASET_ID = "1905174943820664"; // «CEJ ensayo». Hard-coded on purpose.
const env = process.env;
const send = process.argv.includes("--send");
const sha = (text) => createHash("sha256").update(text).digest("hex");

const missing = [
  "META_TEST_TOKEN",
  "META_TEST_EVENT_CODE",
  "META_TEST_SOURCE_URL",
].filter((name) => !env[name]);
if (!env.META_TEST_PHONE && !env.META_TEST_EMAIL)
  missing.push("META_TEST_PHONE or META_TEST_EMAIL");
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(", ")}`);
  process.exit(2);
}

const userData = {};
if (env.META_TEST_PHONE) {
  let digits = env.META_TEST_PHONE.replace(/\D/g, "").replace(/^0+/, "");
  // Same rule as lib/phone.ts normalizePhone
  if (digits.length === 10) digits = `52${digits}`;
  else if (/^521\d{10}$/.test(digits)) digits = `52${digits.slice(3)}`;
  userData.ph = [sha(digits)];
}
if (env.META_TEST_EMAIL)
  userData.em = [sha(env.META_TEST_EMAIL.trim().toLowerCase())];
userData.client_user_agent =
  env.META_TEST_USER_AGENT ?? "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

const event = {
  event_name: "Lead",
  event_id: `test:t1423:${randomUUID()}`,
  event_time: Math.floor(Date.now() / 1000),
  action_source: "website",
  event_source_url: env.META_TEST_SOURCE_URL,
  user_data: userData,
};
const body = { data: [event], test_event_code: env.META_TEST_EVENT_CODE };
const version = env.META_API_VERSION ?? "v27.0";
const url = `https://graph.facebook.com/${version}/${DATASET_ID}/events`;

const out = (text) => process.stdout.write(`${text}\n`);

out(`Destination: ${url}`);
out(
  `Payload: ${JSON.stringify(
    {
      ...body,
      data: [
        {
          ...event,
          user_data: {
            ...userData,
            ph: userData.ph && ["<sha256 hidden>"],
            em: userData.em && ["<sha256 hidden>"],
          },
        },
      ],
      test_event_code: "***",
    },
    null,
    2,
  )}`,
);
if (!send) {
  out("Dry run only. Add --send to call Meta.");
  process.exit(0);
}

let response;
try {
  response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.META_TEST_TOKEN}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
} catch (error) {
  console.error(`Request failed: ${error?.name}: ${error?.message}`);
  process.exit(1);
}
out(`HTTP ${response.status}`);
out(await response.text()); // events_received, messages, fbtrace_id
process.exit(response.ok ? 0 : 1);
