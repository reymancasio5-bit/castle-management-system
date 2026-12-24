import { z } from "zod";
import { CastleError } from "./domain";
import { emptyListing, listingInputSchema, propertyTypes, type ListingInput } from "./onboarding";

// 06- Listing Detail Information & Rules in Owner & Listing Database (Customer).
export const airtableSource = { baseId: "appfDJnjWhO3wYr2I", tableId: "tblu2fDEkHsq15cEw" } as const;

// Only accept these listing fields. Assignment, stage, dates and the onboarding
// plan belong to Castle. Never ingest the full contents of an Airtable record.
const delivery = z.strictObject({
  baseId: z.literal(airtableSource.baseId),
  tableId: z.literal(airtableSource.tableId),
  recordId: z.string().regex(/^rec[a-zA-Z0-9]{14}$/),
  name: z.string(),
  address: z.string(),
  contactName: z.string().optional(),
  contactEmail: z.string().optional(),
  contactPhone: z.string().optional(),
  propertyType: z.enum(propertyTypes).optional(),
  bedrooms: z.number().nullable().optional(),
  bathrooms: z.number().nullable().optional(),
  guests: z.number().nullable().optional(),
});

export function intakeListing(payload: unknown, assigneeId: string): {
  baseId: string; tableId: string; recordId: string; input: ListingInput;
} {
  const invalid = () => new CastleError("Check the Airtable listing fields and record identifiers.", "INVALID_INTAKE");
  const parsed = delivery.safeParse(payload);
  if (!parsed.success) throw invalid();
  const { baseId, tableId, recordId, ...fields } = parsed.data;
  const input = listingInputSchema.safeParse({ ...emptyListing(assigneeId), ...fields });
  if (!input.success) throw invalid();
  return { baseId, tableId, recordId, input: input.data };
}
