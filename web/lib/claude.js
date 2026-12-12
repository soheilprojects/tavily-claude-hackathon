// Claude turns messy truck web pages (and schedule or menu images) into
// structured data. Every call is optional: without ANTHROPIC_API_KEY the
// pipeline falls back to simple heuristics.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

const MODEL = "claude-opus-5-5";

export const claudeEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);

let client = null;
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

const MenuItem = z.object({
  item: z.string(),
  price: z.string().describe("As written, e.g. $12.00. Empty string if not shown."),
  section: z.string().describe("Menu section heading, or empty string"),
  vegan: z.boolean(),
  glutenFree: z.boolean(),
  popular: z.boolean().describe("True only if the page marks it popular, a favorite, signature or best seller"),
  image: z.string().describe("URL of this item's photo if one of the given image URLs clearly shows it, else empty string"),
});

const Stop = z.object({
  date: z.string().describe("YYYY-MM-DD. Use the current or next year so the date is closest to today."),
  startTime: z.string().describe("24h HH:MM, or empty string"),
  endTime: z.string().describe("24h HH:MM, or empty string"),
  place: z.string(),
  address: z.string().describe("Street address with city if shown, else empty string"),
});

const TruckProfile = z.object({
  isFoodTruck: z.boolean().describe("True if this page is for a food truck, cart or mobile vendor"),
  name: z.string(),
  cuisines: z.array(z.string()).describe("1 to 3 short cuisine labels, e.g. Mexican, Korean, Sandwiches"),
  description: z.string().describe("One sentence, plain words"),
  hasVeganOptions: z.boolean(),
  hasGlutenFreeOptions: z.boolean(),
  phone: z.string(),
  email: z.string(),
  orderUrl: z.string(),
  menu: z.array(MenuItem).describe("Only items actually listed on the page"),
  stops: z.array(Stop).describe("Dated schedule entries written as text on the page, if any"),
  scheduleImageUrl: z.string().describe("URL of an image that looks like the truck's schedule or menu, or empty string"),
});

const ImageRead = z.object({
  menu: z.array(MenuItem),
  stops: z.array(Stop),
});

async function parse(content, schema, maxTokens = 16000) {
  const res = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(schema) },
    messages: [{ role: "user", content }],
  });
  if (res.stop_reason === "refusal") throw new Error("Claude declined this page");
  return res.parsed_output;
}

const today = () => new Date().toISOString().slice(0, 10);

export async function extractProfile({ url, text, imageUrls = [] }) {
  const prompt = `Today is ${today()}. Below is the text of a web page for a Seattle-area food business (${url}).
Pull out the facts as structured data. Only use what the page says; leave fields empty when the page doesn't say.
Candidate image URLs on the page (pick one for scheduleImageUrl only if its name or context suggests a schedule or menu):
${imageUrls.slice(0, 30).join("\n") || "(none)"}

PAGE TEXT:
${text}`;
  return parse([{ type: "text", text: prompt }], TruckProfile);
}

export async function readScheduleImage(imageUrl, truckName) {
  const prompt = `Today is ${today()}. This image is from the website of ${truckName}, a food truck.
If it shows a schedule, list each dated stop. If it shows a menu, list the items with prices.
Return empty lists for anything the image doesn't show.`;
  return parse(
    [
      { type: "image", source: { type: "url", url: imageUrl } },
      { type: "text", text: prompt },
    ],
    ImageRead,
  );
}
