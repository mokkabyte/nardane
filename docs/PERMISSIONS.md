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

## Contract for the code

- `computeAccess()` in `lib/scope.mjs` works out which people are visible, editable or anonymised, `filterTree()` returns the filtered data. Every
  output of personal data (API, export, media, mail, calendar) uses this filtered data, never `allData()`
- `checkOp()` checks each single change, `finishBatch()` and `assertScopeKept()` the result: nobody can widen their own part by their own changes
- Error messages never reveal whether something hidden exists. They always say "This change is not possible." or 404
- The browser hides buttons that would not work. That is a convenience, not protection
