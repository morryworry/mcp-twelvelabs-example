import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const mcpServers = [
  {
    name: 'twelvelabs',
    transport: new StreamableHTTPClientTransport(
      new URL('https://mcp.twelvelabs.io'),
      {
        requestInit: {
          headers: {
            'x-api-key': process.env.TWELVELABS_API_KEY,
          },
        },
        reconnectionOptions: {
          maxReconnectionDelay: 60000,
          initialReconnectionDelay: 2000,
          reconnectionDelayGrowFactor: 1.5,
          maxRetries: 3,
        },
      }
    )
  },
];

export {
  mcpServers
}
