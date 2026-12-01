import { ZodError } from "zod";
import { expect, test } from "vitest";
import { configFromParams } from "../src/config.ts";

test("config from params", () => {
  const specializations = ["Information Systems"];
  const config = configFromParams({ limit: 100, regions: ["AMERIQUE DU NORD"], specializations, countries: [] });
  expect(config.search.limit).toBe(100);
  expect(config.search.specializations).toHaveLength(specializations.length);
  expect(config.search.countries).toHaveLength(3);
});

test("config from params with an invalid region", () => {
  expect(() =>
    configFromParams({
      limit: 100,
      regions: ["Invalid Region"],
      specializations: ["Information Systems"],
      countries: ["Germany", "Canada"],
    }),
  ).toThrow("Invalid geographic zone");
});

test("config from params with an invalid specialization", () => {
  expect(() =>
    configFromParams({
      limit: 100,
      regions: ["AMERIQUE DU NORD"],
      specializations: ["Invalid Specialization"],
      countries: ["Germany", "Canada"],
    }),
  ).toThrow("Invalid specialization");
});

test("a country name selects its ID in any case", () => {
  for (const country of ["canada", "CANADA"]) {
    const config = configFromParams({ limit: 10, regions: [], specializations: [], countries: [country] });
    expect(config.search.countries).toEqual(["CA"]);
  }
});

test("config from params with an invalid country", () => {
  expect(() =>
    configFromParams({
      limit: 100,
      regions: ["AMERIQUE DU NORD"],
      specializations: ["Information Systems"],
      countries: ["Invalid Country"],
    }),
  ).toThrow("Invalid country");
});

test("config from params with an invalid limit", () => {
  expect(() =>
    configFromParams({
      limit: -10,
      regions: ["AMERIQUE DU NORD"],
      specializations: ["Information Systems"],
      countries: [],
    }),
  ).toThrow(ZodError);
});

test("search ids are sorted", () => {
  // The collector hashes the search into its checkpoint key, so the IDs must have a stable order.
  const config = configFromParams({
    limit: 10,
    regions: ["Europe Occidentale", "Asie et Pacifique"],
    specializations: ["Information Systems", "Business", "Marketing Communication"],
    countries: [],
  });
  expect(config.search.countries).toEqual([...config.search.countries].sort());
  expect(config.search.specializations).toEqual([...config.search.specializations].sort());
});
