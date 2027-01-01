
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

// JOR V3.1 deterministic calculation engine.
// This tool calculates scores supplied by the assessment workflow.
// It does not independently evaluate case evidence.

function ceil2(value) {
  const rounded = Math.round(value * 100 * 1_000_000) / 1_000_000;
  return Math.ceil(rounded) / 100;
}

function calculateJOR({
  C,
  E,
  P_raw,
  flight_modifier,
  prior_nh,
  K
}) {
  // Validate the JOR scoring ranges.
  if (C < 0.30 || C > 0.85) {
    throw new Error("C must be between 0.30 and 0.85.");
  }

  if (E < 0.30 || E > 0.85) {
    throw new Error("E must be between 0.30 and 0.85.");
  }

  if (P_raw < 0.30 || P_raw > 0.95) {
    throw new Error("P_raw must be between 0.30 and 0.95.");
  }

  const allowedModifiers = [0, 0.02, 0.04, 0.05];

  if (!allowedModifiers.includes(flight_modifier)) {
    throw new Error(
      "Flight modifier must be 0, 0.02, 0.04, or 0.05."
    );
  }

  if (prior_nh < 0 || prior_nh > 1) {
    throw new Error("Prior NH must be between 0 and 1.");
  }

  if (K < 0 || K > 1) {
    throw new Error("K must be between 0 and 1.");
  }

  // Step 1: SOP uses raw P.
  const SOP = ceil2(
    0.40 * C +
    0.30 * E +
    0.30 * P_raw
  );

  // Step 2: Flight-adjusted physical score.
  const P_final = ceil2(
    Math.min(P_raw + flight_modifier, 0.95)
  );

  // Step 3: Non-human probability score.
  const NHP = ceil2(
    0.40 * C +
    0.30 * E +
    0.30 * P_final
  );

  // Step 4: Likelihoods.
  const likelihood_nh = NHP;

  const likelihood_h = Math.round(
    Math.max(
      0,
      Math.min(1, 1 - NHP + K * SOP)
    ) * 100
  ) / 100;

  // Step 5: Bayesian posterior.
  const numerator = likelihood_nh * prior_nh;

  const denominator =
    numerator +
    likelihood_h * (1 - prior_nh);

  if (denominator === 0) {
    throw new Error(
      "Posterior is undefined because the Bayesian denominator is zero."
    );
  }

  const posterior_nh = numerator / denominator;

  return {
    framework: "JOR V3.1",
    inputs: {
      C,
      E,
      P_raw,
      flight_modifier,
      prior_nh,
      K
    },
    calculations: {
      SOP,
      P_final,
      NHP,
      likelihood_P_E_given_NH: likelihood_nh,
      likelihood_P_E_given_H: likelihood_h,
      posterior_NH: Math.round(posterior_nh * 100) / 100
    },
    formulas: {
      SOP: "ceil2(0.40*C + 0.30*E + 0.30*P_raw)",
      P_final: "ceil2(min(P_raw + flight_modifier, 0.95))",
      NHP: "ceil2(0.40*C + 0.30*E + 0.30*P_final)",
      likelihood_P_E_given_NH: "NHP",
      likelihood_P_E_given_H: "round(max(0, min(1, 1 - NHP + K*SOP)), 2)",
      posterior_NH: "(P(E|NH)*Prior_NH) / ((P(E|NH)*Prior_NH) + (P(E|H)*(1-Prior_NH)))"
    },
    rounding: "ceil2 means round to six decimal places, then ceiling to two decimal places.",
    interpretation: "The posterior is a conditional Bayesian result under the supplied scores and priors. It does not prove non-human origin."
  };
}

function createServer() {
  const server = new McpServer({
    name: "JOR V3.1 Case Scoring",
    version: "1.0.0"
  });

  server.registerTool(
    "calculate_jor_v31",
{
  description:
    "Calculate JOR V3.1 SOP, flight-adjusted P, NHP, likelihoods, and Bayesian posterior from reviewed C, E, and raw P scores. This tool performs calculations only; it does not independently assess evidence.",

  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false
  },

  inputSchema: {
        C: z.number().min(0.30).max(0.85)
          .describe("Reviewed C score, from 0.30 to 0.85."),
        E: z.number().min(0.30).max(0.85)
          .describe("Reviewed E score, from 0.30 to 0.85."),
        P_raw: z.number().min(0.30).max(0.95)
          .describe("Reviewed raw P score before flight adjustment, from 0.30 to 0.95."),
        flight_modifier: z.number()
          .refine(
            value => [0, 0.02, 0.04, 0.05].includes(value),
            "Allowed values are 0, 0.02, 0.04, and 0.05."
          )
          .describe("Supported flight modifier: 0, 0.02, 0.04, or 0.05."),
        prior_nh: z.number().min(0).max(1).optional()
          .describe("Prior probability of NH. Defaults to 0.20."),
        K: z.number().min(0).max(1).optional()
          .describe("Calibration K. Defaults to 0.20.")
      }
    },
    async ({
      C,
      E,
      P_raw,
      flight_modifier,
      prior_nh,
      K
    }) => {
      try {
        const result = calculateJOR({
          C,
          E,
          P_raw,
          flight_modifier,
          prior_nh: prior_nh ?? 0.20,
          K: K ?? 0.20
        });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2)
            }
          ]
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: error.message
            }
          ]
        };
      }
    }
  );

  return server;
}

const handler = createMcpHandler(createServer);

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/.well-known/openai-apps-challenge") {
      return new Response(
        "lB9DimXXGX_GYYjWTCBwMOkChjG9pu68ROcc7ktFf9Y",
        {
          headers: {
            "Content-Type": "text/plain; charset=utf-8"
          }
        }
      );
    }

    return handler(request, env, ctx);
  }
};
