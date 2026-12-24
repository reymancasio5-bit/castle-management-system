import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { airtableSource, intakeListing } from "../src/lib/airtable-intake";
import workflow from "../public/integrations/airtable-intake.n8n.json";

// Execute the same script that Airtable runs, with synthetic inputs, no network
// and no access to the user's base. Verify its output against Castle's schema.
const script = readFileSync("deploy/airtable/submit-listing.mjs", "utf8");
const path = workflow.nodes.find(node => node.type === "n8n-nodes-base.webhook")!.parameters.path;
const recordId = "rec12345678901234";
const key = randomBytes(32).toString("hex");

async function trigger(values: Record<string, string>, status = "created", secret = key) {
  let payload: unknown;
  let confirmation: string | undefined;
  const result = runInNewContext("(async () => {\n" + script + "\n})()", {
    input: { config: () => ({ recordId }), secret: { CASTLE_N8N_KEY: secret } },
    base: { id: airtableSource.baseId, getTable: (id: string) => {
      assert.equal(id, airtableSource.tableId);
      return { selectRecordAsync: async (id: string, options: { fields: string[] }) => {
        assert.equal(id, recordId);
        assert.equal(options.fields.length, 16);
        return { getCellValueAsString: (field: string) => {
          assert(options.fields.includes(field));
          return values[field] ?? "";
        } };
      } };
    } },
    fetch: async (url: string, request: { method: string; headers: Record<string, string>; body: string; redirect: string }) => {
      assert.equal(url, "https://n8n-with-ai-assistant-v2no.srv2303194.hstgr.cloud/webhook/" + path);
      assert.equal(request.method, "POST");
      assert.equal(request.redirect, "error");
      assert.equal(request.headers["X-Airtable-Webhook-Key"], key);
      assert(!request.body.includes(key));
      payload = JSON.parse(request.body);
      return Response.json({ status });
    },
    output: { set: (name: string, value: string) => {
      assert.equal(name, "status");
      confirmation = value;
    } },
  });
  await result;
  assert.equal(confirmation, status);
  return intakeListing(payload, "specialist");
}

test("the Airtable script maps bilingual listing fields and excludes unrequested information", async () => {
  const listing = await trigger({
    fld5qKYyIBgbwUKXW: "  湖畔小屋  ", fldGgZnFxTjPh0ymL: "100 Example Street",
    fldsBNqVEBZ64tz2M: "Unit 2", fldnRezbXAW0WiRil: "Toronto", fldl09orXZzrSasjA: "ON",
    fldWN45YSG2ZHZcVu: "A1A 1A1", fldl4Nkf7n2qk5Igt: "CA", fldFpuc7z8J2Itfqc: "House 独立屋",
    fldFN6xVFHjCmx41Q: "3", fldGhm3NYArE08ggq: "6", fldAgqZIrrxp5TBki: "2", fldbHFnCto6O2neQS: "1",
    fldCu64AXoqWykl2Z: "Jordan", fldcemXGnG9wGW1hK: "416 555 0100", fldLd9S0aaFWwk3zO: "jordan@example.com",
    fldRb7g0lD7wvyYDj: "private document", fldMAD91fBfy2PXBy: "Active 运营中",
  });
  assert.equal(listing.recordId, recordId);
  assert.equal(listing.input.stage, "Intake");
  assert.equal(listing.input.assigneeId, "specialist");
  assert.equal(listing.input.name, "湖畔小屋");
  assert.equal(listing.input.address, "100 Example Street, Unit 2, Toronto, ON, A1A 1A1, CA");
  assert.equal(listing.input.propertyType, "House");
  assert.equal(listing.input.bedrooms, 3);
  assert.equal(listing.input.bathrooms, 2.5);
  assert.equal(listing.input.guests, 6);
  assert.equal(listing.input.contactEmail, "jordan@example.com");
  assert(!JSON.stringify(listing).includes("private document"));
});

test("partial rows fall back to Property ID or street and never invent missing counts", async () => {
  const street = { fldGgZnFxTjPh0ymL: "12 Example Lane" };
  const listing = await trigger({ ...street, fldG00RrcNHDkmoLR: "P100", fldFN6xVFHjCmx41Q: "TBC" }, "duplicate");
  assert.equal(listing.input.name, "P100");
  assert.equal(listing.input.bedrooms, null);
  assert.equal(listing.input.bathrooms, null);
  assert.equal((await trigger(street)).input.name, "12 Example Lane");
  await assert.rejects(trigger({}, "created"), /street address/);
  await assert.rejects(trigger(street, "created", ""), /CASTLE_N8N_KEY/);
  await assert.rejects(trigger(street, "pending"), /did not confirm/);
});
