import 'dotenv/config';
import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { registerSlrTools, mcpInstructions } from './tools.js';

const port = Number(process.env.PORT || 3100);
const baseUrl = (process.env.SLR_API_BASE_URL || 'http://localhost:5000/api').replace(/\/+$/, '');
const allowedHosts = (process.env.MCP_ALLOWED_HOSTS || 'localhost,127.0.0.1,[::1]')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
if (!/^https?:\/\//i.test(baseUrl)) throw new Error('SLR_API_BASE_URL must be an absolute HTTP(S) URL.');

const app = createMcpExpressApp({ host: '0.0.0.0', allowedHosts });
const mcpHandler = createMcpHandler(() => {
  const server = new McpServer(
    { name: 'slr-system', version: '0.1.0' },
    { instructions: mcpInstructions },
  );
  registerSlrTools(server, baseUrl);
  return server;
});
const nodeHandler = toNodeHandler(mcpHandler);

app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
app.all('/mcp', (req, res) => {
  void nodeHandler(req, res, req.body);
});

app.listen(port, '0.0.0.0', () => {
  process.stdout.write(`SLR MCP Server listening on port ${port}\n`);
});
