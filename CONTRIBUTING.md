# Contributing

Thanks for helping out. Bug reports and ideas go in [Issues](https://github.com/johanpearson/claude-code-account-switcher/issues). For larger changes, please open an issue first so we can agree on the approach.

## Development setup

Requirements: Node.js 20 or later, VS Code, and the Claude Code extension.

```sh
npm ci
npm run compile     # or: npm run watch
npm test            # compiles, then runs the unit tests
npm run package     # builds the .vsix
```

To try your changes, open the folder in VS Code and press **F5** (**Run Extension**). This opens a second VS Code window with the extension loaded from source.

The tests run with Node's built-in test runner. Each run gets a throwaway home folder, so they never touch your own `~/.claude` or `~/.claude-accounts`. `test/stubs/vscode` stands in for the `vscode` module.

## Project layout

| Path | What it is |
|---|---|
| `src/extension.ts` | Activation, commands, which account a window uses, near-limit warnings |
| `src/accounts.ts` | The account list and each account's config folder |
| `src/usage.ts` | Fetching usage and identity, pace projection |
| `src/cli.ts` | Running `claude` for sign-in and token renewal |
| `src/rules.ts` | Folder rules |
| `src/history.ts` | Usage readings over time, for the chart |
| `src/activity.ts`, `src/activityWorker.ts` | Reading session logs on a worker thread |
| `src/view.ts`, `media/panel.js` | The side panel: HTML from the extension, charts drawn in the webview |
| `src/statusBar.ts` | The status bar item and its tooltip |
| `scripts/render-demo.js` | Renders the panel with sample data, for README screenshots |

## Commit messages and releases

Commits on `main` follow [Conventional Commits](https://www.conventionalcommits.org/). [release-please](https://github.com/googleapis/release-please) reads them to pick the next version and write `CHANGELOG.md`:

- `fix: …` makes a patch release.
- `feat: …` makes a minor release.
- `feat!: …`, or a `BREAKING CHANGE:` footer, makes a major release.
- `docs:`, `test:`, `chore:`, `refactor:` and `ci:` don't make a release on their own.

release-please keeps a release pull request open with the next version and changelog. Merging it tags the release, and a workflow builds the `.vsix` and attaches it to the GitHub release.

## Before you open a pull request

- `npm test` passes.
- New behavior has a test where practical.
- Screenshots in the README use sample data (`node scripts/render-demo.js`), never real accounts.
