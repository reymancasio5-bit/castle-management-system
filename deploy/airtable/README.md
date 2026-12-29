# Send Airtable listings to Castle through n8n

The [Airtable automation](https://airtable.com/appfDJnjWhO3wYr2I/wflaUFxcpKN9FTAEc) targets **06- Listing Detail Information & Rules**. A row becomes eligible when **Street Address 街道地址（门牌号+街道名）** is nonempty. This lets staff fill in an initially blank row. Enter the unit, listing name and contact first if entering fields one by one. The automation applies across the table regardless of Airtable property status.

Rows with addresses at activation are left alone. A previously blank address filled after activation can trigger an import. Clearing and reentering the address can trigger another delivery. See [Airtable trigger behavior](https://support.airtable.com/docs/when-a-record-matches-conditions-trigger).

Different Airtable record IDs create separate listings even when the addresses are identical. Castle keeps one receipt per record ID, so retrying the same record never creates another listing, even after the original listing is deleted.

## Activate once

1. Deploy the code on `main` through **Deploy to Hostinger VPS**. This runs the database migration. Sign in to [Castle Integrations](https://castle.srv2303194.hstgr.cloud/#castle/settings/integrations) as an administrator.
2. Under **n8n**, download the workflow. The same [import file](../../public/integrations/airtable-intake.n8n.json) is in the repository. Choose **Create webhook key**. Keep the page open until the Castle credential is saved in n8n. It is displayed once.
3. In the [n8n workflow editor](https://n8n-with-ai-assistant-v2no.srv2303194.hstgr.cloud/workflow/wAEGtj6obxhLC15t?projectId=iscCTCMJq7OP5Jl1&new=true), use the workflow menu to [import the JSON file](https://docs.n8n.io/workflows/export-import/). Start with an empty canvas to preserve any existing work. Assign two different **Header Auth** credentials.

   | Node | Header name | Value |
   | --- | --- | --- |
   | Receive listing | `X-Airtable-Webhook-Key` | A new random secret of at least 32 characters generated in a password manager. Save this same value in Airtable in step 5. |
   | Create Intake listing | `X-Castle-Webhook-Key` | The one-time key from Castle. Save it in the n8n credential and dismiss the key in Castle. |

4. Check **Create Intake listing** points to `https://castle.srv2303194.hstgr.cloud/api/webhooks/airtable`. Publish the workflow. Check the [production URL](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/) of **Receive listing** matches `https://n8n-with-ai-assistant-v2no.srv2303194.hstgr.cloud/webhook/castle-airtable-intake`. The Airtable draft already targets that address. Avoid the temporary test URL.
5. Open the [Airtable draft](https://airtable.com/appfDJnjWhO3wYr2I/wflaUFxcpKN9FTAEc). In **Run a script**, add an [input secret](https://support.airtable.com/docs/run-a-script-action) named `CASTLE_N8N_KEY` with the **Receive listing** value. Leave `recordId` mapped to the triggering Airtable record ID. The [script](submit-listing.mjs) is already in the draft. Do not paste either credential into the script, a URL, a listing field, GitHub or chat.
6. Turn on the Airtable automation. A script test with a real row can create a real listing. Use a new row for a fictional property when testing, or watch the next genuine listing. Check **Onboarding Team → Listings → Intake** and the listing activity. In Castle Integrations, **Refresh status** should show **Connected** and the latest successful delivery time.

## What moves

Castle uses the listing internal name, falling back to Property ID and then street. The address includes the unit, city, province, postal code and country when available. The script also sends the listing contact name, phone and email, property type, bedrooms, full and half bathrooms combined, and guest count. It omits access codes, passwords, payment details, identification, freeform notes and attachments. The script reads only its selected fields.

Every imported listing starts at **Intake** with a blank specialist and Castle's usual onboarding schedule. Use the **Unassigned** filter in **Onboarding Team**, open the listing and select the **Onboarding Specialist** there. You can edit the details before assigning someone. Choose a specialist before advancing the stage. Later deliveries never overwrite this selection. Edit the Castle listing for corrections. Nothing writes back to Airtable.

## Delivery and recovery

The workflow waits for Castle's confirmation and attempts delivery up to three times. It disables saved workflow executions. Check Airtable run history for the result. After a failure, fix the cause and retry the original Airtable action. Replaying a successful delivery is safe.

* **Unauthorized** means a webhook header or secret needs checking. A lost Castle key can be rotated in Integrations. Update **Create Intake listing** immediately. For the other credential, change the n8n **Receive listing** credential and Airtable secret together.
* To stop imports, switch off the Airtable automation, unpublish the workflow and choose **Disconnect** in Castle. The listings already created are preserved.
