# AI access

Nardane can let an AI program look things up in the family tree, send suggestions or, if you allow it, make changes. The program connects over the
[Model Context Protocol](https://modelcontextprotocol.io) (MCP), a standard that many programs understand. Nardane itself contains no AI and sends nothing anywhere on its own:
the program comes to Nardane, not the other way round.

AI access is **off** until `FT_MCP` is set to `1` or `http` on the server. After that, an administrator creates a key for each program in the app. A key is asleep until you switch it on for 24 hours or 7 days.

## First decide: where does the model run?

Whatever the AI program looks up is usually also sent to the language model behind it.

- **On your own computer (recommended).** A small open model in a program such as LM Studio or Open WebUI. Names, dates and questions stay on your computer if the program uses only the local model and sends no data to outside services. Small models make more mistakes and need precise questions; for
  looking somebody up that is usually enough. Choose one that is made for using tools: in our test, a tiny model (0.6 billion parameters) managed the search but then failed to open the person it had found
- **A service on the internet.** Everything the model reads goes to the provider: to another company, often in another country, and depending on the contract it may be stored or used for training.
  Your relatives may not have agreed to that. Leave living people hidden (level 1, the default), check the provider's settings for storage and training, and never connect a workspace
  that belongs to your employer

An AI can be wrong, and it can be misled: a name or place in the tree may contain text entered by someone else, and such a text can contain instructions for the AI. Nardane shortens names, removes invisible
characters and leaves out internet addresses, but these measures cannot reliably stop an AI from following instructions hidden in such text. So connect Nardane in a chat or a program where the AI has **no other tools** such as files, a browser, email or a command
line, read every change before you confirm it, and prefer *suggest* to *change* when in doubt.

## Switch it on

**1. On the server**, set `FT_MCP` and recreate the container ([Settings](../README.md#settings)):

| Value | Who can connect | When to use it |
|---|---|---|
| `FT_MCP=1` | only over HTTPS through the reverse proxy entered in `FT_TRUST_PROXY`; without Docker also programs on the same computer | whenever you have HTTPS |
| `FT_MCP=http` | also unencrypted from your own network | only without HTTPS, in a home network you trust: the key and the answers travel unencrypted and can be intercepted |
| empty | nobody | the default. `/mcp` answers 404, as if it did not exist |

Enter only the address of the proxy itself in `FT_TRUST_PROXY` if you can. Any device at a trusted address can claim that a request came from another device and over HTTPS.

**2. In the app**, as an administrator, open *AI access* and create a key. You choose:

- **What the program may do.** Looking things up is always included. *Send suggestions* and *Make changes* are extra
- **What it sees of living people:** only how many there are (default), names and relationships, or dates and places too. [Permissions](PERMISSIONS.md#ai-access) has the details
- **From where.** Left empty, only devices in your own network. If the program runs on a server on the internet, enter its address

The key (`nrd_…`) is shown once. Enter it in your program together with the address, which ends in `/mcp`.

**3. Switch the key on** for as long as you need it. *All off now* stops every key at once, *Revoke* ends one for good.

## Settings for individual programs

Any program that supports MCP over *Streamable HTTP* and lets you set a custom HTTP header should work. The header is `Authorization: Bearer nrd_…`. No sign-in window (OAuth) is needed.

### LM Studio

From version 0.3.17. Open the *Program* tab on the right, then *Install → Edit mcp.json*, and enter the text the app offers after creating a key (*Ready-made text for programs with an mcp.json file*):

```json
{
  "mcpServers": {
    "nardane": {
      "url": "https://tree.example.org/mcp",
      "headers": { "Authorization": "Bearer nrd_…" }
    }
  }
}
```

If there are other servers in the file already, add only the part starting with `"nardane"`. LM Studio asks before each call and can remember the answer for a tool. Do not choose *always allow* for `aendern` (change).

### Open WebUI

An administrator of Open WebUI opens *Settings → Integrations* (admin area), then under *Tools* *+ → MCP*:

| Field | Value |
|---|---|
| Type | MCP (Streamable HTTP) |
| URL | `https://tree.example.org/mcp` |
| Auth | *Bearer*, and the key `nrd_…` as *Key* |
| ID | `nardane` |

*Verify Connection* only succeeds while the key is switched on. Use *Access* to decide who in Open WebUI may use the connection: everyone with access gets the rights of the key, regardless of their own account in Nardane.
Then switch the tools on in the chat with *+ → Tools*. Connections that run in the browser instead of the Open WebUI server do not work: Nardane turns requests from web pages away.

If both run in Docker on the same machine, use the HTTPS address as well. A direct address such as `http://nardane:5195/mcp` needs `FT_MCP=http`, and it is refused if `FT_TRUST_PROXY` covers the whole Docker network
(`172.16.0.0/12`), because the request then looks like one from your proxy.

### opencode

In `opencode.json`. The key stays out of the file and comes from an environment variable:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "nardane": {
      "type": "remote",
      "url": "https://tree.example.org/mcp",
      "oauth": false,
      "headers": { "Authorization": "Bearer {env:FAMILY_TREE_KEY}" }
    }
  },
  "agent": {
    "tree": {
      "mode": "primary",
      "prompt": "You answer questions about a family tree. First use person_suchen with a name, then person_lesen with the id from the result.",
      "tools": { "*": false, "nardane_*": true }
    }
  }
}
```

`opencode mcp list` must say *connected*. The agent `tree` can use nothing but the family tree, which matters here because opencode can otherwise run commands.

### How sure are we?

| Program | Checked |
|---|---|
| opencode 1.19.6 | connected, and a small local model looked up a person of the invented demo family |
| Open WebUI 0.14.3 | its own connection code listed the tools, searched and showed an error; the steps in the interface are from its documentation |
| LM Studio | not tried, written from its documentation |

Something is different on your screen? Please tell us.

## The five tools

The names are German, the explanations the program receives are in the language of the administrator who created the key.

| Tool | Does |
|---|---|
| `stand` | says what the key may do, until when, and what is left for today |
| `person_suchen` | searches by name: at least 3 letters, at most 5 results, nothing at all if more than 10 people match |
| `person_lesen` | shows one person with names, events, places, parents, partners and children |
| `vorschlagen` | sends a suggestion to the administrators, like a relative would |
| `aendern` | changes up to 20 details at once. The first call only returns a preview with a code, the second one saves |

There is no tool for deleting, merging, photos, notes, sources, users, settings, exports or backups, and no list of everybody.

Some changes only work as a suggestion that you accept in the app:

- **A death, or a date so old that a person who counts as living would count as deceased.** Whether somebody is still alive is decided by a human. People without any dates count as living too, so the first old date of a
  great-grandfather needs your approval as well. After that, the AI can carry on. New people bring their dates along in the same call
- New events for living people with hidden details (level 2), and families with only one visible partner if the tree contains partners marked as private

[Permissions](PERMISSIONS.md#ai-access) explains why.

Within 24 hours, a key can look at 200 different people, search 200 times, make 100 changes and send 10 suggestions. Every person it gets to see counts, also as a search result or a relative. 30 requests a minute are possible.

## Keeping an eye on it

- *Changes → Access log* shows every request: time, key, tool, number of people, address. Names and search words are not stored. Entries disappear after 90 days
- *Changes* marks everything that came from an AI, with the reason it gave. One call is one entry and can be undone
  as a whole, as long as nobody has changed the same people, events or families afterwards. Otherwise undo the later change first
- *Suggestions* marks them too
- If email is set up, all administrators get a message when a key is switched on

The app asks for your password again when you create, change or switch on a key.

## It does not work

Ask the server directly, without any AI program:

```sh
curl -s https://tree.example.org/mcp -H 'Authorization: Bearer nrd_…' -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"stand","arguments":{}}}'
```

| Answer | Reason |
|---|---|
| 404 | `FT_MCP` is not set, or the container still runs with the old settings |
| the program asks you to sign in, or mentions OAuth or "registration" | it did not send the key, or the reverse proxy does not pass on the `Authorization` header. Nardane has no sign-in for programs, only the key |
| 401 | the key is missing, wrong or revoked, or the reverse proxy does not pass on the `Authorization` header. Keys also become invalid when the account of the administrator who made them is deleted or a backup is restored |
| 403, asleep | switch the key on |
| 403, address not allowed | the message names the address Nardane sees. Enter it in the key, or connect from your own network |
| 403, only over HTTPS | the address starts with `http:`, or the proxy does not send `X-Forwarded-Proto` |
| 403, proxy | the proxy is missing in `FT_TRUST_PROXY`, or it does not send `X-Forwarded-For`, or that header and `X-Real-IP` name different visitors (the proxy must add the visitor's address itself, not pass on what the visitor sends) |
| 403, from within a browser | the program connects from a web page. Choose the connection made by its server |
| 429 | too many requests or wrong keys. Wait for the number of seconds in the message |
