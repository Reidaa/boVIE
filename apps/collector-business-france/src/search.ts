/**
 * The body of a Business France search request, with the API's camelCase keys in the order
 * the API client sends them. The collector also hashes it into its checkpoint key.
 */

export interface SearchParameters {
  activitySectorId: number[];
  companiesSizes: string[];
  countriesIds: string[];
  entreprisesIds: number[];
  geographicZones: string[];
  missionsDurations: string[];
  missionsTypesIds: string[];
  specializationsIds: string[];
  studiesLevelId: string[];
  missionStartDate: string | null;
  limit: number;
  query: string;
  skip: number;
}

/** Search parameters with the API defaults, then `changes`. */
export function searchParameters(changes: Partial<SearchParameters> = {}): SearchParameters {
  return {
    activitySectorId: [],
    companiesSizes: [],
    countriesIds: [],
    entreprisesIds: [],
    geographicZones: [],
    missionsDurations: [],
    missionsTypesIds: [],
    specializationsIds: [],
    studiesLevelId: [],
    missionStartDate: null,
    limit: 10,
    query: "",
    skip: 0,
    ...changes,
  };
}
