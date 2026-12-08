import { type Source, toPayload } from "@bovie/offer-events";
import { sampleEvent } from "@bovie/test-support";
import { expect, test } from "vitest";
import { discordPayload } from "../src/delivery.ts";

test.each<[Source, string]>([
  ["business_france", "Business France"],
  ["workday", "Workday"],
])("the card footer names the source (%s)", (source, label) => {
  const embed = discordPayload(sampleEvent("ABC", { source })).embeds[0];
  expect(embed?.footer).toEqual({ text: label });
});

test("a card with its footer fits Discord's text limit", () => {
  const offer = toPayload(sampleEvent()).offer;
  const event = sampleEvent("ABC", {
    offer: { ...offer, fields: Array.from({ length: 10 }, () => ({ name: "Notes", value: "x".repeat(1024) })) },
  });
  const embed = discordPayload(event).embeds[0]!;
  const text = [embed.title, embed.footer.text, ...embed.fields.flatMap((field) => [field.name, field.value])];
  expect(text.reduce((total, part) => total + part.length, 0)).toBeLessThanOrEqual(6000);
});

test.each([
  ["FR", "Paris", "Paris, France"],
  ["US", "", "États-Unis"],
  ["", "Paris", "Paris"],
  ["", "", "N/A"],
])("a card without fields shows the place with the French country name (%s, %s)", (country, city, place) => {
  const offer = toPayload(sampleEvent()).offer;
  const event = sampleEvent("ABC", { offer: { ...offer, country, city, fields: [], locations: [] } });
  const fields = discordPayload(event).embeds[0]?.fields;
  expect(fields?.find((field) => field.name === "Lieu")?.value).toBe(place);
});

test("a card without fields shows every place of the offer", () => {
  const offer = toPayload(sampleEvent()).offer;
  const locations = [
    { country: "FR", city: "Paris" },
    { country: "ES", city: "Madrid" },
    { country: "US", city: "" },
  ];
  const event = sampleEvent("ABC", { offer: { ...offer, country: "FR", city: "Paris", fields: [], locations } });
  const fields = discordPayload(event).embeds[0]?.fields;
  expect(fields?.find((field) => field.name === "Lieu")?.value).toBe("Paris, France · Madrid, Espagne · États-Unis");
});
