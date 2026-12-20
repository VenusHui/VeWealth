#!/usr/bin/env python3
"""VeWealth 本机 Claude PR 评审机器人。

流程：
1. 轮询仓库中带 `<!-- orca-session: <id> -->` 标记的 open PR。
2. 当 PR 有新提交（head SHA 变化）或有人评论 `/review` 时，拉取 PR 代码到本机缓存仓库的临时 worktree。
3. 调用本机 `claude -p` 执行代码评审，解析 VERDICT（PASS / CHANGES_REQUESTED）。
4. 把评审结果作为评论发到 PR（含隐藏的 verdict / sha 标记）。
5. 通过 `orca agent send` 唤醒创建 PR 的原 Orca session：需要修改时带上评审意见，通过时发送 LGTM。
   原 session 修改并 push 后 head SHA 变化，自动进入下一轮评审，直到 PASS。
"""

from __future__ import annotations

import argparse
import fcntl
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MARKER_RE = re.compile(
    r"<!--\s*orca-session:\s*(?:orca_session_id:)?([0-9a-fA-F-]{36})\s*-->"
)
REVIEW_MARKER = "<!-- claude-review-bot -->"
REQUEST_RE = re.compile(r"(?<![\w/])/review\b")
VERDICT_RE = re.compile(r"^\s*VERDICT:\s*(PASS|CHANGES_REQUESTED)\s*$", re.M)
VERDICT_LOOSE_RE = re.compile(r"VERDICT:\s*(PASS|CHANGES_REQUESTED)")

log = logging.getLogger("review-bot")


def run_cmd(
    cmd: list[str],
    *,
    cwd: str | Path | None = None,
    input_text: str | None = None,
    timeout: int = 120,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    log.debug("run: %s (cwd=%s)", " ".join(cmd[:4]), cwd)
    proc = subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        input=input_text,
        text=True,
        capture_output=True,
        timeout=timeout,
    )
    if check and proc.returncode != 0:
        raise RuntimeError(
            f"command failed ({proc.returncode}): {' '.join(cmd[:3])}\n"
            f"stderr: {proc.stderr.strip()[:2000]}"
        )
    return proc


class Config:
    def __init__(self, args: argparse.Namespace) -> None:
        self.repo_path = Path(args.repo_path).resolve()
        self.repo_slug = args.repo_slug
        if not self.repo_slug:
            self.repo_slug = run_cmd(
                ["gh", "repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"],
                cwd=self.repo_path,
            ).stdout.strip()
        self.interval = args.interval
        self.once = args.once
        self.dry_run = args.dry_run
        self.state_file = Path(args.state_file).expanduser()
        self.cache_dir = Path(args.cache_dir).expanduser()
        self.claude_bin = args.claude_bin
        self.orca_bin = args.orca_bin or self._default_orca_bin()
        self.review_timeout = args.review_timeout
        self.retry_cooldown = args.retry_cooldown
        self.max_turns = args.max_turns
        self.prompt_template = (Path(__file__).parent / "review_prompt.md").read_text(
            encoding="utf-8"
        )

    @staticmethod
    def _default_orca_bin() -> str:
        env_dir = os.environ.get("ORCA_CLI_BIN_DIR")
        if env_dir:
            candidate = Path(env_dir) / "orca"
            if candidate.exists():
                return str(candidate)
        local = Path.home() / ".orca" / "cli" / "bin" / "orca"
        if local.exists():
            return str(local)
        return "orca"


class State:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.data: dict[str, Any] = {"prs": {}}
        if path.exists():
            try:
                self.data = json.loads(path.read_text(encoding="utf-8"))
                self.data.setdefault("prs", {})
            except Exception:
                log.warning("state file %s is corrupt, starting fresh", path)
                self.data = {"prs": {}}

    def pr(self, number: int) -> dict[str, Any]:
        return self.data["prs"].setdefault(str(number), {})

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(
            json.dumps(self.data, ensure_ascii=False, indent=2, sort_keys=True),
            encoding="utf-8",
        )
        tmp.replace(self.path)


def extract_session_id(pr_body: str | None) -> str | None:
    if not pr_body:
        return None
    match = MARKER_RE.search(pr_body)
    return match.group(1).lower() if match else None


def list_open_prs(config: Config) -> list[dict[str, Any]]:
    proc = run_cmd(
        [
            "gh",
            "pr",
            "list",
            "--repo",
            config.repo_slug,
            "--state",
            "open",
            "--limit",
            "100",
            "--json",
            "number,title,body,headRefOid,headRefName,baseRefName,isDraft,url",
        ]
    )
    return json.loads(proc.stdout)


def fetch_comment_request_id(config: Config, pr_number: int) -> int:
    """返回该 PR 上最新一条非 bot 的 `/review` 评论 id（没有则 0）。"""
    proc = run_cmd(
        [
            "gh",
            "api",
            f"repos/{config.repo_slug}/issues/{pr_number}/comments?per_page=100",
        ],
        check=False,
    )
    if proc.returncode != 0:
        log.warning("fetch comments for PR #%s failed: %s", pr_number, proc.stderr.strip())
        return 0
    try:
        comments = json.loads(proc.stdout)
    except Exception:
        return 0
    latest = 0
    for item in comments:
        body = item.get("body") or ""
        if REVIEW_MARKER in body or "claude-review-verdict" in body:
            continue
        if REQUEST_RE.search(body):
            latest = max(latest, int(item.get("id") or 0))
    return latest


def ensure_cache_repo(config: Config) -> Path:
    cache = config.cache_dir / "repo"
    if (cache / ".git").exists():
        return cache
    config.cache_dir.mkdir(parents=True, exist_ok=True)
    origin_url = run_cmd(
        ["git", "-C", str(config.repo_path), "remote", "get-url", "origin"]
    ).stdout.strip()
    log.info("cloning review cache from %s", config.repo_path)
    run_cmd(
        ["git", "clone", "--quiet", "--no-hardlinks", str(config.repo_path), str(cache)],
        timeout=600,
    )
    run_cmd(["git", "-C", str(cache), "remote", "set-url", "origin", origin_url])
    return cache


def prepare_worktree(
    config: Config, pr_number: int, base_branch: str
) -> tuple[Path, str, str]:
    """拉取 PR head 与 base，返回 (worktree 路径, head sha, 用于清理的 cache 路径)。"""
    cache = ensure_cache_repo(config)
    run_cmd(
        [
            "git",
            "-C",
            str(cache),
            "fetch",
            "--quiet",
            "origin",
            f"+refs/pull/{pr_number}/head:refs/remotes/origin/pr-{pr_number}",
            f"+refs/heads/{base_branch}:refs/remotes/origin/{base_branch}",
        ],
        timeout=300,
    )
    head_sha = run_cmd(
        ["git", "-C", str(cache), "rev-parse", f"refs/remotes/origin/pr-{pr_number}"]
    ).stdout.strip()
    worktrees_dir = config.cache_dir / "worktrees"
    worktrees_dir.mkdir(parents=True, exist_ok=True)
    worktree = worktrees_dir / f"pr-{pr_number}-{head_sha[:12]}"
    if worktree.exists():
        run_cmd(
            ["git", "-C", str(cache), "worktree", "remove", "--force", str(worktree)],
            check=False,
        )
        shutil.rmtree(worktree, ignore_errors=True)
    run_cmd(
        [
            "git",
            "-C",
            str(cache),
            "worktree",
            "add",
            "--detach",
            "--force",
            str(worktree),
            head_sha,
        ]
    )
    return worktree, head_sha, cache


def cleanup_worktree(cache: Path, worktree: Path) -> None:
    run_cmd(
        ["git", "-C", str(cache), "worktree", "remove", "--force", str(worktree)],
        check=False,
    )
    run_cmd(["git", "-C", str(cache), "worktree", "prune"], check=False)


def parse_claude_result(result: str) -> tuple[str, str]:
    result = result.strip()
    strict = VERDICT_RE.search(result)
    if strict:
        verdict = strict.group(1)
        body = VERDICT_RE.sub("", result, count=1).strip()
    else:
        loose = VERDICT_LOOSE_RE.search(result)
        if not loose:
            raise ValueError(f"无法从评审输出中解析 VERDICT：\n{result[:1000]}")
        verdict = loose.group(1)
        body = VERDICT_LOOSE_RE.sub("", result, count=1).strip()
    # 去掉模型可能带上的代码块包裹
    if body.startswith("```") and body.endswith("```"):
        body = body.strip("`").strip()
    if not body:
        body = "LGTM" if verdict == "PASS" else "存在需要修改的问题，详见评审意见。"
    return verdict, body


def run_review(
    config: Config, pr: dict[str, Any], worktree: Path, head_sha: str
) -> tuple[str, str, str]:
    prompt = config.prompt_template
    replacements = {
        "{repo_slug}": config.repo_slug,
        "{pr_number}": str(pr["number"]),
        "{pr_title}": str(pr.get("title") or ""),
        "{pr_url}": str(pr.get("url") or ""),
        "{base_branch}": str(pr.get("baseRefName") or ""),
        "{head_sha}": head_sha,
    }
    for key, value in replacements.items():
        prompt = prompt.replace(key, value)

    allowed = (
        "Read,Grep,Glob,"
        "Bash(git diff:*),Bash(git log:*),Bash(git show:*),"
        "Bash(gh pr diff:*),Bash(gh pr view:*)"
    )
    cmd = [
        config.claude_bin,
        "-p",
        "--output-format",
        "json",
        "--allowedTools",
        allowed,
        "--disallowedTools",
        "Edit,Write,NotebookEdit,Bash(git push:*)",
        "--max-turns",
        str(config.max_turns),
    ]
    log.info("reviewing PR #%s at %s", pr["number"], head_sha[:12])
    proc = run_cmd(
        cmd,
        cwd=worktree,
        input_text=prompt,
        timeout=config.review_timeout,
    )
    stdout = proc.stdout.strip()
    try:
        payload = json.loads(stdout)
    except json.JSONDecodeError:
        start = stdout.find("{")
        if start < 0:
            raise RuntimeError(f"claude 输出不是 JSON：{stdout[:1000]}")
        payload = json.loads(stdout[start:])
    if payload.get("is_error"):
        raise RuntimeError(
            f"claude 返回错误：{payload.get('result') or payload.get('subtype')}"
        )
    raw_result = payload.get("result")
    if not isinstance(raw_result, str) or not raw_result.strip():
        raise RuntimeError("claude 返回了空结果")
    verdict, body = parse_claude_result(raw_result)
    return verdict, body, raw_result


def format_comment(verdict: str, head_sha: str, body: str) -> str:
    title = "通过 ✅" if verdict == "PASS" else "需要修改 ❌"
    return (
        f"## Claude Review — {title}\n\n"
        f"{body}\n\n"
        f"<!-- claude-review-bot -->\n"
        f"<!-- claude-review-verdict: {verdict} -->\n"
        f"<!-- claude-review-sha: {head_sha} -->\n"
    )


def post_comment(config: Config, pr_number: int, body: str) -> str:
    proc = run_cmd(
        [
            "gh",
            "pr",
            "comment",
            str(pr_number),
            "--repo",
            config.repo_slug,
            "--body-file",
            "-",
        ],
        input_text=body,
    )
    return proc.stdout.strip()


def notify_session(
    config: Config, session_id: str, pr: dict[str, Any], head_sha: str, verdict: str,
    body: str, comment_url: str,
) -> None:
    short_body = body.strip()
    if len(short_body) > 4000:
        short_body = short_body[:4000] + "\n...（完整内容见 PR 评论）"
    if verdict == "PASS":
        message = (
            f"[Claude Review Bot] PR #{pr['number']} 评审通过（commit {head_sha[:12]}），无需修改。\n"
            f"PR: {pr['url']}\n"
            f"评审评论: {comment_url}\n\n{short_body}"
        )
    else:
        message = (
            f"[Claude Review Bot] PR #{pr['number']} 评审未通过（commit {head_sha[:12]}），"
            f"请按以下意见修改后 commit & push，bot 会自动重新评审，直到通过。\n"
            f"PR: {pr['url']}\n"
            f"评审评论: {comment_url}\n\n{short_body}"
        )
    log.info("notifying session %s: PR #%s %s", session_id, pr["number"], verdict)
    proc = run_cmd(
        [
            config.orca_bin,
            "agent",
            "send",
            f"orca_session_id:{session_id}",
            message,
            "--json",
        ],
        timeout=60,
    )
    log.debug("orca agent send output: %s", proc.stdout.strip()[:500])


def process_pr(
    config: Config, state: State, pr: dict[str, Any], session_id: str
) -> None:
    number = int(pr["number"])
    head_sha = str(pr["headRefOid"])
    pr_state = state.pr(number)
    now = time.time()

    # 1) 上一轮评审已完成但通知失败：只重试通知，不重复评审
    if (
        pr_state.get("last_reviewed_sha") == head_sha
        and pr_state.get("notified_sha") != head_sha
        and pr_state.get("last_verdict")
    ):
        verdict = pr_state["last_verdict"]
        comment_url = pr_state.get("last_comment_url", "")
        body = pr_state.get("last_body", "")
        if config.dry_run:
            log.info("[dry-run] would retry notification to %s", session_id)
            return
        notify_session(config, session_id, pr, head_sha, verdict, body, comment_url)
        pr_state["notified_sha"] = head_sha
        state.save()
        return

    # 2) 判断是否需要评审
    request_id = fetch_comment_request_id(config, number) if not config.dry_run else 0
    needs_review = pr_state.get("last_reviewed_sha") != head_sha
    reason = "new commit"
    if not needs_review and not config.dry_run:
        if request_id > int(pr_state.get("last_handled_request_id") or 0):
            needs_review = True
            reason = "manual /review"
    if not needs_review:
        return

    # 3) 失败冷却，避免每轮轮询都重复调用 claude
    if (
        pr_state.get("last_error_sha") == head_sha
        and now - float(pr_state.get("last_error_at") or 0) < config.retry_cooldown
    ):
        return

    log.info(
        "PR #%s needs review (%s), base=%s head=%s",
        number,
        reason,
        pr.get("baseRefName"),
        head_sha[:12],
    )
    worktree: Path | None = None
    cache: Path | None = None
    try:
        worktree, fetched_sha, cache = prepare_worktree(
            config, number, str(pr.get("baseRefName") or "main")
        )
        if fetched_sha != head_sha:
            log.info(
                "PR #%s head moved while fetching: %s -> %s",
                number,
                head_sha[:12],
                fetched_sha[:12],
            )
            head_sha = fetched_sha
        verdict, body, _raw = run_review(config, pr, worktree, head_sha)
    except Exception as exc:
        log.exception("review PR #%s failed: %s", number, exc)
        pr_state["last_error_sha"] = head_sha
        pr_state["last_error_at"] = now
        state.save()
        return
    finally:
        if worktree is not None and cache is not None:
            cleanup_worktree(cache, worktree)

    log.info("PR #%s review verdict: %s", number, verdict)

    if config.dry_run:
        log.info("[dry-run] comment body:\n%s", format_comment(verdict, head_sha, body))
        return

    comment_body = format_comment(verdict, head_sha, body)
    try:
        comment_url = post_comment(config, number, comment_body)
    except Exception as exc:
        log.exception("posting review comment for PR #%s failed: %s", number, exc)
        pr_state["last_error_sha"] = head_sha
        pr_state["last_error_at"] = now
        state.save()
        return

    pr_state.update(
        {
            "last_reviewed_sha": head_sha,
            "last_verdict": verdict,
            "last_comment_url": comment_url,
            "last_body": body,
            "notified_sha": None,
            "last_handled_request_id": max(
                request_id, int(pr_state.get("last_handled_request_id") or 0)
            ),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
    )
    pr_state.pop("last_error_sha", None)
    pr_state.pop("last_error_at", None)
    state.save()

    try:
        notify_session(config, session_id, pr, head_sha, verdict, body, comment_url)
        pr_state["notified_sha"] = head_sha
        state.save()
    except Exception as exc:
        log.exception("notifying session for PR #%s failed: %s", number, exc)


def run_cycle(config: Config, state: State) -> None:
    prs = list_open_prs(config)
    log.debug("polled %d open PR(s)", len(prs))
    for pr in prs:
        if pr.get("isDraft"):
            continue
        session_id = extract_session_id(pr.get("body"))
        if not session_id:
            log.debug("skip PR #%s: no orca-session marker", pr.get("number"))
            continue
        try:
            process_pr(config, state, pr, session_id)
        except Exception:
            log.exception("unexpected error processing PR #%s", pr.get("number"))


def main() -> int:
    parser = argparse.ArgumentParser(description="VeWealth local Claude PR review bot")
    parser.add_argument(
        "--repo-path",
        default=str(Path(__file__).resolve().parents[2]),
        help="本地仓库路径（用于推导 repo slug 与初始化评审缓存）",
    )
    parser.add_argument("--repo-slug", default="", help="owner/repo，默认自动从 gh 获取")
    parser.add_argument("--interval", type=int, default=30, help="轮询间隔（秒）")
    parser.add_argument("--once", action="store_true", help="只跑一轮后退出")
    parser.add_argument("--dry-run", action="store_true", help="只评审，不发评论/不发通知")
    parser.add_argument(
        "--state-file",
        default=str(Path.home() / ".local" / "state" / "vewealth-review-bot" / "state.json"),
    )
    parser.add_argument(
        "--cache-dir",
        default=str(Path.home() / ".cache" / "vewealth-review-bot"),
    )
    parser.add_argument("--claude-bin", default="claude")
    parser.add_argument("--orca-bin", default="")
    parser.add_argument("--review-timeout", type=int, default=600)
    parser.add_argument("--retry-cooldown", type=int, default=300)
    parser.add_argument("--max-turns", type=int, default=30)
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        stream=sys.stdout,
    )
    config = Config(args)
    state = State(config.state_file)

    lock_path = config.state_file.parent / "bot.lock"
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    lock_file = open(lock_path, "w")
    try:
        fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        log.info("another review bot instance is already running, exiting")
        return 0

    log.info(
        "review bot started: repo=%s interval=%ss dry_run=%s state=%s",
        config.repo_slug,
        config.interval,
        config.dry_run,
        config.state_file,
    )
    while True:
        try:
            run_cycle(config, state)
        except Exception:
            log.exception("poll cycle failed")
        if config.once:
            break
        time.sleep(config.interval)
    return 0


if __name__ == "__main__":
    sys.exit(main())
