# fg-cw-backend

## Running with other services

There are two ways to run fg-cw-backend locally:

- **On its own:** `docker compose up --build --watch` in this repo. It uses this
  repo's `compose.yml`, which runs its own MongoDB, floci and Entra stub, and the integration tests
  use the same file. See [Docker](#docker).
- **With the rest of Farming Grants:** check out [fg-grants-core](https://github.com/DEFRA/fg-grants-core) alongside this repo and
  run `npm run stack cw` there (add `grants-ui`, `agreements` and so on as
  needed). fg-grants-core runs the shared infrastructure and wires the services
  together.

Both ways use this repo's `compose/compose.cw-backend.yml`, so:

- Container env goes in the `environment:` block of `compose/compose.cw-backend.yml`.
  `.env` is for running node on your machine, so values that differ inside a
  container, such as `MONGO_URI` and other services' hostnames, are set there.
- Values that only make sense in the full stack, such as other services' URLs
  and tokens, stay in fg-grants-core's `compose/compose.override.yml`.
- New queues and topics go in `compose/floci/start.d/10-setup-resources.sh`.
  fg-grants-core mounts that script into its own floci, alongside other repos'
  scripts, so a queue or topic that another repo also creates must keep the
  same attributes.
- Keep the infrastructure versions in `compose.yml` the same as
  fg-grants-core's. `npm run stack` there warns when they differ.

## Documentation

- [External Services Configuration](./docs/EXTERNAL_SERVICES.md) - How to configure and call external APIs
- [Workflow Components](./docs/WORKFLOW_COMPONENTS.md) - Workflow component reference

## Synthetic customer examples

Tests, fixtures and example publishing payloads must use invented customer data.
The numeric identifiers beginning with `900000`, `910000` or `990000` and the
`ZZ99` postcodes are local examples, not reserved or assigned customer identifiers
or addresses. Check for collisions before adding an identifier and keep related
fixtures, assertions and references consistent across services.

Use `example.test` for customer email addresses and Ofcom drama ranges for phone
numbers, such as `020 7946 0900` or `07700 900000`. Keep clearly synthetic contract
placeholders such as `SBI001`, `CUST0001` and `FIRM0001` distinct from realistic
customer examples; preserve shared Pact provider states and routes when editing
fixture data. Never copy live customer details into tests or example scripts.

## Coding standards

### System architecture

The code is well organised in to layers of:

Input adaptors (can reference use-cases)

- Subscribers
- Router

Domain classes

- Domain models (retrieved/persisted by repositories)
- Use cases (Can reference repositories and manipulate domain models)

Output adaptors (referenced by use cases)

- Repositories (retrieve/persist domain models)

Shared modules, referenced by any layer

- `src/common/` - infrastructure with no opinion about the business: the
  logger, the Mongo client, the messaging clients, the paginator, and the
  bucket engine (`buckets/`, see [Buckets](#buckets))
- `src/events/` - the shared event domain: what an inbox/outbox event IS and
  means. Which event types this service sends and receives (`event-types.js`,
  declared by each context beside its event class), the event type and refs a
  writer stamps on a row at insert (`stamps.js`), which rows are audit records
  (`event-audit.js`), the statuses they move through
  (`event-status-values.js`), what a detail view of one contains
  (`event-detail.js`), what redriving one means (`event-redrive.js`), what
  purging one means (`event-purge.js`), what editing one's payload means
  (`event-edit.js`, with `payload-changes.js` saying where an edit landed,
  `payload-revision.js` which payload an editor saw and `plain-json.js` whether
  a payload survives a JSON round trip), how long a
  terminal one is kept (`event-retention.js`), what has happened to one
  (`event-history.js`), and whether retrying it could ever work (`retryable.js`)

`src/events/` lived in `src/common/` and did not belong there: `common` is
infrastructure, and these files are nothing but opinion about one part of the
business. Both the case pollers and the actuator surface depend on them, which
is what makes them shared rather than either module's own.

The rule that keeps it honest: **`src/events/` may import `src/common/` and
nothing else.** A domain module that reached into a context would tie every
other context to that one, which is the coupling moving it out of `common` was
meant to end. Every module may enter it; it enters no module.

`src/cases/events/` - the per-context folder holding published event shapes -
is a different thing that shares a word: one context's outbound vocabulary,
rather than the shared meaning of the stores themselves.

All code should honour these rules and they are enforced by ESLint (see eslint.config.js zones section)

### Code structure

We cannot use TypeScript due to RPA coding standards, but we can (and should) type our code when it makes sense for
robustness via Node JS type stripping. See /docs/ADR/0002_use_js_with_node_type_stripping.md for more details.

## AWS

The SNS and SQS commands are listed under [Local stack](#local-stack). They also
work against AWS DEV: use `aws` instead of `awslocal`, account `332499610595`
instead of `000000000000`, and queue URLs of the form
`https://sqs.eu-west-2.amazonaws.com/332499610595/<queue>`.

## Local stack

### Useful commands

Docker compose uses [floci](https://floci.io) to replicate the aws environment.
Here are some useful commands for interacting with it. The image ships `awslocal`,
so these run inside the container: `docker compose exec floci <command>`.

#### List the topics

`awslocal sns list-topics`

#### Get a topics attributes

```bash
awslocal sns get-topic-attributes --topic-arn arn:aws:sns:eu-west-2:000000000000:grant_application_created
```

#### Get a queue attributes

```
awslocal sqs get-queue-attributes \
  --queue-url http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case --attribute-names All
```

```
awslocal sqs get-queue-attributes \
  --queue-url http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case-deadletter --attribute-names All
```

#### Send message to the grant_application_created topic

```
awslocal sns publish \
  --topic-arn "arn:aws:sns:eu-west-2:000000000000:grant_application_created" \
  --message '{"clientRef": "APPLICATION-REF-2",
  "code": "frps-private-beta",
  "createdAt": "2025-03-27T10:34:52.000Z",
  "submittedAt": "2025-03-28T11:30:52.000Z",
  "identifiers": {
    "sbi": "SBI001",
    "frn": "FIRM0001",
    "crn": "CUST0001",
    "defraId": "DEFRA0001"
  },
  "answers": {
    "scheme": "SFI",
    "year": 2025,
    "hasCheckedLandIsUpToDate": true,
    "actionApplications": [
      {
        "parcelId": "0118",
        "sheetId": "AA0109",
        "code": "CSAM1",
        "appliedFor": {
          "unit": "ha",
          "quantity": 20.23
        }
      }
    ]
  }
}'
```

#### Publish a Config Broker config version

The body is the release manifest and the rest travels as message attributes,
as the Config Broker sends it. `path` is the bucket the files are in: CW reads
its selected definition from that bucket and nowhere else. A message without
the bucket attribute is dead-lettered. The event lands in the inbox as
`config-version.updated` and the version is only recorded once its selected
definition has been fetched and checked.

In non-production environments, `CONFIGURATION_VARIANT=next` prefers
`cw/cw.next.json`, falling back to `cw/cw.json` when the variant is absent from
the release manifest. A selected file that fails fetching or validation does
not trigger fallback. Production always selects
`cw/cw.json`. If the manifest has no selected definition, CW logs a warning and
completes the inbox message without fetching or recording a version. If the
selected definition's code is not the event's grant, CW logs a warning and
completes the inbox message without recording a version. Errors loading or
validating a declared definition retain their existing handling.

```
awslocal sns publish \
  --topic-arn "arn:aws:sns:eu-west-2:000000000000:gfr__sns___config_update" \
  --message '["pigs-might-fly/1.0.0/cw/cw.json"]' \
  --message-attributes '{
    "grant": {"DataType": "String", "StringValue": "pigs-might-fly"},
    "version": {"DataType": "String", "StringValue": "1.0.0"},
    "status": {"DataType": "String", "StringValue": "active"},
    "path": {"DataType": "String", "StringValue": "config-broker-local"}
  }'
```

#### Check the message has arrived in the queue

```
awslocal sqs receive-message \
--queue-url "http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case"
```

```
awslocal sqs receive-message \
--queue-url "http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case-deadletter"
```

#### Delete a message from the queue

```
awslocal sqs delete-message \
--queue-url http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case --receipt-handle <receipt-handle>
```

#### Purge the queue

```
awslocal sqs purge-queue \
--queue-url http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case
```

#### Test the dead letter queue

Send a message in and try to receive the message four times like so

```
awslocal sqs receive-message --visibility-timeout 0 --queue-url http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case
awslocal sqs receive-message --visibility-timeout 0 --queue-url http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case
awslocal sqs receive-message --visibility-timeout 0 --queue-url http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case
awslocal sqs receive-message --visibility-timeout 0 --queue-url http://sqs.eu-west-2.127.0.0.1:4566/000000000000/create_new_case
```

#### SQS Retry Mechanism

The application implements an automatic retry mechanism for failed SQS message processing:

1. When a message fails to process, it will be retried based on the `maxRetries` configuration (default: 3)
2. Each retry attempt uses exponential backoff (30s, 60s, 120s, etc.)
3. After all retry attempts are exhausted, the message is moved to the Dead Letter Queue (DLQ)
4. The retry count is tracked using SQS's built-in `ApproximateReceiveCount` attribute

To configure the maximum number of retries, set the `SQS_MAX_RETRIES` environment variable or update the default in `src/config.js`.

#### Move the DLQ messages back into the recovery queue

```
awslocal sqs start-message-move-task \
  --source-arn arn:aws:sqs:eu-west-2:000000000000:create_new_case-deadletter \
  --destination-arn arn:aws:sqs:eu-west-2:000000000000:create_new_case-recovery
```

## Requirements

### Node.js

Please install [Node.js](http://nodejs.org/) `>= v26` and [npm](https://nodejs.org/) `>= v11`. You will find it
easier to use the Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd fg-cw-backend
nvm use
```

## Local development

**It's recommended if running with other services to use [fg-grants-core](https://github.com/DEFRA/fg-grants-core)**

### Setup

Install application dependencies:

```bash
npm install
```

### Development

To run the application in `development` mode run:

```bash
docker compose up --watch --build
```

### Testing

To test the application run:

```bash
npm run test
```

or (with coverage)

```bash
npm run coverage
```

To run integration tests:

```bash
npm run test:integration
```

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json).
To view them in your command line run:

```bash
npm run
```

#### Publish SQS messages

Create a new case:

```bash
npm run publish:case:new
```

### Update dependencies

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

## API endpoints

The endpoint reference is the Swagger UI at `/documentation`, generated from
the route definitions.

## Two API surfaces

This service answers to two different callers, and which one an endpoint is for
decides how it is authenticated:

| Surface        | Called by                          | Strategy     | Credential                                    |
| :------------- | :--------------------------------- | :----------- | :-------------------------------------------- |
| **BFF**        | fg-cw-frontend                     | `entra`      | An Entra ID user token, verified against JWKS |
| **Public API** | Other backends, e.g fg-gas-backend | `public-api` | A service access token (see below)            |

The BFF surface is everything that existed before, and follows
[ADR-001](./docs/ADR/0001_use_backend_for_frontend_style.md): endpoints shaped
for a particular CW-FE view, free to change as that view changes. The public API
is the opposite - a contract other backends depend on. `/actuators/*` is the
service management subset of it.

`entra` stays the server default, so a route is on the BFF surface unless it
says otherwise, and no existing endpoint can start accepting a service token by
accident.

### Adding a public API endpoint

Declare the surface on the route itself:

```javascript
export const findQueueStatsRoute = {
  method: "GET",
  path: "/actuators/queue-stats",
  options: {
    auth: "public-api",
    tags: ["api", "public-api"],
    plugins: { "hapi-swagger": { security: [{ serviceToken: [] }] } },
  },
  // ...
};
```

`auth` puts the route on the service-token strategy, the `public-api` tag
separates it from the BFF surface in the docs, and the security block names the
credential in Swagger. The names are string literals because the ESLint layering
zones stop a file under `routes/` importing from `src/server/`.

Forgetting `auth` leaves the route on `entra`: a service caller gets a 401, but
the route is quietly exposed to the BFF surface - every logged-in CW user -
instead. The actuators module test guards against exactly that by asserting
every `/actuators/*` route sits on the `public-api` strategy.

Every `/actuators/*` route answers fg-gas-backend alone. The actuators plugin
applies `requireCaseReader` to all of its routes, so a new actuator needs no
guard of its own, and any other client gets a 403. The user roles route is the
only public API endpoint open to any client.

### Buckets

A bucket is one list the grants admin can show: one collection, with
the facts a filter or grouping may name, the
ref kinds a search may name, a time field and its index lines. A fact may lead
every index key (`lead`). The event boxes keep one index line per filter shape
(none, status, type, type and status), so each list reads exactly on its own
index; audit rows are listed with the rest. A bucket may also read by `links`,
ref kinds no search offers: the inbox and outbox read a case's Events tab by
`case:<workflowCode>:<caseRef>`, since two workflows may hold the same case
reference, and the inbox reads a workflow's config version events by
`config:<grantCode>@<version>`, one link per version, kept apart from a code or
version that differs only in case. A fact may be `within` another when its
values mean something only for one value of that other fact, as `cw.cases`'
version is within its workflow, and then needs an index line of the two. A
bucket is declared once, with `defineBucket`, in `src/cases/buckets/`, and
registered with `registerBucket` in `cases/index.js` once the migrations have
run:

| Bucket         | Declared in                         | Lists                          |
| :------------- | :---------------------------------- | :----------------------------- |
| `cw.outbox`    | `cases/buckets/outbox.bucket.js`    | every outbox row               |
| `cw.inbox`     | `cases/buckets/inbox.bucket.js`     | every inbox row                |
| `cw.cases`     | `cases/buckets/cases.bucket.js`     | every case, by platform fields |
| `cw.workflows` | `cases/buckets/workflows.bucket.js` | every config version           |

`src/common/buckets/` is the engine, the same code as fg-gas-backend's: it
turns any query into one read on one declared index, and every read is exact,
bounded by a scan budget, or refused, and says which. Three routes serve every
bucket to fg-gas-backend, and only that client: `GET /actuators/buckets` (the
catalogue), `POST /actuators/buckets/{bucketId}/query` and
`POST /actuators/buckets/{bucketId}/summaries/{summaryId}` (a ranked count a
bucket declares, such as an event list's top errors). A query takes the
operator in two headers, `x-actor` (display name) and `x-actor-id` (Entra
object id). A query may also say in `x-read-time-left-ms` (at most 10,000)
how long its caller has left, and then reads for no longer than that, nor than
the actuator's own time limit. A read of an `audited` bucket is audited as
`QUERY_BUCKET` before any data is returned. A new list is a new declaration and
an index migration, and needs no route.

Once the server has started, every registered bucket is checked against the
database: each index line it declares must exist as a plain index, and a
closed fact that leads a line may hold only the values it declares, of the
declared type. Each gap is logged as an error; none stops the service. A closed
fact that leads no usable index is logged as not checked rather than read,
since that read would scan the whole collection.

A dead letter always holds an `errorKey`: its last error's key, or
`No error recorded` when it died without one, so Top errors and the Error
filter can ask for exactly those rows. A redrive drops `No error recorded`
and keeps any other key, with the `lastError` it came from.

`GET /actuators/dead-letters?from=&to=` counts the dead letters of every bucket
that declares `bins` of them (`cw.outbox`, `cw.inbox`) in two-hour bins from
`from`, by when each event was created, with the list each count opens. A
bucket's `bins` must be read exactly by one of its index lines, or it does not
start. Each bucket is one aggregation on its `status` index line, audit events counted as the list
counts them. The aggregation reads every match in the window; the cap
limits only the count each bin shows, which says when it is over (`capped`).
Bounding the read itself would take one capped count per bin, twelve reads
instead of one, so the read is bounded by the actuator's time limit instead.
A window may be up to a week long; one of no length is one bin. It takes the same operator
headers and is not audited: it releases counts only. fg-gas-backend reads it for
the admin's Overview.

### Explore

fg-gas-backend runs Explore's whole engine and defines everything about it,
Caseworking's sources included: it plans and evaluates every query, and asks
this service only to run single, checked reads of its own records
([`docs/explore-query-contract.md` in fg-gas-backend](https://github.com/DEFRA/fg-gas-backend/blob/main/docs/explore-query-contract.md),
protocol 1). Caseworking keeps no copy of the engine and describes nothing
to it. It keeps only its allow list, `src/actuators/explore/collections.js`:
the collections Explore may read and the index keys a read may hint on each.

| Collection        | Read                                         |
| ----------------- | -------------------------------------------- |
| `cases`           | through an index                             |
| `outbox`, `inbox` | through an index                             |
| `config_versions` | without a hint (`scan`), or through an index |
| `workflows`       | without a hint (`scan`), or by `_id`         |

Every listed index is one a migration builds from a bucket;
`collections.test.js` checks each key is well formed and is exactly what
that bucket's migration builds, so a bucket index changed without the list
fails there. Nothing is checked at start-up. `{ _id: 1 }` is always allowed
besides. `src/actuators/explore/query-check.js` holds how a hint and a sort
compare with those keys. Every stored field of every record in these
collections may be read.

Explore only ever reads: its code is handed a collection only through
`src/common/read-only.js`, which has only a collection's reads, takes only
their read options and refuses a pipeline with a write stage.
`src/actuators/explore/read-only.test.js` checks the view's methods and
scans the code statically: every file under `src` whose path names explore,
the view, and the `src/common/buckets/` files pinned with fg-gas-backend. It
fails on a driver write method named as a property, a string or a
destructured name, and on a write stage. Outside the view and the buckets
files it also fails on `db.collection`, a dynamic import, an import of
`mongo-client.js`, of `mongodb` beyond its BSON types or of the buckets
engine beyond its pure helpers, and `readStoredValues` called without the
view; and on an Explore file importing a module that reaches Mongo, the
audit aside.

`src/common/stored-document.js` reads a record as stored, its own bytes and
its stored size, through the same read-only view. The cases repository reads
a case's whole document for `include=document` with it, and the clients'
access-token repository each token's row, its hash masked by Mongo.
`src/clients/models/masked-hash.js` checks a row's bytes with
`src/common/raw-bson/bson-bytes.js`, so no whole hash leaves this service;
the mask and that check stay the clients module's. `src/common/raw-bson/`
also holds `document-start.js`, which cuts a record to its preview; both
files, and their tests, are fg-gas-backend's files at the same paths,
whose output is part of the contract, and
`src/common/raw-bson/SHARED.sha256` pins them to that copy
(`npm run shared:hash`). The `src/common/buckets/` files Caseworking's list
pages share with fg-gas-backend are pinned to its copy by
`src/common/buckets/SHARED.sha256` (`npm run shared:hash`). One route serves fg-gas-backend, and only that client:

- `POST /actuators/explore/query` - one MongoDB read GAS's engine plans
  (`find`, `countDocuments`, `estimatedDocumentCount` or `aggregate`), checked
  and run as [`docs/explore-query-contract.md` in fg-gas-backend](https://github.com/DEFRA/fg-gas-backend/blob/main/docs/explore-query-contract.md)
  says: `x-explore-protocol: 1` (else `PROTOCOL`), a listed collection
  (`COLLECTION`), a listed index or `{ _id: 1 }` as its hint, absent only on
  a `scan` collection, which alone may be counted with
  `estimatedDocumentCount` (`HINT`), a sort only of the hint's last keys, all
  in the index's directions or all reversed (`SORT`), a limit of 1 to 20,001
  and a skip of at most 4,999 (`LIMITS`), and every `$` key at every depth on
  the allowlist for its place (`src/actuators/explore/allowlist.js`), with
  `$group` only as a pipeline's one stage, `{ _id: "$<path>" }`, and no
  pattern, code or `$$` variable but `$$ROOT` (`OPERATOR`); anything else
  malformed is `INVALID`. A refusal is `400 EXPLORE_QUERY_REFUSED` with its
  code alone, nothing read or audited. Caseworking appends `{ $limit }` to a
  pipeline and sets `maxTimeMS` (what is left of the lesser of the time GAS
  has left and 10,000 once the read's audit is written; with nothing left it
  answers `timeout` unread), `secondaryPreferred`, `allowDiskUse: false` and
  `raw: true` itself. A count answers JSON (`{ status, count }`); records
  stream as mongod's own bytes (or, with `preview`, their preview envelopes:
  `doc`, `truncated`, `quotedKey`, `size`, `valueCount`), each framed by a tag
  byte, ending in one status record with `sent` (`done`, `limit`, `tooBig`
  past 32 MiB, `timeout`, `mongoError` with mongod's code alone, or
  `ownerError`). The stream reads only as GAS takes it, and its cursor is
  closed on mongod when GAS goes. At most 8 reads run at once on an instance
  and 4 for one query (`429 EXPLORE_QUERY_BUSY`). Each query is audited as
  `EXPLORE_QUERY` once per collection it reads, at its first read of that
  collection here, with the operator, collection, op and query id, never
  what it asked; every read of the collection waits for that audit, and
  each read's outcome is logged.

### Case actuators

`/actuators/cases/*` serve the grants admin's case pages through
fg-gas-backend. The case read takes the operator in the same two headers and
is audited as `VIEW_CASE_DATA` before any data is returned. It also names the
case's position from the workflow version it is on now (`case.names`: every
phase, and its stage and status), or answers `null` when that version is not
stored. The existence check releases only yes or no, and is not audited.

### Workflow version actuators

`/actuators/workflows/{code}/versions[/{version}]` serve the grants admin's
workflow version pages through fg-gas-backend. The reads
take the operator headers and are not audited here: fg-gas-backend audits the
page view. With `include=document`, a version read also returns the stored
workflow and the address each endpoint resolves to from `{SERVICE}_URL`
(scheme, host and path only; `{SERVICE}_HEADERS` is never read).
Each version listed carries its fetch status and whether its workflow is
stored, however it got there; a version read adds its last fetch error, failed
attempts and S3 location.
`POST …/{version}/fetch?by=` stores a version's workflow from S3 when it is
not stored and the definition is a valid workflow for that code, and is audited
as `FETCH_CONFIG_DEFINITION`. It never changes the config version record, so
the lazy fetch a case triggers works as before.
`GET …/{version}/existence` releases only whether the version exists, takes no
operator headers and is not audited, like the case existence check.

### Client actuators

`/actuators/clients` lets the grants admin list every access token of this
service, issue a client a token (`POST …/clients/{clientId}/tokens`, creating
the client when it has no tokens, and answering `newClient` to say so) and
revoke one
(`POST …/clients/{clientId}/tokens/{tokenId}/revoke`). They take the operator
headers. Only a new token's hash and last four characters arrive here: the
grants admin generates the raw value and shows it once. No response, log or
audit event carries a hash. The list is audited as `VIEW_API_CLIENT`; issue and
revoke as `ISSUE_API_TOKEN` and `REVOKE_API_TOKEN`, under PMC `0705`.

- A client may hold any number of active tokens, so a rotation overlaps. An
  issue sent with `confirmed: false` is refused with 409 `HAS_ACTIVE`, and the
  number in `active`, when the client has an active token; without
  `confirmed` it is issued. A caller that sends `newClient` is held to it
  instead: `true` must create the client, `false` must find it.
- A revoke sets `revokedAt` and moves `expiresAt` to now, so auth refuses the
  token on the next request, on this image or an older one. During a Mongo
  election auth may briefly read a secondary that has not seen it yet, a
  trade-off taken so the election does not stall every request.
- A token may expire at a future date up to 9999-12-31 or never, set on issue
  or later with `PUT …/tokens/{tokenId}/expiry`, which also revives a revoked
  token. A token that is at or past its expiry is EXPIRED, and auth refuses it.
  The `normalise-access-token-dates` migration turns any stored expiry,
  revocation or creation date that is not null or a date from 1970 to 9999
  into one, keeping whether the token authenticates.
- `POST …/tokens/{tokenId}/rotate` issues a replacement with the old token's
  expiry, in one transaction with ending the old one now or after a 24h or 7d
  overlap. An overlap runs on to 23:59:59 UK time (GMT or BST) on the day it
  reaches, so rotating at 23:30 on 25 October with `24h` ends the old token at
  23:59:59 on 26 October.
- `DELETE …/tokens/{tokenId}` removes one token that is not active, for good;
  deleting a client's last token frees its name.
- Expiry changes, rotations and deletes are audited as
  `CHANGE_API_TOKEN_EXPIRY`, `ROTATE_API_TOKEN` and `DELETE_API_TOKEN`, under
  PMC `0705`.
- A request can never revoke the token it is made with (409
  `API_TOKEN_IN_USE`), so fg-gas-backend cannot lock itself out. The list marks
  that token `inUse`.
- A token whose stored client is missing or fails the name rule (which also
  refuses exactly 64 hex characters, as a hash reads) is listed with no client
  and cannot be revoked here. The `name-access-tokens` migration gives every
  such row a valid name: a bad one normalised, a missing one or one that is
  still invalid `unnamed-<last 6 of tokenId>`, never `fg-gas-backend`.

Every actuator request that sends `x-actor-id` has it recorded as the audit
event's `user`, including redrive, purge and edit.

### Service access tokens

The public API is for callers with no Entra user behind them, so it uses the
same credential scheme as fg-gas-backend's own service auth. Tokens are stored
in `access_tokens` as a SHA-256 hash of the raw value, so a leak of the
collection yields nothing that authenticates. The grants admin generates each
token and sends only its hash, so this service never sees a raw token it
accepts.

Tokens are issued and revoked only through the grants admin's API clients
pages, which reach this service through fg-gas-backend and the client
actuators, one environment at a time - never reuse a token across
environments, or a dev credential authenticates against prod.

#### Local development

No token is seeded on boot. Locally, insert one into your Mongo, with the
hash of a raw token you choose:

```bash
mongosh mongodb://localhost:27017/fg-cw-backend --eval 'db.access_tokens.insertOne({ id: "<sha256 hex of the raw token>", client: "fg-gas-backend", expiresAt: null })'
```

#### Verify

Call the user roles endpoint, which any client may call, with the raw token. A
200 with an empty `appRoles` for this unknown user means the token was
accepted; a 401 means it was not. The actuators are no test of a token: they
answer 403 to every client but fg-gas-backend.

```bash
curl -H "Authorization: Bearer <raw-token>" http://localhost:3101/api/users/00000000-0000-0000-0000-000000000000/roles
```

## Development helpers

### MongoDB Locks

If you require a write lock for Mongo you can acquire it via `server.locker` or `request.locker`:

```javascript
async function doStuff(server) {
  const lock = await server.locker.lock("unique-resource-name");

  if (!lock) {
    // Lock unavailable
    return;
  }

  try {
    // do stuff
  } finally {
    await lock.free();
  }
}
```

Keep it small and atomic.

You may use **using** for the lock resource management.
Note test coverage reports do not like that syntax.

```javascript
async function doStuff(server) {
  await using lock = await server.locker.lock("unique-resource-name");

  if (!lock) {
    // Lock unavailable
    return;
  }

  // do stuff

  // lock automatically released
}
```

Helper methods are also available in `/src/helpers/mongo-lock.js`.

## Logging

This application uses [Pino](https://getpino.io/) for structured logging, configured with ECS (Elastic Common Schema) formatting for better observability and log analysis.

Logging is configured in `src/common/logger.js`.

### Basic Logging

We use paired entry and exit logging patterns for better log correlation.

**Entry logs** indicate the start of an operation:

```javascript
logger.info(`Updating User "${userId}"`);
```

**Exit logs** indicate the completion of an operation:

```javascript
logger.info(`Finished: Updating User "${userId}"`);
```

> **Note**: We use consistent entry text to make it easier to correlate logs within OpenSearch.

### Conditional Logging

For operations that have conditional logic between entry and exit logs, use `logger.debug()` or `logger.info()` based on relevance:

```javascript
logger.debug(`Stored response for action "${actionCode}" for case "${caseId}"`);
```

**Example implementation**: See `src/users/use-cases/update-user.use-case.js`

### Log Levels

**Warning logs** for recoverable issues:

**Debug logs** for detailed diagnostic information:

> **Note**: Error logging (`logger.error`) is typically not required in use cases as errors are thrown and will propagate up the call stack where they can be handled and logged by the error handling middleware.

### Best Practices

- Include relevant identifiers (IDs, codes, references) in log messages when they must be searchable in OpenSearch
- CDP only indexes the supported ECS field subset, so unknown context-object properties are not available in OpenSearch
- Use context objects only for supported ECS fields such as `event.*` and `error.*`, or for diagnostics that do not need downstream search
- Keep entry and exit log messages consistent for easier correlation
- Use appropriate log levels based on the importance of the information

### Proxy

We are using forward-proxy which is set up by default. To make use of this: `import { fetch } from 'undici'` then
because of the `setGlobalDispatcher(new ProxyAgent(proxyUrl))` calls will use the ProxyAgent Dispatcher

If you are not using Wreck, Axios or Undici or a similar http that uses `Request`. Then you may have to provide the
proxy dispatcher:

To add the dispatcher to your own client:

```javascript
import { ProxyAgent } from "undici";

return await fetch(url, {
  dispatcher: new ProxyAgent({
    uri: proxyUrl,
    keepAliveTimeout: 10,
    keepAliveMaxTimeout: 10,
  }),
});
```

## Docker

### Development image

Build:

```bash
docker build --target development --no-cache --tag fg-cw-backend:development .
```

Run:

```bash
docker run -e PORT=3001 -p 3001:3001 fg-cw-backend:development
```

### Production image

Build:

```bash
docker build --no-cache --tag fg-cw-backend .
```

Run:

```bash
docker run -e PORT=3001 -p 3001:3001 fg-cw-backend
```

### Docker Compose

A local environment with:

- floci for AWS services (S3, SQS)
- MongoDB
- This service.
- A commented out frontend example.

```bash
docker compose up --build -d
```

Use `docker compose up --watch --build` to rebuild on file changes.

Check the container status and get the container ids:

```bash
docker ps -a
```

Run an interactive shell on a container:

```bash
docker exec -it <container id> sh
```

### Dependabot

We have added an example dependabot configuration file to the repository. You can enable it by renaming
the [.github/example.dependabot.yml](.github/dependabot.yml) to `.github/dependabot.yml`

### SonarCloud

Instructions for setting up SonarCloud can be found in [sonar-project.properties](./sonar-project.properties)

## Contributing

Before opening a PR, read [CONTRIBUTING.md](CONTRIBUTING.md) for the sensitive-data review checklist, reviewer guidance, and safe use of AI assistants.

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
