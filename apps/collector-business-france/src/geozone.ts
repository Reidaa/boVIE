/**
 * The Business France geographic zones. The CLI offers their names as `--geozone` choices.
 * Source: GET https://civiweb-api-prd.azurewebsites.net/api/Offers/repository/geographic-zones
 */

export interface GeographicZone {
  geographicZoneId: string;
  geographicZoneLabelEn: string;
}

export const ZONES: readonly GeographicZone[] = [
  { geographicZoneId: "1", geographicZoneLabelEn: "AFRIQUE SUBSAHARIENNE" },
  { geographicZoneId: "2", geographicZoneLabelEn: "AMERIQUE DU NORD" },
  { geographicZoneId: "3", geographicZoneLabelEn: "AMERIQUE LATINE" },
  { geographicZoneId: "4", geographicZoneLabelEn: "ASIE ET PACIFIQUE" },
  { geographicZoneId: "5", geographicZoneLabelEn: "EUROPE OCCIDENTALE" },
  { geographicZoneId: "6", geographicZoneLabelEn: "EUROPE CENTRALE ET ORIENTALE" },
  { geographicZoneId: "7", geographicZoneLabelEn: "AFRIQUE DU NORD" },
  { geographicZoneId: "8", geographicZoneLabelEn: "PROCHE ET MOYEN ORIENT" },
];

/** The zone names in lower case. */
export function getZoneNames(): string[] {
  return ZONES.map((zone) => zone.geographicZoneLabelEn.toLowerCase());
}

/** The ID of the zone named `name` (case-insensitive, surrounding spaces ignored), or null. */
export function getZoneIdFromName(name: string): string | null {
  const normalized = name.trim().toLowerCase();
  return ZONES.find((zone) => zone.geographicZoneLabelEn.toLowerCase() === normalized)?.geographicZoneId ?? null;
}
