import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("issue, epic and component tools preserve existing tools and use expected REST payloads", async () => {
  const calls = [];
  const http = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
    res.setHeader("Content-Type", "application/json");
    const data = req.url === "/rest/api/2/project/TEST" ? { issueTypes: [{ id: "10001", name: "Epic" }] } :
      req.url === "/rest/api/2/field" ? [{ id: "customfield_12345", schema: { custom: "com.pyxis.greenhopper.jira:gh-epic-label" } }] : { ok: true };
    res.end(JSON.stringify(data));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  let client;
  const connect = async enabled => {
    const c = new Client({ name: "test", version: "1.0.0" });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/index.js"],
      env: { ...process.env, JIRA_BASE_URL: "http://127.0.0.1:" + http.address().port, JIRA_USERNAME: "fixture", JIRA_API_TOKEN: "fixture", JIRA_AUTH_TYPE: "basic", JIRA_ENABLE_ISSUE_ADMIN_WRITES: enabled } }));
    return c;
  };
  const call = async (name, args) => client.callTool({ name, arguments: args });
  try {
    client = await connect("false");
    const { tools } = await client.listTools();
    for (const name of ["jira_add_worklog", "jira_list_workflows", "jira_create_epic", "jira_create_component", "jira_create_issue"]) assert.ok(tools.some(t => t.name === name), name);
    assert.equal((await call("jira_create_issue", { projectKey: "TEST", issueTypeId: "10000", summary: "Task" })).isError, true);
    assert.equal(calls.length, 0);
    await client.close();
    client = await connect("true");
    assert.notEqual((await call("jira_create_epic", { projectKey: "TEST", summary: "Epic summary", epicName: "Epic name", componentIds: ["12"] })).isError, true);
    assert.deepEqual(calls.at(-1), { method: "POST", url: "/rest/api/2/issue", body: { fields: { project: { key: "TEST" }, issuetype: { id: "10001" }, summary: "Epic summary", components: [{ id: "12" }], customfield_12345: "Epic name" } } });
    assert.notEqual((await call("jira_add_issues_to_epic", { epicKey: "TEST-1", issueKeys: ["TEST-2"] })).isError, true);
    assert.deepEqual(calls.at(-1), { method: "POST", url: "/rest/agile/1.0/epic/TEST-1/issue", body: { issues: ["TEST-2"] } });
    assert.notEqual((await call("jira_create_component", { projectKey: "TEST", name: "Frontend", assigneeType: "PROJECT_DEFAULT" })).isError, true);
    assert.deepEqual(calls.at(-1), { method: "POST", url: "/rest/api/2/component", body: { name: "Frontend", assigneeType: "PROJECT_DEFAULT", project: "TEST" } });
    assert.notEqual((await call("jira_set_issue_components", { issueKey: "TEST-2", componentIds: ["12"] })).isError, true);
    assert.deepEqual(calls.at(-1), { method: "PUT", url: "/rest/api/2/issue/TEST-2", body: { fields: { components: [{ id: "12" }] } } });
  } finally {
    await client?.close();
    http.closeAllConnections();
    await new Promise(resolve => http.close(resolve));
  }
});
