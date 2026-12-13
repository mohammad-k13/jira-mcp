#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { registerIssueTools } from "./issue-tools.js";
import { registerWorkflowTools } from "./workflow-tools.js";
import {
  JiraClient,
  loadConfig,
  summarizeIssue,
  toJiraDateTime,
} from "./jira-client.js";

function text(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

async function main() {
  const config = loadConfig();
  const jira = new JiraClient(config);

  const server = new McpServer({
    name: "jira-sisoog-mcp",
    version: "1.0.0",
  });

  server.tool(
    "jira_myself",
    "Verify Jira authentication and return the current user profile.",
    {},
    async () => {
      try {
        return text(await jira.myself());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_search",
    "Search Jira issues with JQL. Example: assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
    {
      jql: z.string().describe("Jira Query Language (JQL) string"),
      maxResults: z
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .describe("Max issues to return (default 20)"),
    },
    async ({ jql, maxResults }) => {
      try {
        const result = await jira.search(jql, maxResults ?? 20);
        return text({
          total: result.total,
          returned: result.issues.length,
          issues: result.issues.map(summarizeIssue),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_get_issue",
    "Get full details for a Jira issue by key (e.g. APP-1851).",
    {
      issueKey: z.string().describe("Issue key, e.g. APP-1851"),
    },
    async ({ issueKey }) => {
      try {
        const issue = await jira.getIssue(issueKey);
        return text({
          ...summarizeIssue(issue),
          description: issue.fields?.description ?? null,
          labels: issue.fields?.labels ?? [],
          components: (issue.fields?.components ?? []).map((c: any) => c.name),
          reporter: issue.fields?.reporter?.displayName ?? issue.fields?.reporter?.name,
          created: issue.fields?.created,
          timetracking: issue.fields?.timetracking ?? null,
          rawFields: issue.fields,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_add_worklog",
    "Log work on an issue. timeSpent uses Jira format like 1h, 30m, 2h 15m.",
    {
      issueKey: z.string().describe("Issue key, e.g. APP-1851"),
      timeSpent: z.string().describe("Time spent, e.g. 1h, 30m, 2h 15m"),
      started: z
        .string()
        .optional()
        .describe("When work started (ISO datetime or YYYY-MM-DD). Defaults to now."),
      comment: z.string().optional().describe("Worklog comment"),
      adjustEstimate: z
        .enum(["auto", "new", "leave", "manual"])
        .optional()
        .describe("How to adjust remaining estimate (default auto)"),
      newEstimate: z
        .string()
        .optional()
        .describe("Required when adjustEstimate=new, e.g. 1h"),
      reduceBy: z
        .string()
        .optional()
        .describe("Required when adjustEstimate=manual, e.g. 30m"),
    },
    async ({
      issueKey,
      timeSpent,
      started,
      comment,
      adjustEstimate,
      newEstimate,
      reduceBy,
    }) => {
      try {
        const worklog = await jira.addWorklog(issueKey, {
          timeSpent,
          started: toJiraDateTime(started),
          comment,
          adjustEstimate,
          newEstimate,
          reduceBy,
        });
        return text({
          ok: true,
          issueKey,
          worklogId: worklog.id,
          timeSpent: worklog.timeSpent,
          started: worklog.started,
          comment: worklog.comment ?? null,
          author: worklog.author?.displayName ?? worklog.author?.name,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_get_worklogs",
    "List worklogs for an issue.",
    {
      issueKey: z.string().describe("Issue key, e.g. APP-1851"),
    },
    async ({ issueKey }) => {
      try {
        const result = await jira.getWorklogs(issueKey);
        return text({
          issueKey,
          total: result.total ?? result.worklogs?.length ?? 0,
          worklogs: (result.worklogs ?? []).map((w: any) => ({
            id: w.id,
            timeSpent: w.timeSpent,
            started: w.started,
            comment: w.comment ?? null,
            author: w.author?.displayName ?? w.author?.name,
            created: w.created,
            updated: w.updated,
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_update_worklog",
    "Update an existing worklog (timeSpent, started, comment). Prefer this over UpdateWorklog.jspa.",
    {
      issueKey: z.string().describe("Issue key, e.g. APP-1851"),
      worklogId: z.string().describe("Worklog id, e.g. 21807"),
      timeSpent: z.string().optional().describe("New time spent, e.g. 1m, 1h"),
      started: z
        .string()
        .optional()
        .describe("When work started (ISO datetime or YYYY-MM-DD)"),
      comment: z.string().optional().describe("Worklog comment"),
      adjustEstimate: z.enum(["auto", "new", "leave", "manual"]).optional(),
      newEstimate: z.string().optional(),
      reduceBy: z.string().optional(),
    },
    async ({
      issueKey,
      worklogId,
      timeSpent,
      started,
      comment,
      adjustEstimate,
      newEstimate,
      reduceBy,
    }) => {
      try {
        if (
          timeSpent === undefined &&
          started === undefined &&
          comment === undefined
        ) {
          return errorResult(
            new Error("Provide at least one of timeSpent, started, or comment."),
          );
        }
        const worklog = await jira.updateWorklog(issueKey, worklogId, {
          timeSpent,
          started: toJiraDateTime(started),
          comment,
          adjustEstimate,
          newEstimate,
          reduceBy,
        });
        return text({
          ok: true,
          issueKey,
          worklogId: worklog.id,
          timeSpent: worklog.timeSpent,
          started: worklog.started,
          comment: worklog.comment ?? null,
          author: worklog.author?.displayName ?? worklog.author?.name,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_delete_worklog",
    "Delete a worklog from an issue.",
    {
      issueKey: z.string().describe("Issue key, e.g. APP-1851"),
      worklogId: z.string().describe("Worklog id to delete"),
    },
    async ({ issueKey, worklogId }) => {
      try {
        await jira.deleteWorklog(issueKey, worklogId);
        return text({ ok: true, issueKey, worklogId, deleted: true });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_update_issue",
    "Update common issue fields (summary, description, labels, assignee username).",
    {
      issueKey: z.string().describe("Issue key"),
      summary: z.string().optional(),
      description: z.string().optional(),
      labels: z.array(z.string()).optional(),
      assignee: z
        .string()
        .nullable()
        .optional()
        .describe("Jira username to assign, or null to unassign"),
    },
    async ({ issueKey, summary, description, labels, assignee }) => {
      try {
        const fields: Record<string, unknown> = {};
        if (summary !== undefined) fields.summary = summary;
        if (description !== undefined) fields.description = description;
        if (labels !== undefined) fields.labels = labels;
        if (assignee !== undefined) {
          fields.assignee = assignee === null ? null : { name: assignee };
        }
        if (Object.keys(fields).length === 0) {
          return errorResult(new Error("Provide at least one field to update."));
        }
        await jira.updateIssue(issueKey, fields);
        const issue = await jira.getIssue(issueKey);
        return text({ ok: true, issue: summarizeIssue(issue) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_get_transitions",
    "List available status transitions for an issue.",
    {
      issueKey: z.string().describe("Issue key"),
    },
    async ({ issueKey }) => {
      try {
        const result = await jira.getTransitions(issueKey);
        return text({
          issueKey,
          transitions: (result.transitions ?? []).map((t: any) => ({
            id: t.id,
            name: t.name,
            to: t.to?.name,
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_transition_issue",
    "Transition an issue to another status using a transition id from jira_get_transitions.",
    {
      issueKey: z.string().describe("Issue key"),
      transitionId: z.string().describe("Transition id from jira_get_transitions"),
    },
    async ({ issueKey, transitionId }) => {
      try {
        await jira.transitionIssue(issueKey, transitionId);
        const issue = await jira.getIssue(issueKey);
        return text({ ok: true, issue: summarizeIssue(issue) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_add_comment",
    "Add a comment to an issue.",
    {
      issueKey: z.string().describe("Issue key"),
      body: z.string().describe("Comment text (Jira wiki markup / plain text)"),
    },
    async ({ issueKey, body }) => {
      try {
        const comment = await jira.addComment(issueKey, body);
        return text({
          ok: true,
          issueKey,
          commentId: comment.id,
          body: comment.body,
          author: comment.author?.displayName ?? comment.author?.name,
          created: comment.created,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    "jira_my_open_issues",
    "Shortcut: list unresolved issues assigned to the current user.",
    {
      maxResults: z.number().int().min(1).max(50).optional(),
    },
    async ({ maxResults }) => {
      try {
        const jql =
          "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC";
        const result = await jira.search(jql, maxResults ?? 20);
        return text({
          total: result.total,
          issues: result.issues.map(summarizeIssue),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  registerWorkflowTools(server, jira);
  registerIssueTools(server, jira);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
