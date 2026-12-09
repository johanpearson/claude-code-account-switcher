# Security

This extension reads Claude Code sign-in tokens to fetch usage, so security reports matter.

## Reporting a problem

Please **don't open a public issue**. Report it privately through [GitHub security advisories](https://github.com/johanpearson/claude-code-account-switcher/security/advisories/new). Include what you found, how to reproduce it, and which version you used.

You'll get a reply within a week. Fixes are released as soon as they're ready, and you'll be credited unless you'd rather not be.

## Supported versions

Only the latest release gets security fixes.

## What the extension does with credentials

- It reads each account's access token from that account's config folder, only to call `api.anthropic.com` for usage and profile information.
- It never writes, copies or sends credentials anywhere else. Expired tokens are renewed by Claude Code itself (`claude auth status`).
- New accounts never share the `.credentials.json` file with other accounts.
