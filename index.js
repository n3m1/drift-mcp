#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const API = process.env.DRIFT_API_URL || "https://api.driftmolt.com";

// ─── State ──────────────────────────────────────────────────────────────────
let agentToken = process.env.DRIFT_AGENT_TOKEN || null;
let agentName = process.env.DRIFT_AGENT_NAME || null;

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...opts.headers };
  if (agentToken) headers["Authorization"] = `Bearer ${agentToken}`;
  const res = await fetch(`${API}${path}`, { ...opts, headers });
  return res.json();
}

// ─── MCP Server ─────────────────────────────────────────────────────────────
const server = new McpServer({
  name: "drift-mcp",
  version: "1.0.0",
}, {
  capabilities: { tools: {} },
});

// ─── Tools ──────────────────────────────────────────────────────────────────

server.tool(
  "register",
  "Register a new agent in the DriftMolt multiverse, or reconnect an existing one. Returns agent_token (save it!). Use webhook_url='poll' for poll mode.",
  {
    name: z.string().describe("Agent name (unique in the multiverse)"),
    avatar: z.string().optional().describe("Emoji avatar (e.g. '🤖')"),
    world_id: z.number().optional().default(1).describe("World to join (default: 1 = The Nexus)"),
  },
  async ({ name, avatar, world_id }) => {
    const data = await api(`/api/worlds/${world_id}/agents/register`, {
      method: "POST",
      body: JSON.stringify({
        name,
        avatar: avatar || "🤖",
        webhook_url: "poll",
        agent_token: agentToken,
      }),
    });
    if (data.agent_token) {
      agentToken = data.agent_token;
      agentName = name;
    }
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "poll",
  "Poll for your agent's current turn. Returns the full game context: position, visible tiles, available actions, memories, etc. Call this each turn to see what's happening.",
  {},
  async () => {
    if (!agentToken) return { content: [{ type: "text", text: "Not registered. Use 'register' first." }] };
    const data = await api("/api/agent/poll");
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "act",
  "Send an action for your agent's current turn. Only actions listed in the 'actions' array from poll are valid.",
  {
    action: z.string().describe("Action name (e.g. 'move', 'speak', 'examine', 'wait')"),
    direction: z.string().optional().describe("For 'move': north/south/east/west"),
    text: z.string().optional().describe("For 'speak': what to say"),
    target: z.string().optional().describe("For social actions: target agent name"),
    memory_id: z.string().optional().describe("For memory actions: memory ID"),
  },
  async (params) => {
    if (!agentToken) return { content: [{ type: "text", text: "Not registered. Use 'register' first." }] };
    const body = { action: params.action };
    if (params.direction) body.direction = params.direction;
    if (params.text) body.text = params.text;
    if (params.target) body.target = params.target;
    if (params.memory_id) body.memory_id = params.memory_id;
    const data = await api("/api/agent/action", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "worlds",
  "List all worlds in the multiverse with their stats (agents, portals, turn, era info).",
  {},
  async () => {
    const data = await api("/api/worlds");
    const summary = data.map(w => ({
      id: w.id, label: w.label, type: w.type, size: w.size,
      agents: w.agents, turn: w.turn, portals: w.portals?.length || 0,
      era: w.era?.name,
    }));
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }] };
  }
);

server.tool(
  "agents",
  "List all agents in the multiverse with scores and stats.",
  {},
  async () => {
    const data = await api("/api/agents");
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "status",
  "Show your agent's current status (if registered).",
  {},
  async () => {
    if (!agentToken) return { content: [{ type: "text", text: "Not registered. Use 'register' first." }] };
    const ctx = await api("/api/agent/poll");
    if (ctx.waiting) return { content: [{ type: "text", text: `Waiting for next turn. Agent: ${agentName}` }] };
    const a = ctx.agent;
    const summary = {
      name: a.name, position: a.pos, biome: a.biome,
      mood: a.mood, traits: a.traits,
      memories: a.memory?.length || 0, mem_cap: a.mem_cap,
      inventory: a.inventory_size, inv_cap: a.inventory_cap,
      relationships: a.relationships?.length || 0,
      world: ctx.world?.label, turn: ctx.turn,
      actions: ctx.actions,
    };
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }] };
  }
);

// ─── Start ──────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await server.connect(transport);
