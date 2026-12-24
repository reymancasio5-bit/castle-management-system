// Airtable automation, Run a script. Bind recordId to the triggering record ID
// and CASTLE_N8N_KEY to a secret shared only with n8n's Receive listing node.
const { recordId } = input.config();
const key = typeof input.secret === "function" ? input.secret("CASTLE_N8N_KEY") : input.secret?.CASTLE_N8N_KEY;
if (!key || key.length < 32) throw new Error("Set the CASTLE_N8N_KEY automation secret before sending listings.");

const baseId = "appfDJnjWhO3wYr2I";
const tableId = "tblu2fDEkHsq15cEw";
if (base.id !== baseId || !/^rec[A-Za-z0-9]{14}$/.test(recordId)) throw new Error("Check the listing trigger.");

// Use field IDs so changing a bilingual label will not change the mapping.
const fields = {
  propertyId: "fldG00RrcNHDkmoLR", name: "fld5qKYyIBgbwUKXW",
  street: "fldGgZnFxTjPh0ymL", unit: "fldsBNqVEBZ64tz2M", city: "fldnRezbXAW0WiRil",
  province: "fldl09orXZzrSasjA", postalCode: "fldWN45YSG2ZHZcVu", country: "fldl4Nkf7n2qk5Igt",
  contact: "fldCu64AXoqWykl2Z", phone: "fldcemXGnG9wGW1hK", email: "fldLd9S0aaFWwk3zO",
  propertyType: "fldFpuc7z8J2Itfqc", bedrooms: "fldFN6xVFHjCmx41Q", guests: "fldGhm3NYArE08ggq",
  fullBaths: "fldAgqZIrrxp5TBki", halfBaths: "fldbHFnCto6O2neQS",
};
const record = await base.getTable(tableId).selectRecordAsync(recordId, { fields: Object.values(fields) });
if (!record) throw new Error("The listing is no longer available.");
const read = field => record.getCellValueAsString(fields[field]).trim().replace(/\s+/g, " ");
function count(field, max, min = 0) {
  const value = read(field);
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
}

const street = read("street");
if (!street) throw new Error("Fill in the street address before sending the listing.");
const full = count("fullBaths", 100);
const half = count("halfBaths", 100);
const type = read("propertyType").split(" ")[0];
const propertyTypes = new Map([
  ["Condo/Apartment", "Condo"], ["House", "House"], ["Semi-detached", "House"],
  ["Townhouse", "Townhouse"], ["Cottage/Cabin", "Cabin"],
]);
const listing = {
  baseId, tableId, recordId,
  name: read("name") || read("propertyId") || street,
  address: [street, read("unit"), read("city"), read("province"), read("postalCode"), read("country")].filter(Boolean).join(", "),
  contactName: read("contact"), contactEmail: read("email"), contactPhone: read("phone"),
  propertyType: type ? propertyTypes.get(type) || "Other" : "Unspecified",
  bedrooms: count("bedrooms", 100), guests: count("guests", 1000, 1),
  bathrooms: full === null && half === null ? null : (full ?? 0) + (half ?? 0) / 2,
};

const response = await fetch("https://n8n-with-ai-assistant-v2no.srv2303194.hstgr.cloud/webhook/castle-airtable-intake", {
  method: "POST", redirect: "error",
  headers: { "Content-Type": "application/json", "X-Airtable-Webhook-Key": key },
  body: JSON.stringify(listing),
});
if (!response.ok) throw new Error("n8n could not deliver the listing. HTTP " + response.status);
const result = await response.json();
if (result?.status !== "created" && result?.status !== "duplicate") {
  throw new Error("Castle did not confirm delivery. Check the n8n workflow before retrying.");
}
output.set("status", result.status);
