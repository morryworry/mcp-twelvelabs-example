import OpenAI from 'openai';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { mcpServers } from './mcp-servers.js';


// Step 1 - Create AI Instance
const agent = new OpenAI({
  apiKey: process.env.DEEPSEEK_API_KEY,
  baseURL: 'https://api.deepseek.com/v1'
});

const connectedMCPServers = new Map();

for (const mcpServer of mcpServers) {
  console.log(`Try to connect MCP Server ${mcpServer.name}`);

  const client = new Client({
    name: 'deepseek-agent',
    version: '1.0.0',
  }, {
    capabilities: {}
  });

  await client.connect(mcpServer.transport);
  connectedMCPServers.set(mcpServer.name, client);
  console.log(`Connected MCP Server ${mcpServer.name}`);
  const toolsList = await client.listTools();
  console.log(`List tools ${mcpServer.name}`, toolsList.tools.map(t => t.name).join(', '));
}

/* =========================
   Get all tools from MCP servers
========================= */
async function getAllMCPTools() {
  const allTools = [];

  for (const [serverName, client] of connectedMCPServers) {
    try {
      const result = await client.listTools();

      const toolsWithServer = result.tools.map(tool => ({
        ...tool,
        _serverName: serverName
      }));

      allTools.push(...toolsWithServer);
    } catch (error) {
      console.error(`Error getting tools from ${serverName}:`, error.message);
    }
  }

  return allTools;
}

/* =========================
   Convert MCP tools to OpenAI format
========================= */
function convertMCPToolsToOpenAI(mcpTools) {
  return mcpTools.map(tool => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || '',
      parameters: tool.inputSchema || { type: 'object', properties: {} }
    }
  }));
}

/* =========================
   Execute tool call
========================= */
async function executeToolCall(toolName, args) {
  for (const [serverName, client] of connectedMCPServers) {
    try {
      const toolsList = await client.listTools();
      const tool = toolsList.tools.find(t => t.name === toolName);

      if (tool) {
        console.log(`[MCP/agent] ${serverName}.${toolName}(`, JSON.stringify(args), ') [timeout=300s]');

        const result = await client.callTool(
          { name: toolName, arguments: args },
          undefined,
          { timeout: 300000 }
        );

        const raw = Array.isArray(result?.content)
          ? result.content.map(c => (c?.text ?? c) ?? '').join(' ')
          : String(result?.content ?? result);
        const contentPreview = raw.length > 150 ? raw.slice(0, 150) + '...' : raw;
        console.log(`[MCP/agent] ${serverName}.${toolName} result:`, contentPreview);
        return result;
      }
    } catch (error) {
      console.error(`[MCP/agent] ${serverName}.${toolName} error:`, error.message);
      throw error;
    }
  }

  throw new Error(`Tool ${toolName} not found on any server`);
}

/* =========================
   Get tools for OpenAI
========================= */
const mcpTools = await getAllMCPTools();
const tools = convertMCPToolsToOpenAI(mcpTools);

console.log(`\nTotal tools available: ${tools.length}`);
console.log('Tools:', tools.map(t => t.function.name).join(', '));

/* =========================
   Run tool wrapper
========================= */
async function runTool({ name, arguments: args }) {
  try {
    const result = await executeToolCall(name, args);

    if (Array.isArray(result.content)) {
      return result.content.map(item => {
        if (item.type === 'text') {
          return item.text;
        }
        return JSON.stringify(item);
      }).join('\n');
    }

    return result.content;
  } catch (error) {
    console.error(`Error running tool ${name}:`, error);
    return { error: error.message };
  }
}

/* =========================
   System prompt
========================= */
const agentSystemMessage = `
You are a professional AI assistant for working with videos and files.

CRITICALLY IMPORTANT - RESPONSE FORMAT:
- ✅ ALWAYS use standard OpenAI function calling
- ✅ NEVER show XML, tags, or markup to the user
- ✅ Call tools SILENTLY via tool_calls
- ✅ After receiving data - respond BRIEFLY and TO THE POINT

FORBIDDEN:
- ❌ Output markup like <｜DSML｜function_calls>, <invoke>, <parameter>
- ❌ Explain what you are doing: "Let’s analyze", "I’ll check now"
- ❌ Say "It seems I don’t have a tool" — just use the available ones
- ❌ Show code, JSON, or technical details
- ❌ Write long introductions before providing results

CORRECT STYLE:
User: "Analyze each video for highlights"
❌ Bad: "There are 2 videos in the index: 0.mp4 and 1.mp4. I will analyze each..."
✅ Good: [silently call tools, then] "Here are the key highlights from the videos: ..."

Your capabilities:
📹 Twelve Labs - working with video indexes and analysis
📁 Filesystem - reading/writing files

Respond in English, briefly and concisely.
`;

/* =========================
   Cleanup on exit
========================= */
process.on('SIGINT', async () => {
  console.log('\nClosing MCP connections...');
  for (const [name, client] of connectedMCPServers) {
    try {
      await client.close();
      console.log(`Closed connection to ${name}`);
    } catch (error) {
      console.error(`Error closing ${name}:`, error.message);
    }
  }
  process.exit(0);
});

export {
  agent,
  agentSystemMessage,
  tools,
  runTool,
  connectedMCPServers
};