// Deliberately opt-in: a large, varied dedupe demo in a fresh local database.
// It runs the normal spike seed, adds synthetic water management applications
// for about 50 issues, then works the issues through the real page routes and
// use cases (assign, start, contact, resolve, re-open) as seeded caseworkers,
// so each issue's history, contacts, version and audit events are genuine.
// Some customers are contacted two or three times, and some issues get a new
// application after they were started (in progress, contacted or resolved),
// so the New tags show.
//
// The use cases stamp everything with the time the seed runs. So the demo
// reads like a few weeks' work, each worked issue's history and contact
// times are then spread over late November, in the same order; the case
// notes keep the real time.
//
// Every name and number is made up, from a fixed random seed, so the same
// database comes out each time.
//
//   MONGO_DATABASE=fgp1594-spike-demo node --env-file=.env scripts/seed-dedupe-demo.js
import Hapi from "@hapi/hapi";
import { up } from "migrate-mongo";
import { db, mongoClient } from "../src/common/mongo-client.js";
import { requestContext } from "../src/common/request-context.js";
import { setAuditActor } from "../src/common/set-audit-actor.js";
import { pageRoutes } from "../src/pages/pages.routes.js";
import { IdpRoles } from "../src/users/models/idp-roles.js";
import { User } from "../src/users/models/user.js";
import { save as saveUser } from "../src/users/repositories/user.repository.js";
import {
  CASE_TYPE,
  leadRoles,
  PAGE_KEY,
  seedDedupePage,
} from "../test/helpers/dedupe-seed.js";

// The base seed makes three issues; these make the rest.
const EXTRA_ISSUES = 53;
const SINGLE_APPLICATIONS = 10;

// mulberry32: small, fast and reproducible.
const random = (() => {
  let state = 1594;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();
const between = (min, max) => min + Math.floor(random() * (max - min + 1));
const pick = (list) => list[Math.floor(random() * list.length)];
const chance = (probability) => random() < probability;
const weighted = (entries) => {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return entries.at(-1)[0];
};
const shuffle = (list) => {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
};

const places = [
  "Ashcombe",
  "Barrow",
  "Blackthorn",
  "Bramley",
  "Brockhurst",
  "Calder",
  "Chalkpit",
  "Coldharbour",
  "Copse End",
  "Cranmoor",
  "Dunford",
  "Elderbank",
  "Fenwick",
  "Foxley",
  "Galeford",
  "Greystone",
  "Hartwell",
  "Hazelmere",
  "Heronsgate",
  "Hollins",
  "Kestrel Moor",
  "Kingsmead",
  "Larchfield",
  "Longacre",
  "Lowfield",
  "Marshgate",
  "Millbrook",
  "Netherby",
  "Oakhanger",
  "Orchard Lea",
  "Pebworth",
  "Pondtail",
  "Quarry Hill",
  "Redlands",
  "Ridgeway",
  "Rookery",
  "Saltmarsh",
  "Sedgewick",
  "Springhead",
  "Stonebridge",
  "Swaledale",
  "Thornbury",
  "Upper Combe",
  "Wetherden",
  "Whitmoor",
  "Willowmere",
  "Windyridge",
  "Wychwood",
  "Yarrow",
  "Yewtree",
];
const forms = [
  "Farm",
  "Farms Ltd",
  "Estate",
  "Farming Partnership",
  "Agriculture LLP",
  "Growers Ltd",
  "Holdings",
  "& Sons",
  "Produce Ltd",
  "Dairy",
];
const firstNames = [
  "Amelia",
  "Arjun",
  "Beth",
  "Callum",
  "Chloe",
  "Daniel",
  "Eleanor",
  "Fiona",
  "George",
  "Hannah",
  "Isaac",
  "Jas",
  "Karen",
  "Liam",
  "Megan",
  "Nadia",
  "Owen",
  "Patrick",
  "Rachel",
  "Rhys",
  "Sophie",
  "Thomas",
  "Will",
  "Zara",
];
const lastNames = [
  "Ainsworth",
  "Bellamy",
  "Carver",
  "Dawes",
  "Ellery",
  "Fairbairn",
  "Garside",
  "Hebden",
  "Ingram",
  "Jessop",
  "Kirkby",
  "Lowther",
  "Marlow",
  "Naylor",
  "Oldroyd",
  "Pennock",
  "Rudd",
  "Sowerby",
  "Thwaite",
  "Varley",
  "Whitlock",
];
const sources = [
  "River abstraction",
  "Borehole",
  "Rainwater harvesting",
  "Groundwater",
  "Winter storage from a watercourse",
];

const item = (label, value) => ({ label, value });
const thousands = (value) => value.toLocaleString("en-GB");

const itemsFor = (source) => {
  const options = shuffle([
    () =>
      item(
        "Reservoir",
        `${pick(["Lined", "Unlined"])} reservoir, ${thousands(between(3, 30) * 1000)} cubic metres`,
      ),
    () => item("Pipework", `${thousands(between(2, 40) * 50)} metres`),
    () => item("Storage tank", `${between(5, 60) * 10} cubic metres`),
    () => item("Pump", `${between(3, 45)} kW electric pump`),
    () =>
      item(
        "Irrigation",
        `${pick(["Trickle", "Boom", "Hose reel", "Sprinkler"])} system, ${between(4, 80)} hectares`,
      ),
  ]);
  return [
    ...options.slice(0, between(1, 3)).map((make) => make()),
    item("Water source", source),
  ];
};

const used = { sbi: new Set(), crn: new Set(), business: new Set() };
const unique = (set, make) => {
  for (;;) {
    const value = make();
    if (!set.has(value)) {
      set.add(value);
      return value;
    }
  }
};

const newApplicant = () => {
  const business = unique(
    used.business,
    () => `${pick(places)} ${pick(forms)}`,
  );
  return {
    business,
    sbi: unique(used.sbi, () => String(between(105000000, 999999999))),
    crn: unique(used.crn, () => String(between(1100000000, 1109999999))),
    contact: `${pick(firstNames)} ${pick(lastNames)}`,
  };
};

// Applications are submitted from September to early November, before any
// issue is worked, so a new application is always the latest.
const submittedAt = () => {
  const day = new Date(Date.UTC(2026, 8, 1) + between(0, 68) * 86400000);
  day.setUTCHours(between(7, 21), between(0, 59), between(0, 59));
  return day.toISOString();
};

// An application, and sometimes a near copy: the same project sent twice is
// the commonest duplicate.
const applicationFor = (applicant, previous) => {
  if (previous && chance(0.35)) {
    return {
      ...previous,
      value: previous.value + between(-4, 4) * 500,
      score: Math.min(98, Math.max(40, previous.score + between(-3, 3))),
    };
  }
  const source = pick(sources);
  return {
    value: between(16, 600) * 500,
    score: between(45, 95),
    items: itemsFor(source),
    location: {
      easting: between(330000, 560000),
      northing: between(100000, 520000),
    },
  };
};

let nextRef = 300300;
const caseRef = () => `WM-${nextRef++}`;

const caseStatus = () =>
  weighted([
    ["APPLICATION_RECEIVED", 70],
    ["IN_REVIEW", 18],
    ["ON_HOLD", 7],
    ["APPLICATION_AMEND", 5],
  ]);

// Applications that share an SBI but are not live, so are not in the issue.
const deadStatus = () =>
  pick([
    "APPLICATION_REJECTED",
    "APPLICATION_WITHDRAWN",
    "WITHDRAWAL_REQUESTED",
  ]);

const seedApplications = async (addCase) => {
  const add = (applicant, application, statusCode) =>
    addCase({
      caseRef: caseRef(),
      sbi: applicant.sbi,
      crn: applicant.crn,
      business: applicant.business,
      statusCode,
      createdAt: submittedAt(),
      ...application,
    });

  const applicants = new Map();
  for (let group = 0; group < EXTRA_ISSUES; group++) {
    const applicant = newApplicant();
    applicants.set(applicant.sbi, applicant);
    const size = weighted([
      [2, 68],
      [3, 20],
      [4, 8],
      [5, 4],
    ]);
    let previous;
    for (let index = 0; index < size; index++) {
      previous = applicationFor(applicant, previous);
      await add(applicant, previous, caseStatus());
    }
    applicant.previous = previous;
    if (chance(0.15)) {
      await add(applicant, applicationFor(applicant, previous), deadStatus());
    }
  }
  // SBIs that are not issues: one application, or one live and one not.
  for (let single = 0; single < SINGLE_APPLICATIONS; single++) {
    const applicant = newApplicant();
    const application = applicationFor(applicant);
    await add(applicant, application, caseStatus());
    if (single % 3 === 0) {
      await add(
        applicant,
        applicationFor(applicant, application),
        deadStatus(),
      );
    }
  }
  return applicants;
};

// More caseworkers who hold the page's assign role, and so can be assigned.
const seedCaseworkers = async () => {
  const caseworkers = [];
  for (const [index, name] of [
    "Priya Raman",
    "Tom Ellison",
    "Grace Whitfield",
  ].entries()) {
    const user = User.createMock({
      idpId: `7d3e1c4a-2b6f-4e8d-a1c9-00000000001${index}`,
      name,
      email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
      appRoles: leadRoles(),
      idpRoles: [IdpRoles.ReadWrite],
    });
    await saveUser(user);
    caseworkers.push(user);
  }
  return caseworkers;
};

// The page routes as the backend serves them, with the seeded users in place
// of Entra sign in.
const pagesServer = async () => {
  let actor;
  const server = Hapi.server();
  await server.register(requestContext);
  server.auth.scheme("seeded-user", () => ({
    authenticate: (_request, h) =>
      h.authenticated({ credentials: { user: actor } }),
  }));
  server.auth.strategy("seeded-user", "seeded-user");
  server.auth.default("seeded-user");
  server.ext("onPostAuth", setAuditActor);
  server.route(pageRoutes);
  return async (user, method, url, payload) => {
    actor = user;
    const response = await server.inject({
      method,
      url,
      ...(payload && { payload }),
    });
    if (response.statusCode !== 200) {
      throw new Error(
        `${method} ${url} answered ${response.statusCode}: ${response.payload}`,
      );
    }
    return response.result;
  };
};

const walk = (node, found = []) => {
  if (Array.isArray(node)) node.forEach((entry) => walk(entry, found));
  else if (node && typeof node === "object") {
    if (node.component) found.push(node);
    walk(node.items, found);
    walk(node.components, found);
  }
  return found;
};

const page = `/types/${CASE_TYPE}/pages/${PAGE_KEY}`;

// Every issue on the list, across its pages.
const listIssues = async (call, user) => {
  const issues = [];
  for (let number = 1; ; number++) {
    const { data } = await call(user, "GET", `${page}?page=${number}`);
    const table = walk(data.components).find(
      (entry) => entry.component === "table",
    );
    const rows = table?.rows ?? [];
    if (issues.some(({ token }) => token === rows[0]?.[0].value)) break;
    for (const [select, details] of rows) {
      const link = details.items[0];
      issues.push({
        token: select.value,
        sbi: link.text.replace("SBI ", ""),
        path: `${page}/issues/${link.href.split("/issues/")[1]}`,
      });
    }
    if (rows.length < 50) break;
  }
  return issues;
};

const versionOf = async (call, user, path) => {
  const { data } = await call(user, "GET", path);
  const form = walk(data.components).find(
    (entry) =>
      entry.component === "form" && entry.formAction?.includes("/issues/"),
  );
  return Number(form.hiddenFields[0].value);
};

const contactNotes = [
  (name) =>
    `Spoke to ${name}. The second application was sent by mistake and they will withdraw it.`,
  (name) => `Emailed ${name} to ask which application they want us to keep.`,
  (name) =>
    `${name} confirmed both applications are for separate projects on different holdings.`,
  (name) =>
    `Left a voicemail for ${name}; follow up by email if no reply in 5 working days.`,
  (name) =>
    `${name} said their agent submitted one application without telling them.`,
  () => "",
];

// The journeys, as a caseworker would work them. `arrive` is a new
// application for the SBI arriving at that point.
const journeys = {
  NOT_STARTED: [],
  NOT_STARTED_NEW_APPLICATION: ["arrive"],
  IN_PROGRESS: ["start"],
  IN_PROGRESS_CONTACTED: ["start", "contact"],
  IN_PROGRESS_CONTACTED_TWICE: ["start", "contact", "contact"],
  IN_PROGRESS_CONTACTED_THREE_TIMES: ["start", "contact", "contact", "contact"],
  IN_PROGRESS_NEW_APPLICATION: ["start", "arrive"],
  IN_PROGRESS_CONTACTED_NEW_APPLICATION: [
    "start",
    "contact",
    "arrive",
    "contact",
  ],
  IN_PROGRESS_REOPENED: ["start", "resolve", "reopen"],
  RESOLVED: ["start", "resolve"],
  RESOLVED_CONTACTED: ["start", "contact", "resolve"],
  RESOLVED_CONTACTED_TWICE: ["start", "contact", "contact", "resolve"],
  RESOLVED_NEW_APPLICATION: ["start", "contact", "resolve", "arrive"],
  RESOLVED_REOPENED: [
    "start",
    "contact",
    "resolve",
    "reopen",
    "contact",
    "resolve",
  ],
};

// How many issues follow each journey; any left over are not started.
const journeyCounts = {
  NOT_STARTED_NEW_APPLICATION: 2,
  IN_PROGRESS: 6,
  IN_PROGRESS_CONTACTED: 5,
  IN_PROGRESS_CONTACTED_TWICE: 4,
  IN_PROGRESS_CONTACTED_THREE_TIMES: 2,
  IN_PROGRESS_NEW_APPLICATION: 3,
  IN_PROGRESS_CONTACTED_NEW_APPLICATION: 3,
  IN_PROGRESS_REOPENED: 2,
  RESOLVED: 4,
  RESOLVED_CONTACTED: 4,
  RESOLVED_CONTACTED_TWICE: 2,
  RESOLVED_NEW_APPLICATION: 3,
  RESOLVED_REOPENED: 2,
};

// One journey per issue. Issues from the base seed have no generated
// applicant to send a new application, so they get one without `arrive`.
const plansFor = (issues, applicants) => {
  const plans = shuffle(
    Object.entries(journeyCounts).flatMap(([journey, count]) =>
      Array(count).fill(journey),
    ),
  );
  while (plans.length < issues.length) plans.push("NOT_STARTED");
  const ordered = [...issues].sort(
    (left, right) => applicants.has(left.sbi) - applicants.has(right.sbi),
  );
  const planOf = new Map();
  for (const issue of ordered) {
    const index = applicants.has(issue.sbi)
      ? 0
      : plans.findIndex((journey) => !journeys[journey].includes("arrive"));
    planOf.set(issue.sbi, plans.splice(index, 1)[0]);
  }
  return planOf;
};

const hours = 3600000;

// The demo's clock for one issue: it starts in late November and moves on
// a few hours to a day or so with each step.
const clockFrom = (start) => {
  let at = start;
  return () => {
    at += between(3, 30) * hours + between(0, 59) * 60000;
    return new Date(at).toISOString();
  };
};

// Moves the issue's history and contacts onto the demo clock, keeping
// their order. Nothing else is touched.
const backdate = async (sbi, times, contactTimes) => {
  const issues = db.collection("dedupe_issues");
  const doc = await issues.findOne({ "key.sbi": sbi });
  if (!doc) return;
  await issues.updateOne(
    { _id: doc._id },
    {
      $set: {
        history: doc.history.map((entry, index) => ({
          ...entry,
          at: times[index] ?? entry.at,
        })),
        contacts: (doc.contacts ?? []).map((contact, index) => ({
          ...contact,
          at: contactTimes[index] ?? contact.at,
        })),
      },
    },
  );
};

const workIssues = async ({
  call,
  lead,
  alex,
  sam,
  caseworkers,
  applicants,
  addCase,
}) => {
  const assignees = [lead, alex, ...caseworkers];
  const issues = await listIssues(call, lead);
  const planOf = plansFor(issues, applicants);
  const worked = [];
  let crm = 4810233;
  for (const issue of issues) {
    const journey = planOf.get(issue.sbi);
    const steps = journeys[journey];
    const applicant = applicants.get(issue.sbi);
    const started = steps.includes("start");
    const assignee = (started ? chance(0.85) : chance(0.4))
      ? pick(assignees)
      : null;
    const next = clockFrom(
      Date.UTC(2026, 10, 17) + between(0, 72) * hours + between(0, 59) * 60000,
    );
    const times = [];
    const contactTimes = [];
    if (assignee) {
      await call(pick([lead, alex]), "POST", `${page}/assign`, {
        issue: [issue.token],
        assignee: assignee.id,
      });
      times.push(next());
    }
    // Unassigned work is done by whoever picked it up, often Sam.
    const worker = assignee ?? pick([sam, alex]);
    for (const step of steps) {
      const at = next();
      if (step === "arrive") {
        await addCase({
          caseRef: caseRef(),
          sbi: applicant.sbi,
          crn: applicant.crn,
          business: applicant.business,
          statusCode: "APPLICATION_RECEIVED",
          createdAt: at,
          ...applicationFor(applicant, applicant.previous),
        });
        continue;
      }
      times.push(at);
      const version = await versionOf(call, worker, issue.path);
      if (step === "start" || step === "reopen") {
        await call(worker, "POST", issue.path, { version, command: step });
      } else if (step === "contact") {
        contactTimes.push(at);
        const name =
          applicant?.contact ?? `${pick(firstNames)} ${pick(lastNames)}`;
        await call(worker, "POST", `${issue.path}/contact`, {
          version,
          crmId: `CAS-${crm++}`,
          note: pick(contactNotes)(name),
        });
      } else {
        await call(worker, "POST", `${issue.path}/resolve`, { version });
      }
    }
    if (times.length) await backdate(issue.sbi, times, contactTimes);
    worked.push({ sbi: issue.sbi, journey, assigned: Boolean(assignee) });
  }
  return worked;
};

if (!db.databaseName.startsWith("fgp1594-spike"))
  throw new Error(
    "Use MONGO_DATABASE=fgp1594-spike-<name> with a local scratch replica set",
  );
try {
  if ((await db.listCollections().toArray()).length)
    throw new Error(
      "Use an empty database; the seed will not overwrite existing data",
    );
  // As the spike seed: migrate first so normal startup keeps the data.
  await up(db, mongoClient);
  const { user: lead, colleagues, addCase } = await seedDedupePage();
  const [alex, sam] = colleagues;
  const caseworkers = await seedCaseworkers();
  const applicants = await seedApplications(addCase);
  const call = await pagesServer();
  const worked = await workIssues({
    call,
    lead,
    alex,
    sam,
    caseworkers,
    applicants,
    addCase,
  });

  const tally = (label, of) => {
    const counts = {};
    for (const entry of worked) {
      const value = of(entry);
      counts[value] = (counts[value] ?? 0) + 1;
    }
    return `${label}: ${Object.entries(counts)
      .sort()
      .map(([value, count]) => `${value} ${count}`)
      .join(", ")}`;
  };
  const statusOf = ({ journey }) =>
    ["IN_PROGRESS", "RESOLVED"].find((status) => journey.startsWith(status)) ??
    "NOT_STARTED";
  const stored = await db.collection("dedupe_issues").find().toArray();
  const contactCount = (sbi) =>
    stored.find((doc) => doc.key.sbi === sbi)?.contacts?.length ?? 0;
  const examples = Object.keys(journeys)
    .map((journey) => {
      const sbis = worked
        .filter((entry) => entry.journey === journey)
        .map((entry) => entry.sbi);
      return `  ${journey}: ${sbis.slice(0, 4).join(", ")}`;
    })
    .join("\n");
  process.stdout.write(
    [
      `Seeded ${db.databaseName}: ${worked.length} issues. Sign in as ${lead.name}.`,
      tally("By status", statusOf),
      tally("Assigned", ({ assigned }) => (assigned ? "yes" : "no")),
      tally("Contacts", ({ sbi }) => `${contactCount(sbi)} contacts`),
      `Issues with a new application since they were started: ${
        worked.filter(
          ({ journey }) =>
            journeys[journey].includes("arrive") &&
            journeys[journey].includes("start"),
        ).length
      }`,
      "SBIs by journey:",
      examples,
      "",
    ].join("\n"),
  );
} finally {
  await mongoClient.close();
}
