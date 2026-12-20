# 本机 Claude PR Review Bot

一个常驻本机的 code review 机器人：PR 完成后自动在本机运行 Claude 评审，评审未通过时通过 Orca 唤醒创建该 PR 的原 session 自动修改，推送后再次评审，循环直到 `PASS`。

## 工作流程

1. 从 Orca session 创建 PR 时，在 PR body（或任意位置）加入隐藏标记：

   ```html
   <!-- orca-session: $ORCA_AGENT_SESSION_ID -->
   ```

2. 本机 `review_bot.py` 每 30 秒轮询仓库的 open PR：
   - 只看非 Draft 且带 `orca-session` 标记的 PR；
   - 当 PR 的 head SHA 变化（新推送），或评论中出现 `/review` 时触发评审。
3. 在缓存仓库的临时 git worktree 中检出 PR 代码，调用 `claude -p` 按 `review_prompt.md` 评审，解析 `VERDICT: PASS | CHANGES_REQUESTED`。
4. 用 `gh pr comment` 把评审结果发到 PR，评论末尾带隐藏标记：

   ```html
   <!-- claude-review-bot -->
   <!-- claude-review-verdict: CHANGES_REQUESTED -->
   <!-- claude-review-sha: <head sha> -->
   ```

5. 通过 `orca agent send orca_session_id:<id>` 唤醒原 session：
   - `CHANGES_REQUESTED`：发送评审意见，要求修改后 commit & push；
   - `PASS`：发送通过通知。
6. 原 session 推送新提交后，head SHA 变化 → 自动开始下一轮评审，直到 `PASS`。

## 运行

```bash
# 手动跑一轮（不调用 claude，只检查是否有需要评审的 PR 也可以加 --dry-run）
python3 scripts/claude-review-bot/review_bot.py --once

# 常驻运行
python3 scripts/claude-review-bot/review_bot.py --interval 30
```

常用参数：

- `--once`：只跑一轮后退出
- `--dry-run`：执行评审但不发评论、不发 Orca 通知、不写状态
- `--interval N`：轮询间隔秒数（默认 30）
- `--repo-slug owner/repo`：默认通过 `gh repo view` 自动获取
- `--state-file`：状态文件，默认 `~/.local/state/vewealth-review-bot/state.json`
- `--cache-dir`：评审用缓存仓库，默认 `~/.cache/vewealth-review-bot`

## 安装为 systemd 用户服务

```bash
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/vewealth-review-bot.service <<'EOF'
[Unit]
Description=VeWealth local Claude PR review bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/home/venushui/repo/VeWealth
ExecStart=/usr/bin/python3 /home/venushui/repo/VeWealth/scripts/claude-review-bot/review_bot.py --interval 30
Environment=HOME=/home/venushui
Environment=PATH=/home/venushui/.local/bin:/home/venushui/.orca/cli/bin:/usr/local/bin:/usr/bin:/bin
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now vewealth-review-bot.service
journalctl --user -u vewealth-review-bot.service -f
```

依赖：本机已登录的 `gh` CLI、已配置可用的 `claude` CLI、正在运行的 Orca。

## 手动触发重新评审

在 PR 评论里发送：

```
/review
```

watcher 会在下一轮轮询时重新评审当前 head，并再次通知原 session。
