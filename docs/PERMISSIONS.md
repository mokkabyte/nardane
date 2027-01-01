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

## Contract for the code

- `computeAccess()` in `lib/scope.mjs` works out which people are visible, editable or anonymised, `filterTree()` returns the filtered data. Every
  output of personal data (API, export, media, mail, calendar) uses this filtered data, never `allData()`
- `checkOp()` checks each single change, `finishBatch()` and `assertScopeKept()` the result: nobody can widen their own part by their own changes
- Error messages never reveal whether something hidden exists. They always say "This change is not possible." or 404
- The note about hidden people: `hiddenBehind()` counts, `hiddenFor()` in `server.mjs` keeps the number for the day. It is only sent in `GET /api/tree` as
  `perm.hidden = { person id: number }`. Never put it into `filtered()` (the source of exports, offline file, calendar and mail) or `contentTag()`
  (`/api/version` would then report every hidden change). Only the chosen person is stored (`profiles.hint_person_id`)
- The browser hides buttons that would not work. That is a convenience, not protection
