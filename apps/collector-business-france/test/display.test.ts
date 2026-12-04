import { expect, test } from "vitest";
import { displayFields } from "../src/display.ts";
import type { Job } from "../src/job.ts";

function job(changes: Partial<Job> = {}): Job {
  return {
    id: 123,
    missionTitle: "Software Engineer",
    missionStartDate: "2026-06-01T00:00:00",
    missionEndDate: "2027-06-01T00:00:00",
    creationDate: "2026-05-31T00:00:00",
    missionDuration: 12,
    activitySectorN1: "Tech",
    organizationName: "Example Corp",
    countryName: "Canada",
    cityName: "Montreal",
    cityAffectation: "Montreal",
    indemnite: 2500,
    contactEmail: "jobs@example.com",
    contactName: "Jane Doe",
    specializations: [],
    contactURL: null,
    ...changes,
  };
}

test("job embed displays job specializations", () => {
  const fields = displayFields(
    job({
      specializations: [
        {
          specializationId: "24",
          specializationLabel: "SYSTEMES ET LOGICIELS INFORMATIQUES",
          specializationLabelEn: "INFORMATION SYSTEMS",
          specializationParentId: null,
        },
        {
          specializationId: "216",
          specializationLabel: "MARKETING - COMMUNICATION",
          specializationLabelEn: "MARKETING COMMUNICATION",
          specializationParentId: null,
        },
      ],
    }),
  );
  expect(fields).toContainEqual({
    inline: true,
    name: ":label: Specialization(s)",
    value: "SYSTEMES ET LOGICIELS INFORMATIQUES, MARKETING - COMMUNICATION",
  });
  expect(fields).toContainEqual({ inline: true, name: ":outbox_tray: Application", value: "Business France" });
});

test("job embed displays external application link", () => {
  const applicationUrl = "https://prose.com/careers?ashby_jid=d93116e8";
  const fields = displayFields(job({ contactURL: applicationUrl }));
  expect(fields).toContainEqual({
    inline: true,
    name: ":outbox_tray: Application",
    value: `[Site externe](${applicationUrl})`,
  });
});
