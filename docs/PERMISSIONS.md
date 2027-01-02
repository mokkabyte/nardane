# Permissions

A **role** says what somebody may do, a **profile** which part of the tree they see. Several profiles add up. The server alone decides.

| Role | View | Add | Change | Photos | Export |
|---|---|---|---|---|---|
| Administrator | everything | yes | everything | yes | yes |
| Editor | shared part | yes | shared part | yes | no* |
| Contributor | shared part | yes | own entries and own household | yes | no* |
| Viewer | shared part | no | no (sends suggestions) | only with suggestions | no* |

\* can be switched on in a role of your own (*Users & profiles → Roles*).

**Export** covers GEDCOM, family tree data (.json) and the offline file, always limited to the part the account can see. Only administrators can
include people who are marked as private.

**Profile rule:** starting person (empty = "This is me" of the account) · scope (branch, descendants, ancestors, one person, everything) ·
generations up and down · with partners · hide living people, who then appear as "Living person" without any details.

**Own household:** families in which "This is me" is a partner, with the partner and the children. Dissolving the family, removing the partner
and removing children entered by somebody else is left to administrators. Parents are read-only without the right to edit.

**Photos with suggestions:** every role may attach up to 5 photos to a suggestion. That is not the right to upload: there is a separate way for
images only, and only the sender and administrators see them. Everybody else sees such a photo once an administrator has accepted it.

**Note about hidden people** (per profile, off by default): one person chosen by the administrator then shows "(+ 385 more people)" in the tree, the
family view and the details panel. Everywhere else nothing hints at hidden people; this is the only exception, and somebody has to switch it on.

- **Counted** is everybody you can reach from this person through parents, siblings, partners and children without passing somebody the account can
  see, each person once. If the families are connected a second time in the hidden part, the people behind that link count too, and two profiles
  with notes on different people may then count the same ones twice. The preview in the profile shows the total number of hidden people for comparison
- **Not counted** are people marked as private, along with partners and children only reachable through them, and foster and step children
- **No note** below 5 ("+ 1" would give away a hidden partner or child), if the profile does not show the person, or on a "Living person"
- **Counted again** at most once a day for each account (at midnight UTC), after a change to the profile and after a restart. So nobody can tell exactly when something
  was entered, at most roughly the day. The preview is always up to date, and two relatives may see different numbers on the same day
- **Own changes do not steer the number:** marking the chosen person as private, parents entered by this very account and, in visible families, the kind of relationship
  (birth, foster …) make no difference. Otherwise the change would tell through which family people are reached. An editor can still delete or move links made by others and
  watch the number, so better not switch it on in an editor's profile
- **What the number still tells:** it is exact. Somebody who knows both sides, or compares notes with a relative from the other side, can work out how
  many people neither of them sees. So switch it on for one side only, if you can
- **For "my wife's family"** we suggest: a branch starting from her, with partners, living people not hidden, the note on her husband. Make her the
  start person of the account as well, otherwise her brothers and sisters do not have him on their first screen

## AI access

Off by default (`FT_MCP`). Every key is a user of its own, never an administrator and never somebody's account. Only administrators create keys, and they have to enter their
password again for it. How to set it up: [AI-ACCESS.md](AI-ACCESS.md)

| Level | Living people | Deceased people |
|---|---|---|
| 1 (default) | only as a number, without id and gender | names, events, places, relationships |
| 2 | name, other names, gender, relationships; for the rest only "on record, hidden" | as above |
| 3 | like deceased people | as above |

- **Never, at any level:** people marked as private, notes, sources, picture titles and texts on events (only the hint that they exist), photos, users, export, logs
- Every key can **read**; an administrator adds **suggest** and **change** one by one
- **Change means:** names, gender, events (type, date, place), new people, families, children and places. Never: deleting, emptying, moving, replacing partners or parents,
  making somebody a child of their own descendants, changing existing places, or overwriting or uncovering hidden details of living people. There are suggestions for that
- **Whether somebody is still alive is decided by a human**, at every level. Whatever would turn a person who counts as living into a deceased one only works as a suggestion: a death, but also a birth in 1850, an old wedding or
  an old child. Otherwise members for whom living people are hidden would suddenly see names and notes. People without any dates count as living too. New people bring their dates along in the same call
- **Where it says "on record, hidden"** for a living person (level 2), no new event is possible, whatever its type. The answer would otherwise reveal what is there already
- **Families with only one visible partner** are closed as soon as any family in the tree has a partner marked as private: no events, no second partner, no children, only suggestions. Refusing just that one family
  would give the private person away. Without private partners this does not apply
- **New people** added by an AI have no owner. At level 1, it cannot see a new living person afterwards either

## Contract for the code

- `computeAccess()` in `lib/scope.mjs` works out which people are visible, editable or anonymised, `filterTree()` returns the filtered data. Every
  output of personal data (API, export, media, mail, calendar) uses this filtered data, never `allData()`
- `checkOp()` checks each single change, `finishBatch()` and `assertScopeKept()` the result: nobody can widen their own part by their own changes
- AI access: `view()` works with the access user (`kiUser()` in `lib/ki.mjs`, recognisable by `user.ki`), `kiData()` (without private people) and `kiGrants(level)`. "Living people by
  name only" is `hide_living: 2` → `access.sealed`. The fixed limits are in `kiOnly()`, called by `checkOp()` before everything else. `access.living` records who counts as living, and
  `assertScopeKept()` refuses if somebody is missing afterwards. A refusal may only depend on what the AI can see anyway. `lib/ki.mjs` itself decides nothing about people
- Error messages never reveal whether something hidden exists. They always say "This change is not possible." or 404. AI access adds when somebody would count as
  deceased afterwards, because that already follows from what the AI sees
- The note about hidden people: `hiddenBehind()` counts, `hiddenFor()` in `server.mjs` keeps the number for the day. It is only sent in `GET /api/tree` as
  `perm.hidden = { person id: number }`. Never put it into `filtered()` (the source of exports, offline file, calendar and mail) or `contentTag()`
  (`/api/version` would then report every hidden change). Only the chosen person is stored (`profiles.hint_person_id`)
- The browser hides buttons that would not work. That is a convenience, not protection
