# Account Switcher for Claude Code

[![CI](https://github.com/johanpearson/claude-code-account-switcher/actions/workflows/ci.yml/badge.svg)](https://github.com/johanpearson/claude-code-account-switcher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/johanpearson/claude-code-account-switcher)](https://github.com/johanpearson/claude-code-account-switcher/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Use several Claude Code accounts in VS Code, such as a personal **Pro** plan and a work **Team** seat, and see how much of each one's limits you have left.

> **Unofficial.** This is a community extension. It is not made, endorsed or supported by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

<img src="docs/images/panel.png" alt="The accounts panel: this window's account with session and weekly usage, the other accounts, a weekly usage chart, daily activity by model and top projects" width="384">

<sub>Screenshot with sample data.</sub>

## Why

The Claude Code extension signs in to one account at a time. If you have more than one, switching means signing out and in again, and you can't see how close each account is to its limits. This extension keeps each account signed in and lets every VS Code window use the one you pick.

## Features

- **An account per window.** Each window uses its own account, so a work window and a personal window can run side by side.
- **An account per folder.** Set `~/repos/work` to *Team* and `~/repos/private` to *Pro*. Any workspace under those folders opens with that account.
- **Usage for every account.** Session (5-hour) and weekly limits with reset times, in a side panel and in the status bar.
- **Pace and warnings.** "On pace for ~62% at reset", or "At this pace it runs out Fri 14:00". A notification when you near a limit offers the account with the most room left.
- **Charts.** This week's usage, output tokens per day by model, and your busiest projects.
- **Default model per account.** For example Opus on the work account and Sonnet on the personal one.
- **Shared history.** All accounts share session history, memory, agents and skills, so you can continue a session with another account.

## Requirements

- VS Code 1.94 or later, with the [Claude Code extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code)
- Windows or Linux. macOS is not supported: Claude Code keeps its sign-in in the macOS Keychain, where this extension can't read usage.
- A Claude subscription for each account (Pro, Max, Team or Enterprise)

## Install

1. Download the `.vsix` file from the [latest release](https://github.com/johanpearson/claude-code-account-switcher/releases/latest).
2. Install it, either:
   - in VS Code: **Extensions** view → **⋯** → **Install from VSIX…**, or
   - in a terminal: `code --install-extension claude-code-account-switcher-<version>.vsix`
3. Reload VS Code windows that are already open.

## Quick start

1. Open the **Claude Accounts** view in the activity bar. Your current Claude Code sign-in is the *Default* account. Choose **⋯** → **Rename, color, email…** to give it a name, for example *Personal*.
2. Click the **Add account** icon at the top of the view. Enter a name (for example *Work*) and, optionally, the email of the login.
3. Choose **Sign in**. A terminal runs `claude auth login` for the new account and opens the browser.
   - The browser signs in with the claude.ai account it is already logged in to. If that is the wrong one, open the link in a private window.
4. Click **Use** next to an account, or click the account name at the top of the view, to use it in this window. New Claude sessions in the window then use that account.

### One email, several organizations

A claude.ai login can belong to several organizations, for example a personal Pro plan and a company Team. Each organization is a separate account here, even with the same email. Add a second account with the same email, choose **Sign in**, and pick the other organization on the login page. The panel shows the plan and organization of each account, and warns you if two accounts end up in the same organization.

## Which account a window uses

The first match wins:

1. **The window's own choice**: an account you switched to in this window.
2. **Workspace pin**: **Claude Accounts: Pin Current Account to This Workspace** writes the account to the workspace settings.
3. **Folder rule**: **Claude Accounts: Set Account for a Folder…** covers that folder and every folder below it. The deepest folder wins, so `~/repos/work/side-project` can override `~/repos/work`.
4. **Your default**: `claudeAccounts.defaultAccount` in your user settings.

The **Via** line on the account card shows which rule applies; click it to manage rules and pins. If a window has its own choice, that menu also offers **Follow the rules again**.

Sessions that are already open keep the account they started with. After switching, you can open a new session, or reload the window so that everything in it uses the new account (see `claudeAccounts.afterSwitch`).

## Usage, pace and charts

- **Usage** is fetched every 5 minutes, when a window gets focus, and when you click refresh. All windows share the results.
- **Pace** projects where usage will be at reset, from the average rate so far in the current window. It appears once 10% of the week, or 25% of the 5-hour window, has passed.
- **Warnings**: when this window's account reaches 80% or 95% of a limit, you get one notification per limit and reset. It offers the account with the most room left.
- **Usage chart**: this window's account over the current week or 5-hour window. Readings are saved each time usage is fetched, so the line fills in over time.
- **Activity**: output tokens per day by model over 14 days, from Claude Code's local session logs. Accounts share session history, so this covers all of them together. The logs are read on a background thread only while the panel is open, at most every 10 minutes.
- **Top projects**: the projects with the most output tokens over 7 days. Worktrees count toward their repository.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `claudeAccounts.defaultAccount` | `"default"` | Account id a window starts with. In workspace settings, it pins the workspace. |
| `claudeAccounts.folderAccounts` | `{}` | Folder → account id. Covers every workspace under the folder. Stays on this machine. |
| `claudeAccounts.afterSwitch` | `"ask"` | After switching: `ask`, `newSession`, `reloadWindow` or `nothing`. |
| `claudeAccounts.refreshIntervalMinutes` | `5` | How often usage is fetched. |
| `claudeAccounts.warnAtPercent` | `80` | Status bar turns yellow, and the first warning is shown. |
| `claudeAccounts.errorAtPercent` | `95` | Status bar turns red, and the second warning is shown. |
| `claudeAccounts.notifyNearLimit` | `true` | Show the near-limit notifications. |
| `claudeAccounts.sharedItems` | `projects`, `agents`, `commands`, `skills`, `settings.json`, `CLAUDE.md` | What a new account shares with the default one. Folders are linked; files are copied once. Credentials are never shared. |
| `claudeAccounts.claudePath` | `""` | The `claude` executable for sign-ins. Empty: the one bundled with Claude Code, else `claude` on `PATH`. |

Account ids are shown in `~/.claude-accounts/accounts.json`.

## Commands

All commands are under **Claude Accounts** in the Command Palette:

| Command | What it does |
|---|---|
| Switch Account for This Window | Pick the account for new sessions in this window. Also the status bar item. |
| New Claude Session with Account… | Switch, then open a new Claude Code tab. |
| Add Account, Sign In to Account…, Rename or Recolor Account…, Remove Account… | Manage accounts. |
| Set Default Model for Account… | The model new sessions with the account start with. |
| Set Account for a Folder…, Folder Rules and Pins… | Folder rules and workspace pins. |
| Pin Current Account to This Workspace | Save the account in the workspace settings. |
| Refresh Usage and Activity | Fetch usage and read the session logs now. |
| Open Accounts Folder | Open `~/.claude-accounts`. |

## How it works

Claude Code keeps its sign-in and state in a config folder: `~/.claude`, or the folder in the `CLAUDE_CONFIG_DIR` environment variable. This extension gives each added account its own folder, `~/.claude-accounts/profiles/<id>`, and sets `CLAUDE_CONFIG_DIR` for each window:

- **Claude Code panel and tabs**: the extension starts with VS Code, before Claude Code starts a session, and sets the variable in the window's extension host. Claude Code reads it each time it starts a session.
- **Integrated terminal**: `claude` typed in the terminal uses the window's account too.

The *Default* account is your existing `~/.claude`, unchanged. Added accounts link to its `projects` folder (session history and memory), `agents`, `commands` and `skills`. On Windows these are junctions, which need no admin rights. On Linux they are symlinks.

## Privacy and security

- **Nothing leaves your machine** except requests to `api.anthropic.com`. These are the same requests Claude Code makes for `/usage` and your profile, sent with each account's own sign-in.
- **Sign-ins are only read.** The extension reads each account's access token to fetch usage. When a token has expired, it runs `claude auth status` for that account so that Claude Code renews it. It never writes, copies or sends credentials anywhere else.
- **Files it writes**, all in `~/.claude-accounts`: the account list, each account's folder, and caches for usage, usage history (8 days) and activity totals. The activity cache holds only daily token counts per model and project names, not prompts or code.
- **The usage endpoint is undocumented.** It is what Claude Code itself uses, but Anthropic may change it at any time. If it changes, the panel keeps the last numbers and shows an error. Switching accounts keeps working.

Found a security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## Limitations

- **Open sessions keep their account.** Only new sessions use the account you switch to. Reload the window to move everything in it to the new account.
- **Pre-started sessions.** Claude Code sometimes starts a session in the background before you open it. If a new session still uses the old account, reload the window.
- **Per-account Claude Code state.** User-level MCP servers and onboarding state live in each account's own folder, so they are set up per account.
- **`claudeCode.environmentVariables`.** If that setting sets `CLAUDE_CONFIG_DIR`, it wins over this extension. The extension warns you about it.
- **macOS** is not supported (see [Requirements](#requirements)).

## Uninstall

Uninstall the extension, then delete `~/.claude-accounts` if you don't want to keep the added accounts' sign-ins. Your default `~/.claude` is never changed.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/johanpearson/claude-code-account-switcher/issues). For development setup, tests and the release process, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
