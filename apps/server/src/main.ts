import { readLocalConfig } from '@ai-engineering-os/shared';
import { createApplication } from './app.js';

try {
  const config = readLocalConfig(process.env);
  const app = await createApplication(config);
  app.enableShutdownHooks(['SIGINT', 'SIGTERM']);
  try {
    await app.listen(config.apiPort, config.host);
  } catch (error) {
    await app.close();
    throw error;
  }
  console.log(`API ready: ${config.apiOrigin}/health`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'API startup failed.');
  process.exitCode = 1;
}
