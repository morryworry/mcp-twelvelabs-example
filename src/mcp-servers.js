import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const mcpServers = [
  {
    name: 'twelvelabs',
    transport: new StdioClientTransport({
      command: 'npx',
      args: [
        '-y',
        'mcp-remote',
        'https://mcp.twelvelabs.io',
        '--header',
        `x-api-key: ${process.env.TWELVELABS_API_KEY}`
      ],
      env: {
        ...process.env,
        TWELVELABS_API_KEY: process.env.TWELVELABS_API_KEY,
      }
    })
  },
];

export {
  mcpServers
}