import { expect, test } from "vitest";
import { externalApplicationUrl, parseJob } from "../src/job.ts";

test("job detects external application url", () => {
  const url = "https://prose.com/careers?ashby_jid=d93116e8";
  expect(externalApplicationUrl({ contactURL: url })).toBe(url);
});

test("job ignores internal application url", () => {
  expect(externalApplicationUrl({ contactURL: "https://mon-vie-via.businessfrance.fr/offres/244342" })).toBeNull();
});

test("job ignores application url on the offers api host", () => {
  const url = "https://api-mon-vie-via.businessfrance.fr/api/Offers/details/244342";
  expect(externalApplicationUrl({ contactURL: url })).toBeNull();
});

test("job ignores empty application url", () => {
  expect(externalApplicationUrl({ contactURL: "" })).toBeNull();
});

test("job ignores fields the collector does not read", () => {
  // Business France changes unused fields; only the fields shown on Discord matter.
  const job = parseJob({
    id: 1,
    missionTitle: "Engineer",
    organizationName: "Example",
    countryName: "Canada",
    cityName: "Montreal",
    cityAffectation: "Montreal",
    missionStartDate: "2026-06-01",
    missionEndDate: "2027-06-01",
    creationDate: "2026-05-01",
    missionDuration: 12,
    activitySectorN1: "Tech",
    indemnite: 2500,
    contactEmail: null,
    contactName: null,
    specializations: null,
    viewCounter: "unexpected",
  });
  expect(job.missionTitle).toBe("Engineer");
});
