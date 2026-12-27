# Agentic Routines

A cache for your agent's browser work. Repeat tasks replay as one tool call, with no model.

```
curl -fsSL https://agenticroutines.arunprakashg.com/install | sh
```

That one command connects every browser and agent it finds (30 MCP clients, including Claude Code, Codex, VS Code with Copilot, OpenCode, Cursor, Windsurf, Gemini CLI and Zed; Chrome, Edge, Brave, Vivaldi, Firefox). Then install the extension and open its panel.

```
agentic-routines doctor
```

Says what is connected and what is not.

## The directory

Your agent can look for a routine someone else already published, and send yours for review.

- `routines_search` finds routines by words or by the site you are on.
- `routine_install` saves one to your machine under its owner's name. It does not ask again, so read the routine's page first.
- `routine_publish` sends a routine for review, without asking again. Nothing is listed until a person approves it. Needs a signed-in account.
- `routine_submissions` shows where what you sent stands. It only reads: withdrawing is yours to do in the side panel.

## Other sources

Routines can also come from a GitHub repository or a folder on your computer. A routine is one `.md` file in a `routines` folder; `agentic-routines export <routine>` prints one.

```
agentic-routines sources                                  # list
agentic-routines sources add github.com/owner/repository
agentic-routines sources off github.com/owner/repository  # also: on, remove
```

- `routines_search` also looks in the sources you added, and marks those results as not reviewed.
- `routine_install_from_git` installs one from a source you added, pinned to the commit it read, without asking again. An agent cannot add a source.
- The routine is checked again on this machine (every step on its own site, known actions, no secrets) and refused if it fails. A later commit is never applied by itself.
- The block list from the directory is read at least daily. Routines already installed from a blocked repository or publisher turn themselves off, with a note, and stay off.

https://github.com/ArunPrakashG/agentic-routines
