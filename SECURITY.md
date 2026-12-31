# Security

Nardane keeps personal data of whole families. Please report anything that endangers them **confidentially**:

1. [Open a private report](https://github.com/mokkabyte/nardane/security/advisories/new) (needs a GitHub account). Only the maintainers and you can read it
2. If the link does not work: project page, **Security and quality**, **Report a vulnerability**. Please do not open an issue, those are public
3. Describe what you did and what happened, best with the demo (`FT_DEMO=1`). Please never include real family data

Please do not try things out on installations that are not yours, and give us time for a fix before you publish anything. This is a spare-time
project: we try to answer within a week. Fixes appear as a new version; the [CHANGELOG](CHANGELOG.md) names those that concern security, and
you if you like.

Only the latest version receives fixes.

## What we are most interested in

- Seeing or changing something that the role or profile of an account does not allow, also by guessing from error messages
- Getting in without an account, or taking over somebody else's
- Running scripts through names, notes, files or imported data
- Reading the offline file without its password, or making it contact a server

Known and intended: whoever runs the server can read all data. Administrators see everything. A person with an offline file can try passwords
as often as they like.
