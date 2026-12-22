import dynamic from "next/dynamic";
import { pageMetadata } from "../../../lib/seo/metadata";
import { JsonLd } from "../../../components/seo/json-ld";
import { breadcrumbJsonLd } from "../../../lib/seo/structured-data";
import { BLINKUT_API } from "../../../lib/aihacathon/api";
import "./aihacathon.css";

/**
 * P29 — the AI Open hackathon project: Blinkut, a flash-sale backend that
 * cannot oversell, with the live system on the page.
 *
 * The page is a server component; the five interactive parts are code-split
 * islands, so a reader who only reads pays for none of them. Everything the
 * islands show is either live (the race, the order journey and the health
 * panel call the real backend from the browser) or recorded from it and
 * labelled as such (the drills and the festival replay, exported by
 * scripts/tools/export_showcase.py in the backend repository). Nothing is
 * simulated in the page: HANDOFF §38's rule, "never a mock dressed as
 * infrastructure", applies with extra force to a page whose subject is
 * correctness.
 *
 * Deliberately not on Vercel: the backend. It needs Postgres, Redis, Redpanda
 * and always-on workers, so it runs on its own server, and only this page
 * lives here.
 */

const LiveDemo = dynamic(() =>
  import("../../../components/aihacathon/live-demo").then((m) => m.LiveDemo),
);
const ArchitectureExplorer = dynamic(() =>
  import("../../../components/aihacathon/architecture-explorer").then(
    (m) => m.ArchitectureExplorer,
  ),
);
const FailureReplays = dynamic(() =>
  import("../../../components/aihacathon/failure-replays").then((m) => m.FailureReplays),
);
const FestivalMap = dynamic(() =>
  import("../../../components/aihacathon/festival-map").then((m) => m.FestivalMap),
);
const LiveHealth = dynamic(() =>
  import("../../../components/aihacathon/live-health").then((m) => m.LiveHealth),
);

export const metadata = pageMetadata({
  title: "AI Open Hackathon: a Flash Sale That Cannot Oversell",
  description:
    "Race hundreds of buyers for a few units on a live backend and watch nothing oversell. Go, Postgres, Redpanda: sagas, outbox, CQRS, failure drills.",
  path: "/projects/aihacathon",
});

const REPO = "https://github.com/Git-ShivamPatil/blinkut-flash-sale";

const BROKE: { symptom: string; cause: string; fix: string; after: string }[] = [
  {
    symptom: "A crashed consumer's replacement sat idle and the catalog looked frozen.",
    cause:
      "A process killed with kill -9 never leaves its group; its partitions waited for a 45 s session timeout.",
    fix: "10 s session timeout, 1 s heartbeats; the test now waits for the eventually consistent view.",
    after: "Recovery 39.1 s → 4.6 s",
  },
  {
    symptom: "A 20 s database outage sent events to the dead-letter queue.",
    cause: "Every error counted towards five attempts, outages included.",
    fix: "Errors meaning “the database is unavailable” are retried until it is back.",
    after: "4 dead letters → 0",
  },
  {
    symptom: "With Redis frozen, the catalog timed out and 31 orders were cancelled.",
    cause: "No deadlines on Redis calls; the payment mock created payments in two separate writes.",
    fix: "A deadline on every Redis call; one atomic Lua script per payment.",
    after: "445 of 445 orders confirmed",
  },
  {
    symptom: "835 of 1,000 simultaneous reserves were rejected.",
    cause: "The concurrency limiter refused at its cap instead of waiting a moment.",
    fix: "A short, bounded FIFO queue before shedding.",
    after: "0 needlessly shed",
  },
  {
    symptom: "At festival scale, 9,790 buyers were queued in empty waiting rooms.",
    cause: "A brand-new room started with no admission credit.",
    fix: "New rooms start with a full burst.",
    after: "Covered by a test",
  },
  {
    symptom:
      "During a broker outage the outbox backlog gauge read 3 while hundreds of events waited.",
    cause: "It was updated from the publish path, which blocks while the broker is down.",
    fix: "A one-second tracker beside the publish loop, from two index lookups.",
    after: "Shows the real backlog",
  },
];

export default function AiHackathonPage() {
  const host = BLINKUT_API.replace(/^https?:\/\//, "");
  return (
    <div className="shell ah-page py-16">
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Projects", href: "/projects" },
          { name: "AI Open hackathon", href: "/projects/aihacathon" },
        ])}
      />

      <section className="page-hero" data-reveal>
        <p className="eyebrow">AI Open hackathon · backend, Scale track</p>
        <h1 data-split>
          A flash sale that
          <br />
          <em>cannot oversell.</em>
        </h1>
        <p className="page-lede">
          Blinkut runs 500 dark stores and drops 50,000 units of 20 hot products at 8 PM on a
          festival night. Last year it oversold 9%, checkout fell over at 3,000 requests a second
          and the app showed stock minutes old. This is the rebuilt core, written in Go on Postgres,
          Redis and Redpanda: a gateway that sheds load honestly, an inventory service where the
          database itself refuses to oversell, a checkout saga that never charges twice, and a
          catalog that stays up when everything behind it does not. The system is live; the race
          below runs against it.
        </p>
        <ul className="ah-hero-figures">
          <li>
            <strong>0</strong> units oversold across 50,000, in 500 stores, after 243,692 requests
          </li>
          <li>
            <strong>28/28</strong> invariant checks with Kafka, Redis, Postgres or payments down
          </li>
          <li>
            <strong>56</strong> black-box checks of the API, written from the brief
          </li>
        </ul>
        <p className="ah-links">
          <a href={REPO} target="_blank" rel="noopener noreferrer">
            Source and design doc
          </a>
          <a href={`${BLINKUT_API}/docs`} target="_blank" rel="noopener noreferrer">
            API reference
          </a>
          <a href={`${BLINKUT_API}/grafana/`} target="_blank" rel="noopener noreferrer">
            Live dashboard
          </a>
          <a href={`${BLINKUT_API}/ops`} target="_blank" rel="noopener noreferrer">
            Ops copilot
          </a>
        </p>
      </section>

      <section className="ah-section mt-12" data-reveal>
        <div className="section-heading">
          <h2>
            Race them for <em>the last units.</em>
          </h2>
          <p>
            Pick the stock and the crowd, then start. The page asks the backend for a fresh store
            with exactly that many units and that many buyers, and every buyer sends a real reserve
            request at the same moment. On the server each one is a single SQL statement,{" "}
            <code>UPDATE stock SET available = available − 1 WHERE … AND available &gt;= 1</code>:
            Postgres locks the row and re-checks the condition on its newest version, so buyers
            queue on that one row and each sees what the previous one left. The page counts the
            answers itself, then asks the backend to audit the stock against every reservation. Turn
            on the waiting room to watch the crowd get tickets and wait their turn.
          </p>
        </div>
        <LiveDemo />
      </section>

      <section className="ah-section mt-12" data-reveal>
        <div className="section-heading">
          <h2>
            Seven services, <em>one job each.</em>
          </h2>
          <p>
            Every box owns one thing and gives one guarantee. The gateway decides who gets in;
            inventory decides who gets a unit; checkout decides whether an order is paid; everything
            else learns about it from events. Choose a part to see its job, its guarantee and what
            happens when it fails.
          </p>
        </div>
        <ArchitectureExplorer />
      </section>

      <section className="ah-section mt-12" data-reveal>
        <div className="section-heading">
          <h2>
            Broken <em>on purpose.</em>
          </h2>
          <p>
            A script breaks one dependency while purchases keep arriving, fixes it, then checks
            seven things: nothing oversold and every counter equal to its reservations, every order
            in a final state, units sold equal to confirmed orders, the catalog equal to inventory,
            one notification per order, empty outboxes, and no event parked in the dead-letter
            queue. These are the metrics the system recorded while it happened.
          </p>
        </div>
        <FailureReplays />
      </section>

      <section className="ah-section mt-12" data-reveal>
        <div className="section-heading">
          <h2>
            The festival, <em>at full size.</em>
          </h2>
          <p>
            The brief&rsquo;s own scenario: 500 stores, 20 products, 5 units each. All 10,000 stock
            rows were seeded in one statement in 269 ms and showed in the catalog 1.3 s later; then
            thousands of buyers bought them down while others browsed. Afterwards one query audited
            every row.
          </p>
        </div>
        <FestivalMap />
      </section>

      <section className="ah-section mt-12" data-reveal>
        <div className="section-heading">
          <h2>
            The system, <em>right now.</em>
          </h2>
          <p>
            Read from <code>{host}</code> while you watch. The two numbers that matter most are the
            first two: inventory audits every stock row it holds against its reservations, and both
            must read zero.
          </p>
        </div>
        <LiveHealth />
      </section>

      <section className="ah-section mt-12" data-reveal>
        <div className="section-heading">
          <h2>
            What broke, and <em>what fixed it.</em>
          </h2>
          <p>
            None of these were found by reading code. Each was found by a test, a drill or a load
            run, reproduced, fixed, and measured again.
          </p>
        </div>
        <div className="ah-table-wrap">
          <table className="ah-table">
            <thead>
              <tr>
                <th scope="col">What we saw</th>
                <th scope="col">Why</th>
                <th scope="col">The fix</th>
                <th scope="col">After</th>
              </tr>
            </thead>
            <tbody>
              {BROKE.map((b) => (
                <tr key={b.symptom}>
                  <td>{b.symptom}</td>
                  <td>{b.cause}</td>
                  <td>{b.fix}</td>
                  <td>{b.after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ah-section mt-12" data-reveal>
        <div className="section-heading">
          <h2>
            What this page <em>does not claim.</em>
          </h2>
        </div>
        <ul className="ah-limits">
          <li>
            The live system runs on one free server with Docker Compose. Every service is stateless
            apart from its database, so it scales out, and the repository has a Helm chart for that,
            but what you are calling is one machine.
          </li>
          <li>
            The festival run and the drills were recorded on a laptop running the whole stack and
            the load generator together, so their throughput is the laptop&rsquo;s. The correctness
            numbers (0 oversold, every invariant) do not depend on the machine.
          </li>
          <li>
            Payments go to a mock provider that behaves like a real one (late, signed, duplicated
            and dropped webhooks), not to a bank.
          </li>
          <li>
            The race uses the backend&rsquo;s public evaluation hook, which any visitor may call. It
            is rate-limited and capped, and it would be switched off in a real deployment.
          </li>
        </ul>
        <p className="ah-stack">
          Go · Postgres 18 · Redis · Redpanda (Kafka API) · Caddy · Prometheus · Loki · Grafana · k6
          · Docker Compose · built with Claude Code
        </p>
      </section>
    </div>
  );
}
