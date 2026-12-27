# 0.4.0

## New
- Your agent can show you how to do something yourself. The new `guide` tool dims the page around one thing at a time, with a card beside it that says what to do there. You click and type as usual, and it follows you to the next page. The agent hears whether you reached the end or stopped, not what you typed.

## Fixes
- On Linux, a page that opens an empty tab first and sends it on afterwards, as Instagram does for outside links, no longer brings the browser to the front. A page that fills the empty tab itself still can, and so can a small sign-in window.
- Messages and setup texts name the installed `agentic-routines` command instead of an npm package that is not published.

## Security
- The install script's downloads come with Node 22.24.0.

## Good to know
- A replay runs every step, including the ones that publish, pay or delete. That has been so since 0.3.6, but some texts, such as the description an agent reads for a routine, still say it pauses first.
