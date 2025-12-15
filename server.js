// server.js
import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import OpenAI from "openai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: "1mb" }));

/* ============================
   Static Frontend
============================ */
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = process.env.PORT || 3000;

/* ============================
   OpenAI Setup
============================ */
if (!process.env.OPENAI_API_KEY) {
  console.warn(
    "⚠️  WARNING: OPENAI_API_KEY is not set. Add it to .env or Render env vars."
  );
}

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";

/* ============================
   Demo Customer Data
============================ */
const customerData = {
  stanford: {
    name: "Stanford Health Care",
    physicians: 800,
    revenue: 4500,
    specialty: "academic",
    docTime: 2.5,
    arDays: 28,
    trigger: "Executive Review Requested (Board meeting / renewal)",
  },
  regional: {
    name: "Regional Medical Center",
    physicians: 450,
    revenue: 850,
    specialty: "community",
    docTime: 2.2,
    arDays: 32,
    trigger: "At Risk (usage decline / complaints / renewal)",
  },
  metro: {
    name: "Metro Health System",
    physicians: 320,
    revenue: 620,
    specialty: "primary",
    docTime: 2.0,
    arDays: 25,
    trigger: "Expansion Opportunity (new specialty rollout)",
  },
  coastal: {
    name: "Coastal Physician Network",
    physicians: 180,
    revenue: 280,
    specialty: "telehealth",
    docTime: 1.8,
    arDays: 22,
    trigger: "Competitive Threat (Abridge evaluation)",
  },
};

/* ============================
   Value Math Engine
============================ */
function computeMetrics(c) {
  const hourlyRate =
    c.specialty === "academic"
      ? 200
      : c.specialty === "primary"
      ? 150
      : c.specialty === "telehealth"
      ? 175
      : 180;

  const timeSavedHrsPerDay = c.docTime * 0.72;
  const annualTimeSavings = c.physicians * timeSavedHrsPerDay * hourlyRate * 250;

  const cashFlow = (c.revenue * 1_000_000 / 365) * 13; // illustrative DSO improvement
  const denialReduction = c.revenue * 1_000_000 * 0.08 * 0.4 * 0.3; // illustrative

  const totalValue = annualTimeSavings + cashFlow + denialReduction;

  const annualCost = c.physicians * 200 * 12;
  const roiX = totalValue / Math.max(annualCost, 1);

  return {
    hourlyRate,
    timeSavedHrsPerDay,
    annualTimeSavings,
    cashFlow,
    denialReduction,
    totalValue,
    roiX,
  };
}

/* ============================
   HTML Safety
============================ */
function toHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\n", "<br/>");
}

/* ============================
   JSON Safety Helpers
============================ */
function safeJsonParse(maybeJsonText) {
  const raw = String(maybeJsonText || "").trim();
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {}

  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    const slice = raw.slice(firstBrace, lastBrace + 1);
    try {
      return JSON.parse(slice);
    } catch {}
  }

  return null;
}

function normalizeOutput(parsedOrNull, fallbackText) {
  const base =
    parsedOrNull && typeof parsedOrNull === "object" ? parsedOrNull : {};

  const exec_narrative =
    typeof base.exec_narrative === "string" && base.exec_narrative.trim()
      ? base.exec_narrative
      : typeof fallbackText === "string" && fallbackText.trim()
      ? fallbackText
      : "No narrative returned.";

  const csm_talk_track =
    typeof base.csm_talk_track === "string" && base.csm_talk_track.trim()
      ? base.csm_talk_track
      : "Talk track unavailable.";

  let three_next_actions = Array.isArray(base.three_next_actions)
    ? base.three_next_actions.filter((x) => typeof x === "string" && x.trim())
    : [];

  if (three_next_actions.length < 3) {
    three_next_actions = [
      "Validate baseline + measurement plan (time, adoption, coding/RC signals)",
      "Confirm telemetry sources + reporting cadence for exec stakeholders",
      "Align on rollout milestones + success targets for the next 8 weeks",
    ];
  } else if (three_next_actions.length > 3) {
    three_next_actions = three_next_actions.slice(0, 3);
  }

  return { exec_narrative, csm_talk_track, three_next_actions };
}

/* ============================
   API: ValueVelocity™
============================ */
app.post("/api/value-velocity", async (req, res) => {
  const start = Date.now();

  try {
    const { customerId } = req.body || {};
    if (!customerId || !customerData[customerId]) {
      return res.status(400).send("Invalid customerId");
    }

    const c = customerData[customerId];
    const m = computeMetrics(c);

    const system = `
You are ValueVelocity™, a Customer Value Intelligence system for a healthcare ambient documentation AI platform.

Return STRICT JSON only with keys:
- exec_narrative (string) — executive-ready value summary (CFO tone, no hype)
- csm_talk_track (string) — 60-second talk track
- three_next_actions (array of exactly 3 strings)

Rules:
- Label assumptions as "illustrative unless validated by telemetry".
- Do not invent numbers beyond the provided metrics.
- Avoid medical claims.
`.trim();

    const user = `
Customer:
- Name: ${c.name}
- Physicians: ${c.physicians}
- Revenue: $${c.revenue}M
- Specialty: ${c.specialty}
- Trigger: ${c.trigger}

Metrics (illustrative):
- Hourly rate: $${m.hourlyRate}/hr
- Time saved/day: ${m.timeSavedHrsPerDay.toFixed(2)} hrs
- Annual productivity: $${(m.annualTimeSavings / 1e6).toFixed(1)}M
- Cash flow released (one-time): $${(m.cashFlow / 1e6).toFixed(1)}M
- Denials prevented (annual): $${(m.denialReduction / 1e6).toFixed(1)}M
- Total value: $${(m.totalValue / 1e6).toFixed(1)}M
- ROI: ${m.roiX.toFixed(1)}x
`.trim();

    const response = await client.responses.create({
      model: MODEL,
      input: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      text: { format: { type: "json_object" } },
    });

    const rawText = response.output_text || "";
    const parsed = safeJsonParse(rawText);
    const output = normalizeOutput(parsed, rawText);

    const latency_ms = Date.now() - start;

    res.json({
      model: MODEL,
      latency_ms,
      metrics: {
        totalValueM: m.totalValue / 1_000_000,
        roiX: m.roiX,
        valueDrivers: ["Time Savings", "Cash Flow", "Denials"],
      },
      narrativeHtml: toHtml(
        `${output.exec_narrative}\n\nNext actions:\n- ${output.three_next_actions.join(
          "\n- "
        )}`
      ),
      talkTrackHtml: toHtml(output.csm_talk_track),
    });
  } catch (err) {
    console.error("❌ ValueVelocity error:", err);
    res.status(500).json({
      error: "ValueVelocity failed",
      message: err?.message || "Unknown error",
    });
  }
});

/* ============================
   API: CS Leadership Dashboard Summary (NRR + Profit)
   Used by index.html: POST /api/cs-leadership
============================ */
app.post("/api/cs-leadership", async (req, res) => {
  const start = Date.now();

  try {
    const { portfolio, customers } = req.body || {};
    if (!portfolio || !Array.isArray(customers)) {
      return res
        .status(400)
        .send("Invalid payload: expected { portfolio, customers[] }");
    }

    // Basic sanity to avoid prompt injection / absurd payload sizes
    const safePortfolio = {
      totalArrM: Number(portfolio.totalArrM || 0),
      nrrLast4Q: Array.isArray(portfolio.nrrLast4Q)
        ? portfolio.nrrLast4Q.slice(0, 4).map(Number)
        : [],
      profitProxyLast4Q_M: Array.isArray(portfolio.profitProxyLast4Q_M)
        ? portfolio.profitProxyLast4Q_M.slice(0, 4).map(Number)
        : [],
      expansionLastQ_M: Number(portfolio.expansionLastQ_M || 0),
      churnLastQ_M: Number(portfolio.churnLastQ_M || 0),
      accountsAtRisk: Number(portfolio.accountsAtRisk || 0),
    };

    const safeCustomers = customers.slice(0, 30).map((c) => ({
      id: String(c.id || "").slice(0, 64),
      name: String(c.name || "").slice(0, 120),
      arrM: Number(c.arrM || 0),
      nrrLast4Q: Array.isArray(c.nrrLast4Q)
        ? c.nrrLast4Q.slice(0, 4).map(Number)
        : [],
    }));

    const system = `
You are SuccessForce CS Leadership Analyst.

Goal:
Create a CCO/CS-leader-ready portfolio health readout using:
- NRR trend (last 4 quarters)
- Expansion vs churn decomposition
- Profit proxy (last 4 quarters)
- Accounts at risk

Rules:
- Use only the provided metrics (no invented numbers).
- Be crisp: max ~12 bullets total.
- Output MUST be STRICT JSON with keys:
  - summary (string)  // includes bullets and sections
  - top_risks (array of 3 strings)
  - next_actions (array of 3 strings)
- Label assumptions as "synthetic demo" where needed.
`.trim();

    const user = `
Portfolio metrics (synthetic demo):
- Total ARR (M): ${safePortfolio.totalArrM}
- Portfolio NRR last 4Q (%): ${JSON.stringify(safePortfolio.nrrLast4Q)}
- Profit proxy last 4Q ($M): ${JSON.stringify(safePortfolio.profitProxyLast4Q_M)}
- Expansion last quarter ($M): ${safePortfolio.expansionLastQ_M}
- Churn last quarter ($M): ${safePortfolio.churnLastQ_M}
- Accounts at risk (#): ${safePortfolio.accountsAtRisk}

Customers (synthetic demo):
${safeCustomers
  .map(
    (c) =>
      `- ${c.name} (ARR $${c.arrM}M) NRR last 4Q: ${JSON.stringify(
        c.nrrLast4Q
      )}`
  )
  .join("\n")}

Write sections inside "summary":
1) Portfolio headline (2–3 bullets)
2) NRR trend readout (2–3 bullets)
3) Expansion vs churn decomposition (2 bullets)
4) Profit signal (1–2 bullets)
5) Accounts at risk callout (1–2 bullets)
`.trim();

    const response = await client.responses.create({
      model: MODEL,
      input: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      text: { format: { type: "json_object" } },
    });

    const rawText = response.output_text || "";
    const parsed = safeJsonParse(rawText) || {};

    const summary =
      typeof parsed.summary === "string"
        ? parsed.summary
        : rawText || "No summary returned.";

    const top_risks = Array.isArray(parsed.top_risks)
      ? parsed.top_risks.slice(0, 3).map(String)
      : [];

    const next_actions = Array.isArray(parsed.next_actions)
      ? parsed.next_actions.slice(0, 3).map(String)
      : [];

    const latency_ms = Date.now() - start;

    // Render as HTML (simple)
    const combined =
      `${summary}\n\nTop risks:\n- ${
        top_risks.length ? top_risks.join("\n- ") : "N/A"
      }\n\nNext actions:\n- ${
        next_actions.length ? next_actions.join("\n- ") : "N/A"
      }`;

    res.json({
      model: MODEL,
      latency_ms,
      summaryHtml: toHtml(combined),
      top_risks,
      next_actions,
    });
  } catch (err) {
    console.error("❌ CS Leadership error:", err);
    res.status(500).json({
      error: "CS leadership summary failed",
      message: err?.message || "Unknown error",
    });
  }
});

/* ============================
   Health Check
============================ */
app.get("/health", (req, res) => {
  res.json({ ok: true });
});

/* ============================
   Start Server
============================ */
app.listen(PORT, () => {
  console.log(`🚀 ValueVelocity™ running at http://localhost:${PORT}`);
});