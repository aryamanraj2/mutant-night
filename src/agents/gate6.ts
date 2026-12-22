import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { branchFor, ensureWorktree, git } from "../git/worktree.ts";
import type { Worktree } from "../git/worktree.ts";
import { failGate, runGates } from "./auditor.ts";
import type { AuditorDeps, AuditOutcome } from "./auditor.ts";
import type { Mutant } from "../store/db.ts";

const execFileAsync = promisify(execFile);

const SHORT_KEY_LENGTH = 12;
const MAX_BUFFER = 16 * 1024 * 1024;
const MS_PER_MINUTE = 60 * 1000;
const GH_TIMEOUT_MS = 60 * 1000;
const MERGE_ATTEMPTS = 3;
const MERGE_RETRY_MS = 5 * 1000;
const DEFAULT_POLL = { intervalMs: 20 * 1000, timeoutMs: 15 * MS_PER_MINUTE };
const DEFAULT_SONAR_URL = "https://sonarcloud.io";
const MUTANT_BRANCH = /^mutant\/[0-9a-f]{12}$/;
const PR_URL_TAIL = /\/pull\/(\d+)$/;

export interface Gate6Deps extends AuditorDeps {
  githubRepo: string; // "aryamanraj2/picomatch": the fork, never upstream
  baseBranch: string; // "master"
  remote?: string; // default "origin"
  gh?: string[]; // command prefix, default ["gh"]; tests pass [process.execPath, "<fake-gh.ts>"]
  sonar: {
    projectKey: string; // "aryamanraj2_picomatch"
    token: string; // from SONAR_TOKEN; never logged
    baseUrl?: string; // default "https://sonarcloud.io"
  };
  poll?: { intervalMs: number; timeoutMs: number }; // default 20 s, 15 min
  fetch?: typeof globalThis.fetch; // tests inject a fake
  sleep?: (ms: number) => Promise<void>;
  autoMerge?: boolean; // merge the PR once the gate passed on its head commit, default false
}

export type MergeResult = { merged: true; commit: string } | { merged: false; reason: string };

export type GateStatus = { state: "pending" } | { state: "ok" } | { state: "error"; reason: string };

export type FinalOutcome = AuditOutcome | { verdict: "accepted"; prUrl: string };

function stripGitSuffix(url: string): string {
  const trimmed = url.trim();
  return trimmed.endsWith(".git") ? trimmed.slice(0, -".git".length) : trimmed;
}

function remoteNamesRepo(url: string, githubRepo: string): boolean {
  const bare = stripGitSuffix(url);
  if (bare === `https://github.com/${githubRepo}` || bare === `git@github.com:${githubRepo}`) {
    return true;
  }
  // Anything with a scheme or a user@host part must match one of the two exact forms above.
  if (bare.includes("://") || bare.includes("@")) {
    return false;
  }
  return bare.endsWith(`/${githubRepo}`);
}

/** Throws unless the remote's URL names githubRepo (https://github.com/<repo>[.git], git@github.com:<repo>.git, or a local path ending in /<repo> or /<repo>.git). */
export async function assertRemoteIsFork(dir: string, remote: string, githubRepo: string): Promise<void> {
  const url = await git(dir, ["remote", "get-url", remote]);
  if (!remoteNamesRepo(url, githubRepo)) {
    throw new Error(`remote ${remote} is not ${githubRepo} (refusing to push or open a PR)`);
  }
}

async function runGh(deps: Gate6Deps, args: string[]): Promise<string> {
  const argv = deps.gh ?? ["gh"];
  try {
    const { stdout } = await execFileAsync(argv[0], [...argv.slice(1), ...args], {
      maxBuffer: MAX_BUFFER,
      timeout: GH_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
    return stdout;
  } catch (err) {
    const stderr = String((err as { stderr?: unknown }).stderr ?? "").trim();
    const reason = stderr.length > 0 ? stderr : (err as Error).message;
    throw new Error(`gh ${args.slice(0, 2).join(" ")} failed: ${reason}`, { cause: err });
  }
}

function prBody(m: Mutant, githubRepo: string): string {
  return [
    `Mutant ${m.key.slice(0, SHORT_KEY_LENGTH)}: ${m.mutatorName} at ${m.file}:${m.line}:${m.column}, replacement \`${m.replacement}\`.`,
    "",
    "This test was written by Tirion and passed Auditor gates 1 to 5 (only test files changed, no skipped or removed assertions, the suite passes on the original code and fails with the mutant applied).",
    `It lives only on the fork ${githubRepo} and is not meant for upstream.`,
  ].join("\n");
}

function lastLine(text: string): string {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  return lines.length > 0 ? lines[lines.length - 1] : "";
}

function numberFromUrl(url: string): number {
  const match = PR_URL_TAIL.exec(url);
  if (match === null) {
    throw new Error(`cannot read a PR number from: ${url}`);
  }
  return Number(match[1]);
}

/**
 * Reuse the open PR for this head branch, else open one. A merged or closed PR is never analyzed again, so it
 * is not reused. Returns { number, url } (plus `reused`).
 */
export async function findOrOpenPr(
  deps: Gate6Deps,
  m: Mutant,
  branch: string,
): Promise<{ number: number; url: string; reused: boolean }> {
  const listed = await runGh(deps, [
    "pr", "list", "--repo", deps.githubRepo, "--head", branch, "--state", "open", "--json", "number,url", "--limit", "1",
  ]);
  const existing = JSON.parse(listed) as Array<{ number: number; url: string }>;
  if (existing.length > 0) {
    return { number: existing[0].number, url: existing[0].url, reused: true };
  }
  const title = `test: kill mutant ${m.key.slice(0, 8)} (${m.mutatorName} at ${m.file}:${m.line})`;
  const created = await runGh(deps, [
    "pr", "create", "--repo", deps.githubRepo, "--base", deps.baseBranch, "--head", branch,
    "--title", title, "--body", prBody(m, deps.githubRepo),
  ]);
  const url = lastLine(created);
  return { number: numberFromUrl(url), url, reused: false };
}

/** The PR number when `url` is exactly https://github.com/<repo>/pull/<n>, else undefined. */
function prNumberInRepo(url: string, githubRepo: string): number | undefined {
  const prefix = `https://github.com/${githubRepo}/pull/`;
  if (!url.startsWith(prefix)) {
    return undefined;
  }
  const rest = url.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : undefined;
}

interface QualityCondition {
  status?: string;
  metricKey?: string;
  actualValue?: string;
  comparator?: string;
  errorThreshold?: string;
}

interface ProjectStatusBody {
  projectStatus?: { status?: string; conditions?: QualityCondition[] };
}

function failedConditions(conditions: QualityCondition[]): string {
  const failed = conditions
    .filter((c) => c.status === "ERROR")
    .map((c) => `${c.metricKey} ${c.actualValue} ${c.comparator} ${c.errorThreshold}`);
  return failed.length > 0 ? failed.join("; ") : "no failed condition listed";
}

function statusFromBody(body: ProjectStatusBody): GateStatus {
  const status = body.projectStatus?.status;
  if (status === "OK") {
    return { state: "ok" };
  }
  if (status === "ERROR") {
    return { state: "error", reason: failedConditions(body.projectStatus?.conditions ?? []) };
  }
  return { state: "pending" };
}

interface IssueList {
  issues?: Array<{ rule?: string; component?: string; line?: number; message?: string }>;
}

interface PullRequestList {
  pullRequests?: Array<{ key?: string; commit?: { sha?: string } }>;
}

/** GET <baseUrl>/<apiPath>?<params> with the bearer token. Returns the JSON body, or undefined when the answer says nothing yet (network error, non-2xx, bad JSON). Throws on 401 and 403. */
async function sonarGet<T extends object>(
  deps: Gate6Deps,
  apiPath: string,
  params: Record<string, string>,
): Promise<T | undefined> {
  const base = deps.sonar.baseUrl ?? DEFAULT_SONAR_URL;
  const url = new URL(apiPath, base.endsWith("/") ? base : `${base}/`);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }
  const doFetch = deps.fetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await doFetch(url.toString(), { headers: { Authorization: `Bearer ${deps.sonar.token}` } });
  } catch {
    // A network error says nothing about the mutant: keep polling.
    return undefined;
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`SonarQube rejected the token (HTTP ${response.status})`);
  }
  if (!response.ok) {
    return undefined; // 404: PR not analyzed yet; 5xx: SonarQube trouble
  }
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null ? (body as T) : undefined;
  } catch {
    return undefined;
  }
}

/** True when SonarQube's last analysis of the pull request was of headSha. */
async function analysisIsOfCommit(deps: Gate6Deps, prNumber: number, headSha: string): Promise<boolean> {
  const list = await sonarGet<PullRequestList>(deps, "api/project_pull_requests/list", {
    project: deps.sonar.projectKey,
  });
  const entry = list?.pullRequests?.find((pr) => pr.key === String(prNumber));
  return entry?.commit?.sha === headSha;
}

/**
 * One read of the PR's quality gate. It first checks GET <baseUrl>/api/project_pull_requests/list?project=<key>:
 * project_status answers for whatever commit was analyzed last, so it is read only once that is headSha.
 * Both requests carry the header Authorization: Bearer <token>.
 */
export async function readQualityGate(deps: Gate6Deps, prNumber: number, headSha: string): Promise<GateStatus> {
  if (!(await analysisIsOfCommit(deps, prNumber, headSha))) {
    return { state: "pending" };
  }
  const body = await sonarGet<ProjectStatusBody>(deps, "api/qualitygates/project_status", {
    projectKey: deps.sonar.projectKey,
    pullRequest: String(prNumber),
  });
  return body === undefined ? { state: "pending" } : statusFromBody(body);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface PrView {
  state?: string;
  headRefOid?: string;
  baseRefName?: string;
  mergeable?: string;
  mergeCommit?: { oid?: string } | null;
}

async function viewPr(deps: Gate6Deps, prNumber: number, fields: string): Promise<PrView> {
  const out = await runGh(deps, ["pr", "view", String(prNumber), "--repo", deps.githubRepo, "--json", fields]);
  return JSON.parse(out) as PrView;
}

/** True only when GitHub says so; a failing `gh` says nothing, so polling goes on. */
async function isConflicting(deps: Gate6Deps, prNumber: number): Promise<boolean> {
  try {
    return (await viewPr(deps, prNumber, "mergeable")).mergeable === "CONFLICTING";
  } catch {
    return false;
  }
}

type PollResult = GateStatus | { state: "conflict" };

/** Poll until the gate is not pending; a still-pending result means the timeout passed. */
async function pollQualityGate(deps: Gate6Deps, prNumber: number, headSha: string): Promise<PollResult> {
  const poll = deps.poll ?? DEFAULT_POLL;
  const sleep = deps.sleep ?? defaultSleep;
  const deadline = Date.now() + poll.timeoutMs;
  for (;;) {
    const status = await readQualityGate(deps, prNumber, headSha);
    if (status.state !== "pending") {
      return status;
    }
    // GitHub runs no pull_request workflow on a conflicting PR: no analysis will ever come.
    if (deps.autoMerge === true && (await isConflicting(deps, prNumber))) {
      return { state: "conflict" };
    }
    if (Date.now() >= deadline) {
      return status;
    }
    await sleep(poll.intervalMs);
  }
}

function notMerged(reason: string): MergeResult {
  return { merged: false, reason };
}

/** The final answer the PR's state already gives, or undefined when a merge command is in order. */
function settledMerge(deps: Gate6Deps, view: PrView, headSha: string): MergeResult | undefined {
  if (view.state === "MERGED") {
    return view.headRefOid === headSha
      ? { merged: true, commit: view.mergeCommit?.oid ?? "" }
      : notMerged("the pull request was merged at another commit");
  }
  if (view.state === "CLOSED") {
    return notMerged("the pull request is closed");
  }
  if (view.baseRefName !== deps.baseBranch) {
    return notMerged(`the pull request's base is ${view.baseRefName}, not ${deps.baseBranch}`);
  }
  if (view.headRefOid !== headSha) {
    return notMerged("the pull request's head is not the commit SonarQube passed");
  }
  if (view.mergeable === "CONFLICTING") {
    return notMerged(`the pull request conflicts with ${deps.baseBranch}`);
  }
  return undefined;
}

function errorLine(err: unknown): string {
  return (err as Error).message.split("\n")[0];
}

/** One try: read the PR, merge it if it is still to be merged, read it again. */
async function tryMerge(
  deps: Gate6Deps,
  prNumber: number,
  headSha: string,
): Promise<MergeResult | { error: string }> {
  const fields = "state,headRefOid,baseRefName,mergeable,mergeCommit";
  let error = "the pull request is still open after gh pr merge";
  try {
    const before = settledMerge(deps, await viewPr(deps, prNumber, fields), headSha);
    if (before !== undefined) {
      return before;
    }
    try {
      await runGh(deps, [
        "pr", "merge", String(prNumber), "--repo", deps.githubRepo, "--squash", "--match-head-commit", headSha,
      ]);
    } catch (err) {
      // GitHub may have merged all the same: the next read decides.
      error = errorLine(err);
    }
    return settledMerge(deps, await viewPr(deps, prNumber, fields), headSha) ?? { error };
  } catch (err) {
    return { error: errorLine(err) };
  }
}

/** Squash-merge the PR at exactly headSha. GitHub is the record, so calling it again is safe. Never throws. */
export async function mergePr(deps: Gate6Deps, prNumber: number, headSha: string): Promise<MergeResult> {
  const sleep = deps.sleep ?? defaultSleep;
  let reason = "";
  for (let attempt = 1; attempt <= MERGE_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      await sleep(MERGE_RETRY_MS);
    }
    const result = await tryMerge(deps, prNumber, headSha);
    if ("merged" in result) {
      return result;
    }
    reason = result.error;
  }
  return notMerged(reason);
}

async function pushBranch(wt: Worktree, remote: string): Promise<void> {
  if (!MUTANT_BRANCH.test(wt.branch)) {
    throw new Error(`refusing to force-push a branch that is not mutant/<12 hex>: ${wt.branch}`);
  }
  await git(wt.dir, ["push", "--force", "--no-verify", remote, `${wt.branch}:refs/heads/${wt.branch}`]);
}

/** Gate 6 steps a to f: push the branch to the fork, find or open the PR, store its URL. */
async function publishPr(deps: Gate6Deps, m: Mutant): Promise<string> {
  const remote = deps.remote ?? "origin";
  const wt = await ensureWorktree(deps.repoDir, deps.worktreesDir, m.key, m.commit, false);
  await assertRemoteIsFork(wt.dir, remote, deps.githubRepo);
  await pushBranch(wt, remote);
  const pr = await findOrOpenPr(deps, m, wt.branch);
  const prNumber = prNumberInRepo(pr.url, deps.githubRepo);
  if (prNumber === undefined) {
    throw new Error(`PR URL is not a pull request on ${deps.githubRepo}: ${pr.url}`);
  }
  deps.store.setPrUrl(m.key, pr.url);
  const verb = pr.reused ? "reused" : "opened";
  deps.log.append("auditor", "audit.pr_opened", `mutant ${m.key.slice(0, 8)}: PR #${prNumber} ${verb} on ${deps.githubRepo}`, {
    key: m.key,
    prUrl: pr.url,
    prNumber,
    reused: pr.reused,
  });
  return pr.url;
}

function timeoutReason(deps: Gate6Deps): string {
  const minutes = Math.round((deps.poll ?? DEFAULT_POLL).timeoutMs / MS_PER_MINUTE);
  return `quality gate not reported within ${minutes} min`;
}

/** Up to 10 open issues of the PR, one line each; empty when SonarQube says nothing. */
async function openIssueLines(deps: Gate6Deps, prNumber: number): Promise<string[]> {
  const body = await sonarGet<IssueList>(deps, "api/issues/search", {
    componentKeys: deps.sonar.projectKey,
    pullRequest: String(prNumber),
    resolved: "false",
    ps: "10",
  });
  return (body?.issues ?? []).slice(0, 10).map((issue) => {
    const file = (issue.component ?? "").replace(`${deps.sonar.projectKey}:`, "");
    const at = issue.line === undefined ? file : `${file}:${issue.line}`;
    return `${issue.rule} ${at} ${issue.message}`;
  });
}

/** What `audit.accepted` says about the merge: nothing when `merge` is undefined (auto-merge off). */
function mergeNote(deps: Gate6Deps, merge: MergeResult | undefined): { text: string; data: Record<string, unknown> } {
  if (merge === undefined) {
    return { text: "", data: {} };
  }
  if (merge.merged) {
    return { text: `, merged into ${deps.baseBranch}`, data: { merged: true, mergeCommit: merge.commit } };
  }
  return { text: `, not merged: ${merge.reason}`, data: { merged: false, mergeReason: merge.reason } };
}

/** The gate passed: merge if asked to, then accept. A failed merge leaves the PR open and still accepts. */
async function acceptMutant(deps: Gate6Deps, key: string, prUrl: string, headSha: string): Promise<FinalOutcome> {
  const number = prNumberInRepo(prUrl, deps.githubRepo) as number;
  // The row stays `auditing` with its PR URL while we merge, so a killed crew comes back here.
  const merge = deps.autoMerge === true ? await mergePr(deps, number, headSha) : undefined;
  const note = mergeNote(deps, merge);
  deps.store.transition(key, "accepted", { prUrl });
  const message = `mutant ${key.slice(0, 8)}: accepted, PR #${number}, quality gate PASSED${note.text}`;
  deps.log.append("auditor", "audit.accepted", message, { key, prUrl, ...note.data });
  return { verdict: "accepted", prUrl };
}

async function finishWithGate(
  deps: Gate6Deps,
  key: string,
  prUrl: string,
  headSha: string,
  status: PollResult,
): Promise<FinalOutcome> {
  if (status.state === "ok") {
    return acceptMutant(deps, key, prUrl, headSha);
  }
  if (status.state === "conflict") {
    return failGate(deps, key, 6, `the pull request conflicts with ${deps.baseBranch}, so SonarQube cannot analyze it`, false);
  }
  if (status.state === "error") {
    const issues = await openIssueLines(deps, prNumberInRepo(prUrl, deps.githubRepo) as number);
    return failGate(deps, key, 6, [`quality gate failed (${status.reason})`, ...issues].join("\n"));
  }
  // ponytail: a long SonarQube outage rejects good tests here; the upgrade is to leave the mutant in `auditing` for a later pass.
  // A timeout is not the test's fault: no send-back.
  return failGate(deps, key, 6, timeoutReason(deps), false);
}

/** Gates 1 to 6 for one mutant. */
export async function audit(deps: Gate6Deps, key: string): Promise<FinalOutcome> {
  const m = deps.store.get(key);
  if (m === undefined) {
    throw new Error(`unknown mutant: ${key}`);
  }
  if (m.status === "hunting") {
    // The crew died after sendBack and before Omega journaled this step's result.
    return { verdict: "sent-back", reason: m.reason ?? "" };
  }
  if (m.status !== "auditing") {
    return { verdict: "skipped", status: m.status };
  }
  let prUrl = m.prUrl;
  if (prUrl === null) {
    const gates = await runGates(deps, key);
    if (gates.verdict !== "gates-passed") {
      return gates;
    }
    prUrl = await publishPr(deps, m);
  }
  const prNumber = prNumberInRepo(prUrl, deps.githubRepo);
  if (prNumber === undefined) {
    throw new Error(`stored PR URL is not a pull request on ${deps.githubRepo}: ${prUrl}`);
  }
  // The pushed branch is this local branch: SonarQube must have analyzed its head.
  const headSha = await git(deps.repoDir, ["rev-parse", `refs/heads/${branchFor(key)}`]);
  const status = await pollQualityGate(deps, prNumber, headSha);
  return finishWithGate(deps, key, prUrl, headSha, status);
}
