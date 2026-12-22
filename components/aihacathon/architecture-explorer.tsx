"use client";

import { useState } from "react";

/**
 * P29 — the system, one box at a time.
 *
 * The diagram is hand-written SVG; selecting a box (by clicking it, or with the
 * buttons beside it, which are the keyboard and screen-reader path) highlights
 * its connections and shows what it is responsible for, the one guarantee it
 * gives, what happens when it fails, and where its code lives. Every claim in
 * the panel is backed by a test or a failure drill in the repository.
 */

type Kind = "edge" | "service" | "store";

interface SystemNode {
  id: string;
  label: string;
  sub: string;
  kind: Kind;
  x: number;
  y: number;
  w: number;
  job: string;
  guarantee: string;
  failure: string;
  code: string;
}

const NODES: SystemNode[] = [
  {
    id: "caddy",
    label: "Caddy",
    sub: "HTTPS",
    kind: "edge",
    x: 20,
    y: 170,
    w: 100,
    job: "The only thing on the internet: automatic HTTPS, the landing page and API reference, and a proxy to the gateway.",
    guarantee: "/metrics and /internal/* are never reachable from outside.",
    failure: "Everything public is down; nothing inside loses data.",
    code: "deploy/caddy/Caddyfile",
  },
  {
    id: "gateway",
    label: "Gateway",
    sub: "auth · limits · waiting room",
    kind: "service",
    x: 150,
    y: 170,
    w: 150,
    job: "Checks the customer's token, rate-limits per user and per IP, queues buyers of flash products in a virtual waiting room, and forwards under an adaptive concurrency limit.",
    guarantee:
      "Every refusal is fast and honest: 401, or 429 with Retry-After. Identity headers from outside are thrown away.",
    failure:
      "If Redis is frozen, limits fail open within 50 ms; the in-memory concurrency limiter still protects every service.",
    code: "internal/gateway",
  },
  {
    id: "catalog",
    label: "Catalog",
    sub: "CQRS read model",
    kind: "service",
    x: 340,
    y: 40,
    w: 140,
    job: "Serves store pages from its own copy of stock, built from inventory's events, through a memory and Redis cache.",
    guarantee: "Never calls inventory; about 100 ms behind it; stale pages are labelled stale.",
    failure:
      "Survives inventory, Redis and Postgres outages (from cache) — every failure drill saw it answer 200.",
    code: "internal/catalog",
  },
  {
    id: "inventory",
    label: "Inventory",
    sub: "the gate",
    kind: "service",
    x: 340,
    y: 170,
    w: 140,
    job: "Owns stock. Reserve is one conditional UPDATE; reservations expire after 5 minutes unless checkout holds them.",
    guarantee:
      "Units granted never exceed units stocked — enforced by Postgres row locks and CHECK constraints.",
    failure:
      "Slow: reserves give up after 2 s with 429. Down: 503 in milliseconds; the catalog does not notice.",
    code: "internal/inventory",
  },
  {
    id: "checkout",
    label: "Checkout",
    sub: "saga",
    kind: "service",
    x: 340,
    y: 300,
    w: 140,
    job: "Turns a reservation into a paid order: idempotency key first, hold the units, create the order, charge, confirm on a signed webhook.",
    guarantee:
      "No double charge, no double confirm: one order id per key, compare-and-set on the order.",
    failure:
      "Lost webhooks are recovered by asking the provider; unpaid orders are cancelled after 120 s and their units go back.",
    code: "internal/checkout",
  },
  {
    id: "payment",
    label: "Payment mock",
    sub: "signed webhooks",
    kind: "service",
    x: 530,
    y: 350,
    w: 140,
    job: "A fake provider that behaves like a real one: late, signed, sometimes duplicated or dropped webhooks.",
    guarantee: "Never charges an order twice: payments are created atomically, keyed by order id.",
    failure: "Down for 20 s in a drill: every one of 511 orders still confirmed, by retry.",
    code: "internal/paymentmock",
  },
  {
    id: "redpanda",
    label: "Redpanda",
    sub: "Kafka API",
    kind: "store",
    x: 530,
    y: 170,
    w: 140,
    job: "Carries events from every service's outbox to the consumers, keyed by store and product so each product stays in order.",
    guarantee:
      "Every committed change becomes an event, once or more; consumers make repeats harmless.",
    failure:
      "Down for 20 s: purchases continued, about 1,300 events waited in the outboxes, then drained.",
    code: "internal/platform/outbox, internal/platform/kafka",
  },
  {
    id: "notify",
    label: "Notifications",
    sub: "one per order",
    kind: "service",
    x: 530,
    y: 40,
    w: 140,
    job: "Consumes order events and tells the customer what happened.",
    guarantee: "One message per order outcome, keyed by (order, kind).",
    failure: "Killed mid-flow in a chaos test: 300 orders, exactly 300 messages.",
    code: "internal/notification",
  },
  {
    id: "postgres",
    label: "Postgres",
    sub: "a database per service",
    kind: "store",
    x: 150,
    y: 330,
    w: 150,
    job: "The source of truth: four databases, one role each, so no service can read another's tables.",
    guarantee:
      "CHECK (available >= 0) and CHECK (available + reserved + sold = total) on every stock row.",
    failure:
      "Restarted mid-sale: 857 reserves got a fast 503, all 337 orders around it confirmed, nothing half-applied.",
    code: "deploy/postgres, */migrations",
  },
  {
    id: "ops",
    label: "Ops copilot",
    sub: "metrics · logs · MCP",
    kind: "service",
    x: 150,
    y: 40,
    w: 150,
    job: "Explains incidents from Prometheus and Loki: a deterministic snapshot first, then Claude with read-only tools, or a rule-based analyzer.",
    guarantee: "Every claim comes with the query behind it.",
    failure: "Without a model it still answers, from the same snapshot.",
    code: "internal/ops",
  },
];

const EDGES: [string, string][] = [
  ["caddy", "gateway"],
  ["gateway", "catalog"],
  ["gateway", "inventory"],
  ["gateway", "checkout"],
  ["gateway", "ops"],
  ["checkout", "inventory"],
  ["checkout", "payment"],
  ["payment", "gateway"],
  ["inventory", "redpanda"],
  ["checkout", "redpanda"],
  ["redpanda", "catalog"],
  ["redpanda", "notify"],
  ["inventory", "postgres"],
  ["checkout", "postgres"],
];

const H = 46;

function centre(n: SystemNode): [number, number] {
  return [n.x + n.w / 2, n.y + H / 2];
}

export function ArchitectureExplorer() {
  const [selected, setSelected] = useState<string>("inventory");
  const node = NODES.find((n) => n.id === selected) ?? NODES[3]!;
  const linked = new Set(
    EDGES.flatMap(([a, b]) => (a === selected ? [b] : b === selected ? [a] : [])),
  );

  return (
    <div className="ah-arch">
      <svg
        className="ah-arch-svg"
        viewBox="0 0 690 420"
        role="img"
        aria-label="The system: Caddy in front of the gateway, which forwards to catalog, inventory, checkout and the ops copilot; checkout holds stock in inventory and charges the payment mock; inventory and checkout publish events through Redpanda to the catalog, inventory and notifications; Postgres stores everything."
      >
        {EDGES.map(([a, b]) => {
          const from = NODES.find((n) => n.id === a)!;
          const to = NODES.find((n) => n.id === b)!;
          const [x1, y1] = centre(from);
          const [x2, y2] = centre(to);
          const on = a === selected || b === selected;
          return (
            <line key={`${a}-${b}`} x1={x1} y1={y1} x2={x2} y2={y2} data-on={on || undefined} />
          );
        })}
        {NODES.map((n) => (
          <g
            key={n.id}
            className="ah-node"
            data-kind={n.kind}
            data-selected={n.id === selected || undefined}
            data-linked={linked.has(n.id) || undefined}
            onClick={() => setSelected(n.id)}
          >
            <rect x={n.x} y={n.y} width={n.w} height={H} rx={10} />
            <text x={n.x + n.w / 2} y={n.y + 20} textAnchor="middle" className="ah-node-label">
              {n.label}
            </text>
            <text x={n.x + n.w / 2} y={n.y + 35} textAnchor="middle" className="ah-node-sub">
              {n.sub}
            </text>
          </g>
        ))}
      </svg>

      <div className="ah-arch-side">
        <div className="ah-arch-pick" role="group" aria-label="Choose a part of the system">
          {NODES.map((n) => (
            <button
              key={n.id}
              type="button"
              aria-pressed={n.id === selected}
              onClick={() => setSelected(n.id)}
            >
              {n.label}
            </button>
          ))}
        </div>
        <div className="ah-arch-detail" aria-live="polite">
          <h3>
            {node.label} <small>{node.sub}</small>
          </h3>
          <dl>
            <dt>Its job</dt>
            <dd>{node.job}</dd>
            <dt>Its guarantee</dt>
            <dd>{node.guarantee}</dd>
            <dt>When it fails</dt>
            <dd>{node.failure}</dd>
            <dt>Code</dt>
            <dd>
              <code>{node.code}</code>
            </dd>
          </dl>
        </div>
      </div>
    </div>
  );
}
