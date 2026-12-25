// The actions HomeFix's own agent can use on this page. agent-manifest.json loads this file.

import { Plan } from "./js/plan.js";

export function registerActions(actions) {
  actions.register({
    name: "get_gate_plan",
    description: "Read the gate plan: its size, the materials and their prices, the gate's price or how the request for it is going, the subtotal, and the link to the partner site Dialtone. Changes nothing.",
    effect: "read",
    availability: "local-only",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => Plan.read(),
  });
  actions.register({
    name: "update_gate",
    description: "Change the gate's length or how many gates there are. The visitor can change it back. A change removes any quote for the old size.",
    effect: "write",
    availability: "local-only",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        lengthMm: { type: "integer", minimum: 500, maximum: 12000, description: "The length in millimetres. 3 metres is 3000." },
        quantity: { type: "integer", minimum: 1, maximum: 5, description: "How many gates." },
      },
    },
    execute: (args) => Plan.update(args),
  });
}
