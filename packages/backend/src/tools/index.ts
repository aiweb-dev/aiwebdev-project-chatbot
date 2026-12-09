import type { ToolSet } from "ai";
import { getWeather } from "./weather";
import { convertUnits } from "./convert-units";

export { createExecuteCodeTool } from "./execute-code";
export { createFileBugReportTool, issueTrackerLoaded } from "./file-bug-report";
export { createConnectIssueTrackerTool, CONNECT_ISSUE_TRACKER } from "./connect-issue-tracker";

export const tools = {
  getWeather,
  convertUnits,
} satisfies ToolSet;
