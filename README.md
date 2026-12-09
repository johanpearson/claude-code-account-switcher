# Account Switcher for Claude Code

[![CI](https://github.com/johanpearson/claude-code-account-switcher/actions/workflows/ci.yml/badge.svg)](https://github.com/johanpearson/claude-code-account-switcher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/johanpearson/claude-code-account-switcher)](https://github.com/johanpearson/claude-code-account-switcher/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Use several Claude Code accounts in VS Code, such as a personal Pro plan and a work Team seat, and see how much of each account's limits is left.

> **Unofficial.** Not made or supported by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

<img src="docs/images/panel.png" alt="The accounts panel: this window's account with session and weekly usage, the other accounts, a weekly usage chart, daily activity by model and top projects" width="384">

<sub>Screenshot with sample data.</sub>

## Features

- **An account per window or folder.** A work window and a personal window run side by side. Workspaces under `~/repos/work` can always open with your Team account.
- **Usage for every account.** Session (5-hour) and weekly limits with reset times, in a side panel and the status bar.
- **Pace and warnings.** "On pace for ~62% at reset". A notification near a limit offers the account with the most room left.
- **Charts.** This week's usage, tokens per day by model, and your busiest projects.
- **Shared history.** All accounts share session history, memory, agents and skills.

## Requirements

- VS Code 1.94 or later with the [Claude Code extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code)
- Windows or Linux. macOS is not supported.

## Install

1. Download the `.vsix` file from the [latest release](https://github.com/johanpearson/claude-code-account-switcher/releases/latest).
2. In VS Code, open the **Extensions** view, click **⋯**, choose **Install from VSIX…**, and select the file.

## Get started

1. Open **Claude Accounts** in the activity bar. Your current Claude Code sign-in is the *Default* account. To rename it, click **⋯** on its card.
2. Click the **Add account** icon at the top of the view and give the account a name, such as *Work*.
3. Choose **Sign in** and sign in through your browser.
   If the browser is already logged in to the other account, open the sign-in link in a private window.
4. Click **Use** next to an account. New Claude sessions in this window now use it.

**One email, several organizations?** If your login belongs to both a personal plan and a company Team, add a second account with the same email and pick the other organization on the sign-in page.

**An account per folder:** click the **Via** line on the account card and choose **Set account for a folder**.

## Privacy

- The extension only talks to `api.anthropic.com`, to fetch usage with each account's own sign-in, as Claude Code's `/usage` does.
- It reads sign-ins but never copies or sends them anywhere else.
- Its files are in `~/.claude-accounts`. Your default `~/.claude` folder isn't changed.

Usage comes from an endpoint Anthropic hasn't documented. If it changes, the usage numbers may stop updating, but switching accounts keeps working.

## Limitations

- Sessions that are already open keep their account. Reload the window to move everything to the new account.
- macOS isn't supported, because Claude Code keeps its sign-in in the Keychain there.

## More

- [Reference](docs/reference.md): settings, commands, and how the extension works
- [Report a bug or suggest an idea](https://github.com/johanpearson/claude-code-account-switcher/issues)
- [Security policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)
