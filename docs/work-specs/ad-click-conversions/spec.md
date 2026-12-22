# Ad click conversions

## Goal

Measure whether OpenAI ad visits produce verified registrations and a first hosted production within 14 days, to assess whether the campaign is worth its budget.

## Decisions and acceptance

- Separate optional consent on tagged visits to the hosted site. Respect browser privacy signals, with withdrawal under Settings / Privacy. Undecided, declined and offline visits produce no ad measurement records.
- Keep the original click reference on the server for at most 30 days after consent. Associate it once with a new verified account, for email confirmation and Google sign-in. Send one `registration_completed` event with a stable event identifier. Returning accounts and expired clicks cannot create registrations.
- Record the first successfully persisted hosted production privately, once, within 14 days of signup. Aggregate daily registrations, delivery status and mature cohort activation. Retain the cohort for at most 90 days.
- Send only the click reference, timestamp, opaque event ID and standard event fields to OpenAI. Leave campaign delivery and budgets untouched. Any tracking outage must leave signup and publication functional.

## Operating the integration

Production server environment variables are `OPENAI_ADS_PIXEL_ID` and `OPENAI_ADS_CONVERSION_KEY`. Set the key as a production-only secret, with no browser-exposed prefix. A missing credential leaves measurement inactive. Follow the [OpenAI Conversions API documentation](https://developers.openai.com/ads/conversions-api); a `validate_only: true` request checks the API without recording a conversion.

Read `select * from public.ad_conversion_report();` through the service-owner database connection. Rows group consented ad arrivals by UTC day and optional campaign and ad labels. For each new ad, use a unique lowercase slug in `utm_campaign` and `utm_content` in its landing URL. Both labels remain in the private aggregate report. Consented-click counts are reported only for the recent 30-day window, since unregistered click records expire. Registrations and first published productions are retained for 90 days. The mature publication rate is `mature_first_publications / mature_registrations` for cohorts with a full 14 days to activate. The report holds all opted-in ad cohorts privately; the Ads Manager registration event supplies campaign attribution. The tracking intentionally cannot attribute visitors who decline, use privacy signals, or confirm on another browser without a consent cookie.
