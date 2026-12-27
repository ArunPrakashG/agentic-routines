# 0.4.1

## Changed
- The install script's downloads come with Node 26.15.1, up from Node 22. On a Mac this needs macOS 13.5 or newer. The npm package still runs on Node 22.23.4 or newer.
- All dependencies are updated.

## Fixes
- The texts say what a replay does: it runs every step without asking, including one that submits, publishes, pays or deletes. The description an agent reads for a routine now names those steps. This has been the behaviour since 0.3.6; only the words were wrong.
- An agent is told to start a routine only when your request covers those steps, and to ask you first when it does not.
- A test of a draft says which steps it left out.
- In Sources, the button that installs a routine says Install. It said Review, but installed at once.
