import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("workflow tools use documented paths and gate mutations", async () => {
  const calls = [];
  const http = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const start = async (enabled) => {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: ["dist/index.js"],
      env: { ...process.env, JIRA_BASE_URL: "http://127.0.0.1:" + http.address().port,
        JIRA_USERNAME: "fixture", JIRA_API_TOKEN: "fixture", JIRA_AUTH_TYPE: "basic",
        JIRA_ENABLE_WORKFLOW_WRITES: enabled },
    }));
    return client;
  };
  let client;
  try {
    client = await start("false");
    const { tools } = await client.listTools();
    assert.ok(tools.some(t => t.name === "jira_add_worklog"));
    assert.ok(tools.some(t => t.name === "jira_get_workflow_scheme_draft"));
    await client.callTool({ name: "jira_get_project_workflow_scheme", arguments: { projectKeyOrId: "TEST" } });
    assert.equal(calls.at(-1).url, "/rest/api/2/project/TEST/workflowscheme");
    const blocked = await client.callTool({ name: "jira_create_workflow_scheme", arguments: { name: "Test" } });
    assert.equal(blocked.isError, true);
    assert.equal(calls.length, 1);
    await client.close();
    client = await start("true");
    const updated = await client.callTool({ name: "jira_set_scheme_issue_type_mapping", arguments: { schemeId: 123, draft: true, issueType: "10001", workflow: "Test workflow" } });
    assert.notEqual(updated.isError, true);
    assert.deepEqual(calls.at(-1), { method: "PUT", url: "/rest/api/2/workflowscheme/123/draft/issuetype/10001", body: { issueType: "10001", workflow: "Test workflow" } });
  } finally {
    await client?.close();
    http.closeAllConnections();
    await new Promise(resolve => http.close(resolve));
  }
});
