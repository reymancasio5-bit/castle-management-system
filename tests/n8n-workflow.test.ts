import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { airtableSource, intakeListing } from "../src/lib/airtable-intake";
import workflow from "../public/integrations/airtable-intake.n8n.json";

const trigger = workflow.nodes.find(node => node.type === "n8n-nodes-base.webhook")!;
const request = workflow.nodes.find(node => node.type === "n8n-nodes-base.httpRequest")!;

test("the n8n import starts disabled and waits for Castle before acknowledging Airtable", () => {
  assert.equal(workflow.active, false);
  assert.deepEqual(trigger.parameters, {
    httpMethod: "POST", path: "castle-airtable-intake", authentication: "headerAuth",
    responseMode: "lastNode", responseData: "firstEntryJson", options: {},
  });
  assert.deepEqual(workflow.connections, {
    [trigger.name]: { main: [[{ node: request.name, type: "main", index: 0 }]] },
  });
  assert.equal(request.onError, "stopWorkflow");
  assert.equal(request.retryOnFail, true);
  assert.equal(request.maxTries, 3);
  assert.equal(request.waitBetweenTries, 1000);
});

test("the relay sends only listing fields to Castle and leaves assignment and stage to Castle", () => {
  const { jsonBody, ...parameters } = request.parameters;
  assert.deepEqual(parameters, {
    method: "POST", url: "https://castle.srv2303194.hstgr.cloud/api/webhooks/airtable",
    authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    sendBody: true, contentType: "json", specifyBody: "json",
    options: {
      timeout: 7000,
      redirect: { redirect: { followRedirects: false } },
      response: { response: { responseFormat: "json", neverError: false } },
    },
  });
  const fields = {
    ...airtableSource, recordId: "rec12345678901234", name: "Garden House", address: "1 Example St",
    contactName: "Jordan", contactEmail: "jordan@example.com", contactPhone: "555 0100",
    propertyType: "House", bedrooms: 2, bathrooms: 1.5, guests: 4,
  };
  const body = { ...fields, stage: "Live", assigneeId: "e7", specialist: "Julia", notes: "private" };
  assert(jsonBody && jsonBody.startsWith("={{") && jsonBody.endsWith("}}"));
  const mapped = runInNewContext("(" + jsonBody.slice(3, -2) + ")", {
    $json: { body, headers: { "x-airtable-webhook-key": "private" } },
  });
  const payload = JSON.parse(JSON.stringify(mapped));
  assert.deepEqual(payload, fields);
  const { input } = intakeListing(payload);
  assert.equal(input.stage, "Intake");
  assert.equal(input.assigneeId, "");
});

test("the public export excludes credentials and pinned data and disables saved executions", () => {
  assert(!("pinData" in workflow));
  assert(workflow.nodes.every(node => !("credentials" in node)));
  assert.equal(workflow.settings.saveDataErrorExecution, "none");
  assert.equal(workflow.settings.saveDataSuccessExecution, "none");
  assert.equal(workflow.settings.saveManualExecutions, false);
  assert.equal(workflow.settings.saveExecutionProgress, false);
});
