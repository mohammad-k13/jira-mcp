export type JiraAuthType = "basic" | "bearer";

export interface JiraConfig {
  baseUrl: string;
  username: string;
  apiToken: string;
  authType: JiraAuthType;
}

export interface JiraIssueSummary {
  key: string;
  id: string;
  summary: string;
  status?: string;
  assignee?: string | null;
  issuetype?: string;
  priority?: string;
  updated?: string;
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

export function loadConfig(): JiraConfig {
  const baseUrl = (process.env.JIRA_BASE_URL || "https://jira.sisoog.com").replace(
    /\/+$/,
    "",
  );
  const username = requireEnv("JIRA_USERNAME");
  const apiToken = requireEnv("JIRA_API_TOKEN");
  const authType = (process.env.JIRA_AUTH_TYPE || "basic").toLowerCase() as JiraAuthType;
  if (authType !== "basic" && authType !== "bearer") {
    throw new Error('JIRA_AUTH_TYPE must be "basic" or "bearer"');
  }
  return { baseUrl, username, apiToken, authType };
}

export class JiraClient {
  constructor(private readonly config: JiraConfig) {}

  private authHeader(): string {
    if (this.config.authType === "bearer") {
      return `Bearer ${this.config.apiToken}`;
    }
    const token = Buffer.from(
      `${this.config.username}:${this.config.apiToken}`,
      "utf8",
    ).toString("base64");
    return `Basic ${token}`;
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, string | number | undefined | null>,
  ): Promise<T> {
    const url = new URL(`${this.config.baseUrl}${path}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== "") {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: this.authHeader(),
      "X-Atlassian-Token": "no-check",
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (!response.ok) {
      const detail =
        typeof data === "string"
          ? data
          : JSON.stringify(data, null, 2);
      throw new Error(
        `Jira ${method} ${path} failed (${response.status} ${response.statusText}): ${detail}`,
      );
    }

    return data as T;
  }

  myself() {
    return this.request<Record<string, unknown>>("GET", "/rest/api/2/myself");
  }

  search(jql: string, maxResults = 20, fields?: string[]) {
    return this.request<{
      total: number;
      maxResults: number;
      startAt: number;
      issues: any[];
    }>("GET", "/rest/api/2/search", undefined, {
      jql,
      maxResults,
      fields: (fields || [
        "summary",
        "status",
        "assignee",
        "issuetype",
        "priority",
        "updated",
        "description",
      ]).join(","),
    });
  }

  getIssue(issueKey: string, fields?: string[]) {
    return this.request<any>("GET", `/rest/api/2/issue/${encodeURIComponent(issueKey)}`, undefined, {
      fields: fields?.join(","),
    });
  }

  updateIssue(issueKey: string, fields: Record<string, unknown>) {
    return this.request<void>("PUT", `/rest/api/2/issue/${encodeURIComponent(issueKey)}`, {
      fields,
    });
  }

  addComment(issueKey: string, body: string) {
    return this.request<any>(
      "POST",
      `/rest/api/2/issue/${encodeURIComponent(issueKey)}/comment`,
      { body },
    );
  }

  getTransitions(issueKey: string) {
    return this.request<{ transitions: any[] }>(
      "GET",
      `/rest/api/2/issue/${encodeURIComponent(issueKey)}/transitions`,
    );
  }

  transitionIssue(issueKey: string, transitionId: string, fields?: Record<string, unknown>) {
    return this.request<void>(
      "POST",
      `/rest/api/2/issue/${encodeURIComponent(issueKey)}/transitions`,
      {
        transition: { id: transitionId },
        ...(fields ? { fields } : {}),
      },
    );
  }

  getWorklogs(issueKey: string) {
    return this.request<{ worklogs: any[]; total: number }>(
      "GET",
      `/rest/api/2/issue/${encodeURIComponent(issueKey)}/worklog`,
    );
  }

  addWorklog(
    issueKey: string,
    input: {
      timeSpent: string;
      started?: string;
      comment?: string;
      adjustEstimate?: "auto" | "new" | "leave" | "manual";
      newEstimate?: string;
      reduceBy?: string;
    },
  ) {
    const query: Record<string, string | undefined> = {};
    if (input.adjustEstimate) query.adjustEstimate = input.adjustEstimate;
    if (input.newEstimate) query.newEstimate = input.newEstimate;
    if (input.reduceBy) query.reduceBy = input.reduceBy;

    return this.request<any>(
      "POST",
      `/rest/api/2/issue/${encodeURIComponent(issueKey)}/worklog`,
      {
        timeSpent: input.timeSpent,
        ...(input.started ? { started: input.started } : {}),
        ...(input.comment ? { comment: input.comment } : {}),
      },
      query,
    );
  }

  updateWorklog(
    issueKey: string,
    worklogId: string,
    input: {
      timeSpent?: string;
      started?: string;
      comment?: string;
      adjustEstimate?: "auto" | "new" | "leave" | "manual";
      newEstimate?: string;
      reduceBy?: string;
    },
  ) {
    const query: Record<string, string | undefined> = {};
    if (input.adjustEstimate) query.adjustEstimate = input.adjustEstimate;
    if (input.newEstimate) query.newEstimate = input.newEstimate;
    if (input.reduceBy) query.reduceBy = input.reduceBy;

    const body: Record<string, string> = {};
    if (input.timeSpent !== undefined) body.timeSpent = input.timeSpent;
    if (input.started !== undefined) body.started = input.started;
    if (input.comment !== undefined) body.comment = input.comment;

    return this.request<any>(
      "PUT",
      `/rest/api/2/issue/${encodeURIComponent(issueKey)}/worklog/${encodeURIComponent(worklogId)}`,
      body,
      query,
    );
  }

  assignIssue(issueKey: string, accountName: string | null) {
    return this.request<void>(
      "PUT",
      `/rest/api/2/issue/${encodeURIComponent(issueKey)}/assignee`,
      { name: accountName },
    );
  }

  deleteWorklog(issueKey: string, worklogId: string) {
    return this.request<void>(
      "DELETE",
      `/rest/api/2/issue/${encodeURIComponent(issueKey)}/worklog/${encodeURIComponent(worklogId)}`,
    );
  }
}

export function summarizeIssue(issue: any): JiraIssueSummary {
  const assignee = issue.fields?.assignee;
  return {
    key: issue.key,
    id: String(issue.id),
    summary: issue.fields?.summary ?? "",
    status: issue.fields?.status?.name,
    assignee: assignee?.displayName ?? assignee?.name ?? null,
    issuetype: issue.fields?.issuetype?.name,
    priority: issue.fields?.priority?.name,
    updated: issue.fields?.updated,
  };
}

/** Convert ISO/local datetime into Jira Server worklog started format. */
export function toJiraDateTime(input?: string): string | undefined {
  if (!input) return undefined;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) {
    // Allow already-formatted Jira timestamps through.
    if (/^\d{4}-\d{2}-\d{2}T/.test(input)) return input;
    throw new Error(
      `Invalid datetime "${input}". Use ISO like 2026-08-11T10:25:00 or YYYY-MM-DD.`,
    );
  }
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const oh = pad(Math.floor(abs / 60));
  const om = pad(abs % 60);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.000` +
    `${sign}${oh}${om}`
  );
}
