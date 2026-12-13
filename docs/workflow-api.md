# Jira 11.3 workflow REST coverage

Target: Jira self-hosted 11.3.x. Existing stdio tools and Jira authentication remain unchanged.

Official references:
- https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-workflow/
- https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-workflowscheme/
- https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-project/
- https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-issue/

## Read tools
Server info, workflow list/name filter, statuses, issue types, projects, project workflow scheme, scheme by ID, draft, default mapping, issue type mapping, workflow mapping, transition fields and permissions.

The assigned-scheme discovery tool enumerates visible projects in bounded batches and deduplicates scheme IDs. It does not discover unused schemes. There is no documented GET collection for workflow schemes in the 11.3 Data Center reference; do not use the Cloud endpoint instead. Workflow metadata may not include the complete graph or rule definitions.

## Write tools
Create/update/delete a scheme, create/discard a scheme draft, set/remove default workflow, set/remove issue-type and workflow mappings. These operations use the documented REST paths only. A draft of a scheme is different from a draft of a workflow definition.

Set JIRA_ENABLE_WORKFLOW_WRITES=true in the MCP process environment to enable new scheme mutations. Default is disabled. This is an operator opt-in, not per-operation human authorization. Tool descriptions instruct the host to obtain approval; confirm=true is only a validation guard, not proof of human confirmation. Use a test project and a dedicated Jira account. Existing issue/worklog writes retain their prior behavior. Do not share one privileged account across users.

## Not supported by this extension
Full workflow graph CRUD (statuses/transitions within a workflow, conditions, validators, post-functions), publishing a scheme draft, and assigning/switching a scheme for a project are not exposed here. Public REST support was not established; use Jira administration or a separately validated Java plugin. Never substitute undocumented UI endpoints.

## Validation
Run npm ci, npm run typecheck, npm run build and node --test tests/workflow.test.mjs. Mock tests do not prove compatibility with a live Jira server. Test reads first using jira_server_info and jira_list_workflows; verify actual permissions and payloads before enabling writes. No live Jira mutation is needed for CI.

## Ready-made chat client
See librechat.example.yaml for an illustrative LibreChat configuration. The MCP process runs on the LibreChat backend host (or inside its container), not in the browser. Install Node and build this repository there. Use a model through OmniRoute that supports tool calling. Prefer a separate local installation per user so Jira credentials stay scoped to their own account. Configure credentials as environment variables, not committed files. The existing MCP client reads environment variables; it does not automatically load dotenv files.
