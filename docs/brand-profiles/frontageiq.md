# FrontageIQ

**Find land worth splitting.** FrontageIQ is a free parcel map and land split calculator built by Sweetwater Technology. It helps people evaluating land purchases in Forsyth County, Georgia, test lot prices, development costs and a target margin before they decide how much to offer.

## Messaging

Start with one decision the reader can test. “What would you offer?” leads into the public four-lot example on Dr Bramblett Road. Show how the estimated margin changes if one lot sells for less, a site improvement costs more, or the project loses a lot. Give the reader a specific action, such as changing a purchase price or comparing a local sale. The primary invitation is **[Explore 234 parcels](https://frontageiq.com/explore/#county)**. The map and calculator work without sign-in.

Keep the tone practical, direct and clear about uncertainty. Distinguish estimates from observed sales. Describe profit as pretax and margin as a share of gross sales. The calculator works back from the target margin and estimated costs to an offer limit. The actual asking price and owner’s willingness to sell are unknown.

- The December 16, 2026 snapshot covers 234 selected parcels in Forsyth County, Georgia. It includes 14 preliminary layouts on the review list, 22 on hold and 198 acreage estimates. Six North Forsyth sales inform the starting lot prices.
- Treat the county’s 2027 land value as a hypothetical purchase price. Keep the label **Concept only** with illustrative layouts. Never imply a current listing, official approval, survey, appraisal, guaranteed return or buildable lot. Encourage independent checks of access, zoning, septic suitability, utilities, boundaries and costs.
- Guests can save locally. Email sign-in enables cross-device saves and manual import. Anyone with a shared link can see the selected parcel and the figures encoded in it. Use fictional assumptions for demonstrations. Keep real user scenarios, support messages and account details private.

## Visual identity

| Role | Color |
| --- | --- |
| Forest green and primary actions | `#0C4033` |
| Ink | `#112F26` |
| Lime action and headline accent | `#CCFA82` |
| White surface | `#FFFFFF` |
| Hero background | `#092C23` |
| IQ in the wordmark | `#158454` |
| Supporting text | `#53665D` |
| Dividers | `#D9E3DC` |
| Calculator actions | `#106449` |
| Focus outline | `#2C99E0` |

Use Segoe UI with a system sans-serif fallback for headlines and body copy. The homepage sets the final word “splitting.” in italic Georgia. Keep the casing **FrontageIQ** and preserve the three slanted strips of the original mark. The supplied [SVG](https://frontageiq.com/favicon.svg) and [PNG](https://frontageiq.com/apple-touch-icon.png) show the mark on a rounded dark green square. Use readable figures and a simple illustrative parcel outline. Check rights for third-party imagery and parcel data before reusing the [demo cover](https://frontageiq.com/media/frontageiq-cover.webp) or map assets outside the app.

## Public references

- [Home, product tour and FAQ](https://frontageiq.com/) and [42-second demo](https://frontageiq.com/media/frontageiq-demo.mp4).
- [Map and calculator](https://frontageiq.com/explore/) and [worked offer example](https://frontageiq.com/land-split-guide/).
- [Support Center](https://frontageiq.com/support/) and [team@frontageiq.com](mailto:team@frontageiq.com).
- [Privacy notice](https://frontageiq.com/privacy/) and [terms of use](https://frontageiq.com/terms/).

## Trellis reporting

The branch registry and Brand Intelligence use `frontageiq`. The creative profile uses `frontageiq.com`. The marketing profile uses the UUIDs of that branch and its active identity. A conflicting domain, inactive branch or mismatched identity requires review before linking.

If the branch was created with **Add Branch**, the migration can complete an active, internal `frontageiq` row with a blank website, exact name **FrontageIQ**, tagline **Find land worth splitting.** and primary color `#0C4033`. It fills blank fields and replaces the form’s default secondary color, accent, font and tone. It preserves custom values, connections and existing brand profiles. Once the website is set, rerunning the migration leaves the branch unchanged.

Count permanent, non-admin accounts by their first email confirmation during the selected 7-day or 30-day New York reporting window. Keep returning sign-ins, browser saves, imports, support requests and analytics consent separate. The signup connection should expose aggregate counts only. No profile, scenario or support table mappings are needed.

The public site credits Sweetwater Technology. Keep the legal entity, postal address, outbound marketing sender and unsubscribe endpoint unset until verified. Use the support address for contact. The brand setup assigns no operators or campaign permissions.

## Verification

Run `node tests/frontageiq-branch-sql.mjs` with PGlite installed, or supply the path to a local PGlite module as its first argument. The test runs the data migration against an isolated in-memory fixture and checks reruns, preservation of custom values, mismatched links and rollback on conflict.
