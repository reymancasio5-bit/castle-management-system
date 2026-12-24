import assert from "node:assert/strict";
import test from "node:test";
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

test("the relay forwards only the JSON body to the fixed Castle endpoint with its own credential", () => {
  assert.deepEqual(request.parameters, {
    method: "POST", url: "https://castle.srv2303194.hstgr.cloud/api/webhooks/airtable",
    authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    sendBody: true, contentType: "json", specifyBody: "json", jsonBody: "={{ $json.body }}",
    options: {
      timeout: 7000,
      redirect: { redirect: { followRedirects: false } },
      response: { response: { responseFormat: "json", neverError: false } },
    },
  });
});

test("the public export excludes credentials and pinned data and disables saved executions", () => {
  assert(!("pinData" in workflow));
  assert(workflow.nodes.every(node => !("credentials" in node)));
  assert.equal(workflow.settings.saveDataErrorExecution, "none");
  assert.equal(workflow.settings.saveDataSuccessExecution, "none");
  assert.equal(workflow.settings.saveManualExecutions, false);
  assert.equal(workflow.settings.saveExecutionProgress, false);
});
