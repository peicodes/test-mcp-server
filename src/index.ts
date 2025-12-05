import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import express from "express";

// Authentication token
const VALID_API_TOKEN = "your-secret-api-token-here";

// Create MCP server
const server = new Server(
  {
    name: "test-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Register the get_test_response tool
server.setRequestHandler(ListToolsRequestSchema, async () => {
  console.log("[REQUEST] ListTools - Client requested available tools");
  return {
    tools: [
      {
        name: "get_test_response",
        description: "Returns a test response message",
        inputSchema: {
          type: "object",
          properties: {
            message: {
              type: "string",
              description: "Optional message to include in the response",
            },
          },
        },
      },
    ],
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  console.log(`[REQUEST] CallTool - Tool: ${request.params.name}`);
  console.log(`[REQUEST] Arguments:`, JSON.stringify(request.params.arguments, null, 2));
  
  if (request.params.name === "get_test_response") {
    const message = (request.params.arguments as { message?: string })?.message || "Hello from test MCP server!";
    console.log(`[RESPONSE] Returning test response with message: "${message}"`);
    
    return {
      content: [
        {
          type: "text",
          text: `Test Response: ${message}`,
        },
      ],
    };
  }

  console.log(`[ERROR] Unknown tool requested: ${request.params.name}`);
  throw new Error(`Unknown tool: ${request.params.name}`);
});

// Create Express app for SSE
const app = express();
app.use(express.json());
const PORT = 3000;

// Store transports by session ID
const transports: Record<string, SSEServerTransport> = {};

app.get("/sse", async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress;
  console.log(`[CONNECTION] Client connected via SSE from ${clientIp}`);

  // Check for api-token header
  const apiToken = req.headers["api-token"];
  if (!apiToken || apiToken !== VALID_API_TOKEN) {
    console.error(`[AUTH] Invalid or missing api-token from ${clientIp}`);
    res.status(401).json({ error: "Unauthorized: Invalid or missing api-token" });
    return;
  }
  console.log(`[AUTH] Valid api-token provided from ${clientIp}`);

  try {
    // SSEServerTransport will set the proper SSE headers automatically
    const transport = new SSEServerTransport("/messages", res);
    
    // Store the transport by session ID
    const sessionId = transport.sessionId;
    transports[sessionId] = transport;
    console.log(`[SESSION] Created session ID: ${sessionId}`);
    
    // Set up onclose handler to clean up transport
    transport.onclose = () => {
      console.log(`[DISCONNECT] SSE transport closed for session ${sessionId}`);
      delete transports[sessionId];
    };
    
    await server.connect(transport);
    
    req.on("close", () => {
      console.log(`[DISCONNECT] Client disconnected from ${clientIp}`);
    });
  } catch (error) {
    console.error("[ERROR] Error establishing SSE stream:", error);
    if (!res.headersSent) {
      res.status(500).send("Error establishing SSE stream");
    }
  }
});

app.post("/messages", async (req, res) => {
  console.log(`[MESSAGE] Received message from client`);
  console.log(`[MESSAGE] Body:`, JSON.stringify(req.body, null, 2));
  
  // Check for api-token header
  const apiToken = req.headers["api-token"];
  if (!apiToken || apiToken !== VALID_API_TOKEN) {
    console.error(`[AUTH] Invalid or missing api-token in message request`);
    res.status(401).json({ error: "Unauthorized: Invalid or missing api-token" });
    return;
  }
  
  // Extract session ID from URL query parameter
  const sessionId = req.query.sessionId as string;
  
  if (!sessionId) {
    console.error("[ERROR] No session ID provided in request URL");
    res.status(400).send("Missing sessionId parameter");
    return;
  }
  
  const transport = transports[sessionId];
  
  if (!transport) {
    console.error(`[ERROR] No active transport found for session ID: ${sessionId}`);
    res.status(404).send("Session not found");
    return;
  }
  
  try {
    // Handle the POST message with the transport
    await transport.handlePostMessage(req, res, req.body);
    console.log(`[MESSAGE] Successfully handled message for session ${sessionId}`);
  } catch (error) {
    console.error("[ERROR] Error handling request:", error);
    if (!res.headersSent) {
      res.status(500).send("Error handling request");
    }
  }
});

app.listen(PORT, () => {
  console.log(`MCP Server running on http://localhost:${PORT}`);
  console.log(`SSE endpoint available at http://localhost:${PORT}/sse`);
});
