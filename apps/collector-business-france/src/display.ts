/** The Business France display fields of a discovery event, which Discord shows as embed fields. */
import { countryName, type DisplayField, truncate } from "@bovie/offer-events";
import { externalApplicationUrl, type Job, jobCity, jobCountry } from "./job.ts";

/** "DD/MM/YYYY" for an ISO 8601 date or date-time, in the time zone the value states. */
function formatDate(value: string): string {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})(?:[T ].*)?$/.exec(value);
  if (match === null) {
    throw new RangeError(`Invalid ISO date: ${value}`);
  }
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}

/** The offer's embed fields. Empty values are dropped and long ones cut to 1024 characters. */
export function displayFields(job: Job): DisplayField[] {
  const specializations = job.specializations?.length
    ? job.specializations.map((specialization) => specialization.specializationLabel).join(", ")
    : "N/A";
  const posted = job.creationDate ? formatDate(job.creationDate) : "N/A";
  const externalUrl = externalApplicationUrl(job);
  const application = externalUrl ? `[Site externe](${externalUrl})` : "Business France";

  const fields = [
    { name: ":hot_springs: Entreprise", value: job.organizationName },
    { name: ":satellite_orbital: Posté le", value: posted },
    { name: ":calendar: Durée", value: `${job.missionDuration} mois` },
    { name: ":gear: Secteur", value: job.activitySectorN1 || "N/A" },
    { name: ":world_map: Pays", value: countryName(jobCountry(job)) || "N/A" },
    { name: ":cityscape: Ville", value: jobCity(job) || "N/A" },
    { name: ":money_with_wings: Salaire", value: `${job.indemnite}e` },
    { name: ":person_running: Début", value: formatDate(job.missionStartDate) },
    { name: ":checkered_flag: Fin", value: formatDate(job.missionEndDate) },
    { name: ":e_mail: Email", value: job.contactEmail || "N/A" },
    { name: ":person_bald: Contact", value: job.contactName || "N/A" },
    {
      name: ":globe_with_meridians: Business France",
      value: `[Voir offre](https://mon-vie-via.businessfrance.fr/offres/${job.id})`,
    },
    { name: ":outbox_tray: Application", value: application },
    { name: ":label: Specialization(s)", value: specializations },
  ];

  // The event contract caps values at 1024 characters, like Discord's embed fields.
  return fields
    .filter((field) => field.value)
    .map((field) => ({ name: field.name, value: truncate(field.value, 1024), inline: true }));
}
