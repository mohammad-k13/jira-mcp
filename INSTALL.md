# نصب سریع

## 1) نصب پکیج

```bash
cd E:/jira-mcp
npm install
npm run build
```

## 2) کانفیگ Cursor

فایل `%USERPROFILE%\.cursor\mcp.json`:

```json
{
  "mcpServers": {
    "jira-sisoog": {
      "command": "node",
      "args": ["E:/jira-mcp/dist/index.js"],
      "env": {
        "JIRA_BASE_URL": "https://jira.sisoog.com",
        "JIRA_USERNAME": "YOUR_USER",
        "JIRA_API_TOKEN": "YOUR_PASSWORD_OR_PAT",
        "JIRA_AUTH_TYPE": "basic"
      }
    }
  }
}
```

## 3) تست

Cursor را ری‌استارت کنید، بعد بگویید:

```text
با jira_myself لاگین جیرا را چک کن
```

جزئیات بیشتر: [README.md](./README.md)
