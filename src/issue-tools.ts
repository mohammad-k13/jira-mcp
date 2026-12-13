import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { JiraClient } from "./jira-client.js";

const root = "/rest/api/2";
const agile = "/rest/agile/1.0";
const key = z.string().trim().min(1).max(255);
const id = z.string().regex(/^\d+$/);
const ids = z.array(id).max(100);
const custom = z.record(z.string().regex(/^customfield_\d+$/), z.unknown());
const encode = encodeURIComponent;
const issuePath = (k: string) => root + "/issue/" + encode(k);
const componentPath = (i: string) => root + "/component/" + encode(i);
const page = { startAt: z.number().int().min(0).default(0), maxResults: z.number().int().min(1).max(50).default(25) };
const createFields = {
  projectKey: key,
  summary: z.string().trim().min(1).max(255),
  description: z.string().max(32000).optional(),
  assignee: key.optional(),
  priorityId: id.optional(),
  componentIds: ids.optional(),
  labels: z.array(key).max(100).optional(),
  customFields: custom.optional(),
};
type CreateInput = z.infer<z.ZodObject<typeof createFields>>;
function fields(input: CreateInput, issueTypeId: string) {
  return {
    ...input.customFields,
    project: { key: input.projectKey },
    issuetype: { id: issueTypeId },
    summary: input.summary,
    description: input.description,
    assignee: input.assignee === undefined ? undefined : { name: input.assignee },
    priority: input.priorityId === undefined ? undefined : { id: input.priorityId },
    components: input.componentIds?.map(id => ({ id })),
    labels: input.labels,
  };
}
const componentFields = {
  name: key.optional(),
  description: z.string().max(32000).optional(),
  leadUserName: key.optional(),
  assigneeType: z.enum(["PROJECT_DEFAULT","COMPONENT_LEAD","PROJECT_LEAD","UNASSIGNED"]).optional(),
};

export function registerIssueTools(server: McpServer, jira: JiraClient) {
  const read = (path: string, query?: Record<string, string | number | undefined>) => jira.request("GET", path, undefined, query);
  const write = (method: string, path: string, body?: unknown, query?: Record<string, string | number | undefined>) => {
    if (process.env.JIRA_ENABLE_ISSUE_ADMIN_WRITES !== "true") throw new Error("New issue, epic and component mutations are disabled. Set JIRA_ENABLE_ISSUE_ADMIN_WRITES=true after reviewing permissions.");
    return jira.request(method, path, body, query);
  };
  const response = async (fn: () => Promise<unknown>) => {
    try { return { content: [{ type: "text" as const, text: JSON.stringify(await fn() ?? { ok: true }, null, 2) }] }; }
    catch (e) { return { isError: true as const, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] }; }
  };
  const projectTypes = async (projectKey: string) => {
    const project = await read(root + "/project/" + encode(projectKey)) as { issueTypes?: Array<{ id: string; name: string; subtask?: boolean }> };
    if (!Array.isArray(project.issueTypes)) throw new Error("Project issue types are unavailable; check access.");
    return project.issueTypes;
  };
  server.tool("jira_get_project_issue_types", "List issue types configured for a specific project.", { projectKey: key }, ({ projectKey }) => response(() => projectTypes(projectKey)));
  server.tool("jira_list_fields", "Discover system/custom field IDs and schemas; use before setting custom fields.", {}, () => response(() => read(root + "/field")));
  server.tool("jira_get_issue_create_fields", "Get creation field metadata for a project and issue type, including required fields.", { projectKey: key, issueTypeId: id, ...page }, ({ projectKey, issueTypeId, ...pagination }) =>
    response(() => read(root + "/issue/createmeta/" + encode(projectKey) + "/issuetypes/" + issueTypeId, pagination)));
  server.tool("jira_get_issue_edit_fields", "Get editable fields and allowed values for an issue.", { issueKey: key }, ({ issueKey }) =>
    response(() => read(issuePath(issueKey) + "/editmeta")));
  server.tool("jira_search_issues_page", "Search with JQL and pagination; returns selected fields.", { jql: z.string().min(1), fields: z.array(key).max(30).default(["summary","status","issuetype","assignee","components"]), ...page }, ({ jql, fields, ...pagination }) =>
    response(() => read(root + "/search", { jql, fields: fields.join(","), ...pagination })));
  server.tool("jira_create_issue", "Create an issue with explicit project and issue type IDs. Discover required fields first and confirm changes with the user.", { ...createFields, issueTypeId: id, parentIssueKey: key.optional() }, ({ issueTypeId, parentIssueKey, ...input }) =>
    response(() => write("POST", root + "/issue", { fields: { ...fields(input, issueTypeId), parent: parentIssueKey ? { key: parentIssueKey } : undefined } })));
  server.tool("jira_update_issue_fields", "Update priority, due date, components, or custom fields. Component IDs replace the existing component list. Confirm changes first.", { issueKey: key, priorityId: id.optional(), dueDate: z.iso.date().nullable().optional(), componentIds: ids.optional(), customFields: custom.optional() }, ({ issueKey, priorityId, dueDate, componentIds, customFields }) =>
    response(async () => {
      const f = { ...customFields, ...(priorityId !== undefined ? { priority: { id: priorityId } } : {}), ...(dueDate !== undefined ? { duedate: dueDate } : {}), ...(componentIds !== undefined ? { components: componentIds.map(id => ({ id })) } : {}) };
      if (!Object.keys(f).length) throw new Error("Provide at least one field");
      return write("PUT", issuePath(issueKey), { fields: f });
    }));
  server.tool("jira_delete_issue", "Delete one issue without deleting subtasks automatically. Destructive; confirm exact issue with user.", { issueKey: key, confirm: z.literal(true) }, ({ issueKey }) =>
    response(() => write("DELETE", issuePath(issueKey), undefined, { deleteSubtasks: "false" })));
  server.tool("jira_get_issue_changelog", "Read an issue with expanded changelog; Jira may truncate history.", { issueKey: key }, ({ issueKey }) =>
    response(() => read(issuePath(issueKey), { expand: "changelog", fields: "summary,status" })));
  server.tool("jira_transition_issue_with_fields", "Execute a transition using its ID and required field values from jira_get_transition_fields. Confirm first.", { issueKey: key, transitionId: id, fields: z.record(key, z.unknown()).optional() }, ({ issueKey, transitionId, fields }) =>
    response(() => write("POST", issuePath(issueKey) + "/transitions", { transition: { id: transitionId }, fields })));

  server.tool("jira_create_epic", "Create an Epic using the project's configured Epic issue type and discover the Epic Name field by schema. Supply required custom fields from creation metadata. Confirm first.", { ...createFields, epicName: key.optional() }, (input) =>
    response(async () => {
      const types = await projectTypes(input.projectKey);
      const matches = types.filter(t => t.name.toLowerCase() === "epic" && !t.subtask);
      if (matches.length !== 1) throw new Error("Could not uniquely discover Epic type. Use jira_create_issue with the verified issue type ID and required custom fields.");
      const f = fields(input, matches[0].id) as Record<string, unknown>;
      const all = await read(root + "/field") as Array<{ id: string; schema?: { custom?: string } }>;
      if (!Array.isArray(all)) throw new Error("Unexpected field list");
      const epicFields = all.filter(x => x.schema?.custom === "com.pyxis.greenhopper.jira:gh-epic-label" && /^customfield_\d+$/.test(x.id));
      if (epicFields.length > 1) throw new Error("Multiple Epic Name fields found; use explicit creation metadata and jira_create_issue.");
      if (epicFields.length === 1) f[epicFields[0].id] = input.epicName ?? f[epicFields[0].id] ?? input.summary;
      else if (input.epicName !== undefined) throw new Error("Epic Name field not found; inspect creation metadata.");
      return write("POST", root + "/issue", { fields: f });
    }));
  server.tool("jira_list_epics", "List epics in a project via paginated JQL. Supply configured Epic issue type ID.", { projectKey: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/), issueTypeId: id, ...page }, ({ projectKey, issueTypeId, ...pagination }) =>
    response(() => read(root + "/search", { jql: 'project = "' + projectKey + '" AND issuetype = ' + issueTypeId + " ORDER BY key", fields: "summary,status,components", ...pagination })));
  server.tool("jira_get_epic", "Read an Epic by key or ID via Jira Software Agile API.", { epicKey: key }, ({ epicKey }) =>
    response(() => read(agile + "/epic/" + encode(epicKey))));
  server.tool("jira_get_epic_issues", "List issues belonging to an Epic, paginated.", { epicKey: key, ...page }, ({ epicKey, ...pagination }) =>
    response(() => read(agile + "/epic/" + encode(epicKey) + "/issue", pagination)));
  server.tool("jira_add_issues_to_epic", "Move up to 50 issues to an Epic. May replace their previous Epic association; confirm with user first.", { epicKey: key, issueKeys: z.array(key).min(1).max(50) }, ({ epicKey, issueKeys }) =>
    response(() => write("POST", agile + "/epic/" + encode(epicKey) + "/issue", { issues: issueKeys })));
  server.tool("jira_remove_issues_from_epic", "Remove Epic associations from the specified issues; confirm first.", { issueKeys: z.array(key).min(1).max(50), confirm: z.literal(true) }, ({ issueKeys }) =>
    response(() => write("POST", agile + "/epic/none/issue", { issues: issueKeys })));

  server.tool("jira_list_project_components", "List components available in a project.", { projectKey: key }, ({ projectKey }) =>
    response(() => read(root + "/project/" + encode(projectKey) + "/components")));
  server.tool("jira_get_component", "Get component by ID including lead and assignment configuration.", { componentId: id }, ({ componentId }) =>
    response(() => read(componentPath(componentId))));
  server.tool("jira_get_component_issue_count", "Get count of issues associated with a component.", { componentId: id }, ({ componentId }) =>
    response(() => read(componentPath(componentId) + "/relatedIssueCounts")));
  server.tool("jira_create_component", "Create project component with optional lead and default assignee policy; requires project admin permissions. Confirm first.", { projectKey: key, ...componentFields, name: key }, ({ projectKey, ...input }) =>
    response(() => write("POST", root + "/component", { ...input, project: projectKey })));
  server.tool("jira_update_component", "Edit component name, description, lead or default assignee policy. Confirm first.", { componentId: id, ...componentFields }, ({ componentId, ...input }) =>
    response(async () => {
      if (!Object.values(input).some(v => v !== undefined)) throw new Error("Provide at least one component field");
      return write("PUT", componentPath(componentId), input);
    }));
  server.tool("jira_delete_component", "Delete a project component. Check related issue count first. Optionally move issues to another component ID. Confirm exact target.", { componentId: id, moveIssuesTo: id.optional(), confirm: z.literal(true) }, ({ componentId, moveIssuesTo }) =>
    response(async () => {
      if (componentId === moveIssuesTo) throw new Error("Replacement component must differ");
      return write("DELETE", componentPath(componentId), undefined, { moveIssuesTo });
    }));
  server.tool("jira_set_issue_components", "Replace issue component assignments using IDs from the issue's project. Empty array removes all. Confirm first.", { issueKey: key, componentIds: ids }, ({ issueKey, componentIds }) =>
    response(() => write("PUT", issuePath(issueKey), { fields: { components: componentIds.map(id => ({ id })) } })));
}
