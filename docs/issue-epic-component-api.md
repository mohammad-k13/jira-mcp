# Issues, epics and components (Jira Data Center 11.3)

Uses the existing JiraClient and STDIO transport. No change to existing tools or credentials.

## Issue tools
- jira_get_project_issue_types, jira_list_fields, jira_get_issue_create_fields, jira_get_issue_edit_fields
- jira_search_issues_page, jira_create_issue (including parent for subtasks), jira_update_issue_fields, jira_delete_issue, jira_get_issue_changelog, jira_transition_issue_with_fields

## Epic tools
- jira_create_epic, jira_list_epics, jira_get_epic, jira_get_epic_issues, jira_add_issues_to_epic, jira_remove_issues_from_epic
- Epic creation uses project issue type discovery and the Epic Name custom field schema, rather than a fixed customfield ID. Renamed/localized or ambiguous issue types can be created using jira_create_issue with verified type ID and custom fields. Required fields vary by project and screen. Agile API requires Jira Software and appropriate permissions.

## Component tools
- jira_list_project_components, jira_get_component, jira_get_component_issue_count, jira_create_component, jira_update_component, jira_delete_component, jira_set_issue_components
- Component assignments replace the previous list. Empty list clears assignments. Deleting components can affect existing issues; check count and specify replacement when necessary. Jira validates permissions and field values.

## Write access
New mutations are disabled by default. To enable them, set JIRA_ENABLE_ISSUE_ADMIN_WRITES=true in the MCP process environment or local .env loaded with node --env-file=.env dist/index.js. Existing issue/worklog writes are unchanged. The flag is not per-operation approval; tool descriptions request confirmation, and destructive tools require confirm=true, but this is not proof of human authorization. Test in a sandbox project first. Never commit actual Jira credentials.

## References
- https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-issue/
- https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-epic/
- https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-component/
- https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-project/

Run npm ci, npm run typecheck, npm run build, and node --test tests/*.test.mjs. Mock tests verify selected paths and payloads; live Jira compatibility and project-specific fields require verification.
