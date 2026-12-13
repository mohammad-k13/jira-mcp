import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { JiraClient } from "./jira-client.js";

const root = "/rest/api/2";
const schemeRoot = root + "/workflowscheme";
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const name = z.string().trim().min(1).max(255);
const key = z.string().trim().min(1).max(255);
const draft = z.boolean().optional().describe("Target an existing scheme draft, not the workflow definition.");
const preferDraft = z.boolean().optional().describe("Read draft instead of live scheme when one exists.");
const updateDraft = z.boolean().optional().describe("Allow Jira to create/update a draft if live scheme cannot be edited.");
const mappings = z.record(z.string().min(1), name);
const fields = {
  name: name.optional(),
  description: z.string().max(4000).optional(),
  defaultWorkflow: name.optional(),
  issueTypeMappings: mappings.optional(),
};
const base = (schemeId: number, isDraft?: boolean) =>
  schemeRoot + "/" + schemeId + (isDraft ? "/draft" : "");
const result = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data ?? { ok: true }, null, 2) }],
});
const failure = (error: unknown) => ({
  isError: true as const,
  content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }],
});

export function registerWorkflowTools(server: McpServer, jira: JiraClient) {
  // Existing tools and authentication remain unchanged. New admin mutations
  // are deliberately disabled until the local operator enables them.
  const read = async (path: string, query?: Record<string, string | number | undefined>) =>
    jira.request("GET", path, undefined, query);
  const write = async (method: string, path: string, body?: unknown, query?: Record<string, string | number | undefined>) => {
    if (process.env.JIRA_ENABLE_WORKFLOW_WRITES !== "true") {
      throw new Error("Workflow scheme writes are disabled. Set JIRA_ENABLE_WORKFLOW_WRITES=true locally after reviewing the operation.");
    }
    return jira.request(method, path, body, query);
  };
  const bool = (v?: boolean) => v === undefined ? undefined : String(v);
  const response = async (fn: () => Promise<unknown>) => {
    try { return result(await fn()); } catch (e) { return failure(e); }
  };

  server.tool("jira_server_info", "Get Jira version and deployment information.", {}, () =>
    response(() => read(root + "/serverInfo")));
  server.tool("jira_list_workflows", "List workflow definitions, optionally filtered by exact workflow name. Admin permission may be required. Returns only metadata provided by the official REST API.", { workflowName: name.optional() }, ({ workflowName }) =>
    response(() => read(root + "/workflow", { workflowName })));
  server.tool("jira_list_statuses", "List Jira statuses.", {}, () =>
    response(() => read(root + "/status")));
  server.tool("jira_list_issue_types", "List Jira issue types.", {}, () =>
    response(() => read(root + "/issuetype")));
  server.tool("jira_list_projects", "List projects visible to the configured Jira user.", {}, () =>
    response(() => read(root + "/project")));
  server.tool("jira_get_project_workflow_scheme", "Get the workflow scheme assigned to a project.", { projectKeyOrId: key }, ({ projectKeyOrId }) =>
    response(() => read(root + "/project/" + encodeURIComponent(projectKeyOrId) + "/workflowscheme")));
  server.tool("jira_list_workflow_schemes", "Discover schemes assigned to accessible projects. Not a complete inventory: unused schemes are not included. Limit projects scanned; individual failures are reported.", {
    maxProjects: z.number().int().min(1).max(100).default(25),
    startAt: z.number().int().min(0).default(0),
  }, ({ maxProjects, startAt }) => response(async () => {
    const projects = await read(root + "/project") as Array<{ key: string }>;
    if (!Array.isArray(projects)) throw new Error("Unexpected project list response");
    const schemes = new Map<string, { scheme: unknown; projects: string[] }>();
    const errors: Array<{ project: string; error: string }> = [];
    for (const p of projects.slice(startAt, startAt + maxProjects)) {
      try {
        const s = await read(root + "/project/" + encodeURIComponent(p.key) + "/workflowscheme") as { id?: number; name?: string };
        const k = s.id === undefined ? "project:" + p.key : String(s.id);
        const entry = schemes.get(k) ?? { scheme: s, projects: [] };
        entry.projects.push(p.key);
        schemes.set(k, entry);
      } catch (e) {
        errors.push({ project: p.key, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const next = startAt + maxProjects;
    return { coverage: "assigned schemes in scanned visible projects only", totalVisibleProjects: projects.length, nextStartAt: next < projects.length ? next : null, schemes: [...schemes.values()], errors };
  }));
  server.tool("jira_get_workflow_scheme", "Get a scheme by ID, optionally preferring its draft.", { schemeId: id, returnDraftIfExists: preferDraft }, ({ schemeId, returnDraftIfExists }) =>
    response(() => read(base(schemeId), { returnDraftIfExists: bool(returnDraftIfExists) })));
  server.tool("jira_get_workflow_scheme_draft", "Read an existing workflow scheme draft.", { schemeId: id }, ({ schemeId }) =>
    response(() => read(base(schemeId, true))));
  server.tool("jira_get_scheme_default_workflow", "Read the default workflow mapping.", { schemeId: id, draft }, ({ schemeId, draft }) =>
    response(() => read(base(schemeId, draft) + "/default")));
  server.tool("jira_get_scheme_issue_type_mapping", "Read workflow mapping for an issue type.", { schemeId: id, issueType: key, draft }, ({ schemeId, issueType, draft }) =>
    response(() => read(base(schemeId, draft) + "/issuetype/" + encodeURIComponent(issueType))));
  server.tool("jira_get_scheme_workflow_mapping", "Read mappings for a named workflow.", { schemeId: id, workflowName: name.optional(), draft }, ({ schemeId, workflowName, draft }) =>
    response(() => read(base(schemeId, draft) + "/workflow", { workflowName })));
  server.tool("jira_get_transition_fields", "Get available issue transitions including required fields; does not describe the entire workflow graph.", { issueKey: key }, ({ issueKey }) =>
    response(() => read(root + "/issue/" + encodeURIComponent(issueKey) + "/transitions", { expand: "transitions.fields" })));
  server.tool("jira_get_my_permissions", "Check permissions for the configured Jira user.", { projectKey: key.optional(), issueKey: key.optional() }, ({ projectKey, issueKey }) =>
    response(() => read(root + "/mypermissions", { projectKey, issueKey })));

  server.tool("jira_create_workflow_scheme", "Create a workflow scheme. Requires local write opt-in and Jira admin permission. Ask the user to approve the exact change first.", { ...fields, name }, (input) =>
    response(() => write("POST", schemeRoot, input)));
  server.tool("jira_update_workflow_scheme", "Update scheme fields or an existing draft. For active schemes prefer drafts. Ask for explicit user approval first.", { schemeId: id, draft, ...fields, updateDraftIfNeeded: updateDraft }, ({ schemeId, draft, updateDraftIfNeeded, ...body }) =>
    response(async () => {
      if (!Object.values(body).some(v => v !== undefined)) throw new Error("Provide at least one scheme field to update");
      return write("PUT", base(schemeId, draft), { ...body, ...(draft ? {} : { updateDraftIfNeeded: updateDraftIfNeeded ?? false }) });
    }));
  server.tool("jira_create_workflow_scheme_draft", "Create a draft from an existing scheme. Requires write opt-in and user approval.", { schemeId: id }, ({ schemeId }) =>
    response(() => write("POST", base(schemeId) + "/createdraft")));
  server.tool("jira_delete_workflow_scheme", "Delete an unused scheme or discard its draft. Destructive; ask the user to confirm the exact target first.", { schemeId: id, draft, confirm: z.literal(true) }, ({ schemeId, draft }) =>
    response(() => write("DELETE", base(schemeId, draft))));
  server.tool("jira_set_scheme_default_workflow", "Set default workflow mapping. Prefer draft and obtain explicit user approval.", { schemeId: id, draft, workflow: name, updateDraftIfNeeded: updateDraft }, ({ schemeId, draft, workflow, updateDraftIfNeeded }) =>
    response(() => write("PUT", base(schemeId, draft) + "/default", { workflow, ...(draft ? {} : { updateDraftIfNeeded: updateDraftIfNeeded ?? false }) })));
  server.tool("jira_delete_scheme_default_workflow", "Remove explicit default mapping. Destructive; obtain explicit user approval.", { schemeId: id, draft, updateDraftIfNeeded: updateDraft, confirm: z.literal(true) }, ({ schemeId, draft, updateDraftIfNeeded }) =>
    response(() => write("DELETE", base(schemeId, draft) + "/default", undefined, draft ? undefined : { updateDraftIfNeeded: bool(updateDraftIfNeeded ?? false) })));
  server.tool("jira_set_scheme_issue_type_mapping", "Set the workflow for an issue type. Prefer draft and obtain explicit user approval.", { schemeId: id, draft, issueType: key, workflow: name, updateDraftIfNeeded: updateDraft }, ({ schemeId, draft, issueType, workflow, updateDraftIfNeeded }) =>
    response(() => write("PUT", base(schemeId, draft) + "/issuetype/" + encodeURIComponent(issueType), { issueType, workflow, ...(draft ? {} : { updateDraftIfNeeded: updateDraftIfNeeded ?? false }) })));
  server.tool("jira_delete_scheme_issue_type_mapping", "Remove an issue type mapping. Destructive; confirm exact target with user.", { schemeId: id, draft, issueType: key, updateDraftIfNeeded: updateDraft, confirm: z.literal(true) }, ({ schemeId, draft, issueType, updateDraftIfNeeded }) =>
    response(() => write("DELETE", base(schemeId, draft) + "/issuetype/" + encodeURIComponent(issueType), undefined, draft ? undefined : { updateDraftIfNeeded: bool(updateDraftIfNeeded ?? false) })));
  server.tool("jira_set_scheme_workflow_mapping", "Update the issue types mapped to a workflow, optionally setting defaultMapping. Obtain explicit user approval.", { schemeId: id, draft, workflowName: name, issueTypes: z.array(key).max(100).optional(), defaultMapping: z.boolean().optional(), updateDraftIfNeeded: updateDraft }, ({ schemeId, draft, workflowName, issueTypes, defaultMapping, updateDraftIfNeeded }) =>
    response(async () => {
      if (issueTypes === undefined && defaultMapping === undefined) throw new Error("Provide issueTypes or defaultMapping");
      return write("PUT", base(schemeId, draft) + "/workflow", { workflow: workflowName, issueTypes, defaultMapping, ...(draft ? {} : { updateDraftIfNeeded: updateDraftIfNeeded ?? false }) }, { workflowName });
    }));
  server.tool("jira_delete_scheme_workflow_mapping", "Remove a workflow mapping from a scheme. Destructive; confirm exact target with user.", { schemeId: id, draft, workflowName: name, updateDraftIfNeeded: updateDraft, confirm: z.literal(true) }, ({ schemeId, draft, workflowName, updateDraftIfNeeded }) =>
    response(() => write("DELETE", base(schemeId, draft) + "/workflow", undefined, { workflowName, ...(draft ? {} : { updateDraftIfNeeded: bool(updateDraftIfNeeded ?? false) }) })));
}
