# Reference

Details for Account Switcher for Claude Code. To get started, see the [README](../README.md).

- [Which account a window uses](#which-account-a-window-uses)
- [Usage, pace and charts](#usage-pace-and-charts)
- [Settings](#settings)
- [Commands](#commands)
- [How it works](#how-it-works)
- [Files](#files)
- [Troubleshooting](#troubleshooting)
- [Uninstall](#uninstall)

## Which account a window uses

The first match wins:

1. **The window's own choice**: an account you switched to in this window.
2. **Workspace pin**: **Pin Current Account to This Workspace** saves the account in the workspace settings.
3. **Folder rule**: **Set Account for a Folder…** covers the folder and every folder below it. The deepest folder wins, so `~/repos/work/side-project` can override `~/repos/work`.
4. **Your default**: `claudeAccounts.defaultAccount` in your user settings.

The **Via** line on the account card shows which rule applies. Click it to manage rules and pins. If the window has its own choice, the same menu offers **Follow the rules again**.

Switching to the account the rules would pick anyway doesn't count as the window's own choice, so the window keeps following the rules.

Sessions that are already open keep the account they started with. After a switch, open a new session, or reload the window so that everything in it uses the new account. The `claudeAccounts.afterSwitch` setting decides what happens.

## Usage, pace and charts

- **Usage** is fetched every 5 minutes, when a window gets focus, and when you click refresh. All windows share the results. If the usage service answers 429 (busy), automatic fetches for that account wait 1, 2, 4… up to 30 minutes, or as long as the service asks; clicking refresh still tries at once.
- **Pace** projects usage at reset from the average rate so far in the current window. It appears once 10% of the week, or 25% of the 5-hour window, has passed.
- **Warnings**: when this window's account reaches 80% or 95% of a limit, you get one notification per limit and reset.
- **Usage chart**: this window's account over the current week or 5-hour window. A reading is saved each time usage is fetched, so the line fills in over time.
- **Activity**: output tokens per day by model over 14 days, from Claude Code's local session logs. Accounts share session history, so this covers all accounts together. The logs are read on a background thread, only while the panel is open, at most every 10 minutes.
- **Top projects**: the projects with the most output tokens over 7 days. Worktrees count toward their repository.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `claudeAccounts.defaultAccount` | `"default"` | The account id a window starts with. In workspace settings, it pins the workspace. |
| `claudeAccounts.folderAccounts` | `{}` | Folder → account id. Covers every workspace under the folder. Not synced to other machines. |
| `claudeAccounts.afterSwitch` | `"ask"` | What happens after a switch: `ask`, `newSession`, `reloadWindow` or `nothing`. |
| `claudeAccounts.refreshIntervalMinutes` | `5` | How often usage is fetched. |
| `claudeAccounts.warnAtPercent` | `80` | The status bar turns yellow, and the first warning is shown. |
| `claudeAccounts.errorAtPercent` | `95` | The status bar turns red, and the second warning is shown. |
| `claudeAccounts.notifyNearLimit` | `true` | Show near-limit notifications. |
| `claudeAccounts.sharedItems` | `projects`, `agents`, `commands`, `skills`, `settings.json`, `CLAUDE.md` | What a new account shares with the default account. Folders are linked; files are copied once. Credentials are never shared. |
| `claudeAccounts.claudePath` | `""` | The `claude` executable used for sign-in. If empty, the one bundled with Claude Code, then `claude` on `PATH`. |

Account ids are listed in `~/.claude-accounts/accounts.json`.

## Commands

All commands are under **Claude Accounts** in the Command Palette.

| Command | What it does |
|---|---|
| Switch Account for This Window | Picks the account for new sessions in this window. Also runs when you click the status bar item. |
| New Claude Session with Account… | Switches, then opens a new Claude Code tab. |
| Add Account, Sign In to Account…, Rename or Recolor Account…, Remove Account… | Manage accounts. |
| Set Default Model for Account… | Sets the model that new sessions with the account start with. |
| Set Account for a Folder…, Folder Rules and Pins… | Manage folder rules and workspace pins. |
| Pin Current Account to This Workspace | Saves the account in the workspace settings. |
| Refresh Usage and Activity | Fetches usage and reads the session logs now. |
| Open Accounts Folder | Opens `~/.claude-accounts`. |

## How it works

Claude Code keeps its sign-in and state in a config folder: `~/.claude`, or the folder set in the `CLAUDE_CONFIG_DIR` environment variable. This extension gives each added account its own folder, `~/.claude-accounts/profiles/<id>`, and sets `CLAUDE_CONFIG_DIR` for each window:

- **Claude Code panel and tabs**: the extension starts with VS Code, before Claude Code starts a session, and sets the variable in the window's extension host. Claude Code reads it each time it starts a session.
- **Integrated terminal**: `claude` run in the terminal uses the window's account too.

The *Default* account is your existing `~/.claude`, unchanged. Added accounts link to its `projects` (session history and memory), `agents`, `commands` and `skills` folders. On Windows these links are junctions, which need no admin rights; on Linux they are symlinks.

To fetch usage, the extension reads each account's access token and calls `api.anthropic.com`, as Claude Code's `/usage` does. When a token has expired, it runs `claude auth status` for that account, and Claude Code renews the token. The extension never writes credentials itself.

## Files

All in `~/.claude-accounts`:

| File | Contents |
|---|---|
| `accounts.json` | The account list: ids, names, colors |
| `profiles/<id>/` | Each added account's Claude Code folder, including its sign-in |
| `usage-cache.json` | The latest usage for each account, shared by all windows |
| `usage-history.json` | Usage readings from the last 8 days, for the chart |
| `activity-cache.json` | Daily output-token counts per model and project name. No prompts or code. |

## Troubleshooting

- **A new session still uses the old account.** Claude Code sometimes starts a session in the background before you open it. Reload the window.
- **The account doesn't change at all.** The `claudeCode.environmentVariables` setting may set `CLAUDE_CONFIG_DIR`, which overrides this extension. The extension warns you about it.
- **MCP servers are missing in one account.** User-level MCP servers and onboarding state are stored per account, so set them up in each account.
- **Two accounts show the same organization.** One of them was signed in to the wrong organization. Sign it in again and pick the other organization on the sign-in page.

## Uninstall

Uninstall the extension. If you don't want to keep the added accounts' sign-ins, delete `~/.claude-accounts` as well. Your default `~/.claude` folder is never changed.
