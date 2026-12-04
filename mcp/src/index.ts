import { loadConfig } from './config';
import { createLogger } from './logging';
import { createApp, HEALTH_PATH, MCP_PATH } from './server';

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const { server } = createApp(config, logger);

server.listen(config.PORT, () => {
  logger.info(
    { port: config.PORT, mcpPath: MCP_PATH, healthPath: HEALTH_PATH, tokens: config.MCP_AUTH_TOKEN.length },
    'MCP server listening',
  );
});

function shutdown(signal: string): void {
  logger.info({ signal }, 'shutting down');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
