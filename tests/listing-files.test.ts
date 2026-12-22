import assert from "node:assert/strict";
import test from "node:test";
import {
  fileReference, listingFile, listingFileSchema, listingUploadBytes, validateListingFiles,
} from "../src/lib/listing-files";
import { emptyListing, listingRequest } from "../src/lib/onboarding";

const actor = { id: "m1", name: "Test member", initials: "TM", color: "#eee" };

test("listing file sizes apply to the combined batch and unsafe names are rejected", () => {
  const small = new File(["x"], "entry.txt");
  const full = new File([new Uint8Array(listingUploadBytes)], "full.pdf");
  validateListingFiles([full]);
  validateListingFiles(Array(20).fill(small));
  assert.throws(() => validateListingFiles([full, small]), { status: 413 });
  assert.throws(() => validateListingFiles(Array(21).fill(small)), { code: "INVALID_UPLOAD" });
  assert.throws(() => validateListingFiles([new File([], "empty.pdf")]), { code: "EMPTY_FILE" });
  for (const name of ["..", " ", "a/b", "a\\b", "wrong\u202Efdp.exe", "a\nb", "x".repeat(256)]) {
    assert.throws(() => validateListingFiles([new File(["x"], name)]), { code: "INVALID_FILENAME" });
  }
});

test("listing files have independent IDs and cannot be linked by a plain listing write", () => {
  const file = new File(["hi"], "聯絡資料.txt");
  const added = listingFileSchema.parse(listingFile(file, actor));
  assert.notEqual(added.id, listingFile(file, actor).id);
  assert.deepEqual([added.size, added.name, added.actorId], [2, file.name, actor.id]);
  const input = { ...emptyListing(""), name: "Suite", address: "1 Park Road" };
  assert.ok(!listingRequest.safeParse({ type: "create", input: { ...input, files: [added] } }).success);
  assert.ok(!listingRequest.safeParse({ type: "attach", id: "listing", files: [added] }).success);
  assert.ok(!fileReference.safeParse({ id: "listing", fileId: added.id, actorId: actor.id }).success);
});
