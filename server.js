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

  // First try direct parse
  try {
    return JSON.parse(raw);
  } catch {}

  // Try to salvage JSON if model wrapped it in text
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
  // Ensure we always return the three required keys in the right types
  const base = parsedOrNull && typeof parsedOrNull === "object" ? parsedOrNull : {};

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

    const prompt = `
You are ValueVelocity™, a Customer Value Intelligence system for a healthcare ambient documentation AI platform.

Return STRICT JSON only.

Write:
1) exec_narrative — executive-ready value summary (CFO tone, no hype)
2) csm_talk_track — 60-second talk track
3) three_next_actions — array of exactly 3 actions

Assumptions must be labeled "illustrative unless validated by telemetry".
Avoid medical claims.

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
`;

    const response = await client.responses.create({
      model: MODEL,
      input: prompt,
      // ✅ NEW: Responses API formatting lives under text.format
      text: {
        format: { type: "json_object" },
      },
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
        `${output.exec_narrative}\n\nNext actions:\n- ${output.three_next_actions.join("\n- ")}`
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