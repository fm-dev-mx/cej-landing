#!/usr/bin/env node
// One-off Meta Conversions API rehearsal (T1423). Sends ONE Lead to the "CEJ ensayo"
// dataset with the Test Events code. Production datasets are refused.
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
  if (digits.length === 10) digits = `52${digits}`; // Mexican number, same rule as normalizePhone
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

console.log(`Destination: ${url}`);
console.log(
  "Payload:",
  JSON.stringify({ ...body, test_event_code: "***" }, null, 2),
);
if (!send) {
  console.log("Dry run only. Add --send to call Meta.");
  process.exit(0);
}

const response = await fetch(
  `${url}?access_token=${encodeURIComponent(env.META_TEST_TOKEN)}`,
  {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  },
);
const text = await response.text();
console.log(`HTTP ${response.status}`);
console.log(text); // events_received, messages, fbtrace_id (no secrets in the response)
process.exit(response.ok ? 0 : 1);
