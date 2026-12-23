# Domain language

## Cases

**Workflow Definition**
: The published `cw.json` for one config version of a grant. A config version is only recorded once its Workflow Definition builds a usable Workflow whose code is the event's grant: the broker also publishes a definition under its folder name.

**Position**
: Where a case sits in its workflow, written `PHASE:STAGE:STATUS`. Every position a Workflow Definition refers to must be one of its own.

**Current Version**
: The config version a workflow's admin read opens when no version is named: the newest Active one across all majors, even when its workflow file is Failed. A case resolves its workflow differently: to the newest Active version in the requested major whose workflow file is not Failed.

**Dedupe Page**
: A page of a case type, beside its case list, that groups the cases sharing the same `groupBy` values so a caseworker can check them together. Its configuration (scope, grouping, columns, access) comes from the newest Active version in the Current Version's major whose workflow file is not Failed, the same rule a case resolves its workflow by, so a Failed current file leaves the page on the last good version in that major. The cases it groups are every case of the workflow at its scope's phase and stage, whichever config version each case was created under, as a duplicate across versions is still a duplicate. A case is only in scope by its position's codes, so a version that renames that phase or stage leaves earlier cases out. Each group has a group page and, when the page configures `compare`, a Compare page showing the group's cases side by side, one column each, with every configured answer read from each case's full data. When the page also configures `csv`, the group page offers the same comparison as a CSV file. Avoid: duplicates page, application checks (that is one page's title).

## API clients

**API Client**
: A named caller of this service's public API, such as `fg-gas-backend`. It has no record of its own: it is the access tokens that share its name. Avoid: service account, API key.

**Access Token**
: One credential of one API client, stored only as a SHA-256 hash. Its status is derived, never stored: Revoked once revoked, otherwise Expired once a stored expiry has passed, otherwise Active. An API client may hold several Active tokens, so a rotation can overlap.

**Platform Client**
: The API client the grants admin reaches this service through, `fg-gas-backend`. It is managed like any other, except that a request can never revoke the token it is made with.
