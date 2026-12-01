import { inspectEnvironment } from './environment.js';

const checks = inspectEnvironment({
  nodeVersion: process.version,
  packageManagerAgent: process.env.npm_config_user_agent,
});

console.log(JSON.stringify({ checks }, null, 2));
process.exitCode = checks.some((check) => check.status === 'fail') ? 1 : 0;
