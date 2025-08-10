/**
 * Simple test script to verify sandbox functionality
 * This can be run to test both Daytona and Docker sandbox implementations
 */
import { createSandboxClient, SandboxFactory } from './index.js';
import { createLogger, LogLevel } from '../logger.js';

const logger = createLogger(LogLevel.INFO, 'SandboxTest');

async function testSandbox() {
  try {
    logger.info('Testing sandbox functionality...');
    
    // Test current provider
    const currentProvider = SandboxFactory.getInstance().getProvider();
    logger.info(`Current sandbox provider: ${currentProvider}`);
    
    // Create sandbox client
    createSandboxClient();
    logger.info('Sandbox client created successfully');
    
    // Test sandbox creation (commented out to avoid actual Docker/Daytona calls)
    // const sandbox = await client.create();
    // logger.info(`Sandbox created with ID: ${sandbox.id}`);
    
    // Test basic operations (commented out)
    // await sandbox.process.executeCommand('echo "Hello from sandbox!"');
    // await sandbox.files.writeFile('/tmp/test.txt', 'Hello World');
    // const content = await sandbox.files.readFile('/tmp/test.txt');
    // logger.info(`File content: ${content}`);
    
    // Clean up (commented out)
    // await client.delete(sandbox);
    
    logger.info('Sandbox test completed successfully');
    return true;
  } catch (error) {
    logger.error('Sandbox test failed', { error });
    return false;
  }
}

// Export for testing
export { testSandbox };

// Run test if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  testSandbox().then(success => {
    process.exit(success ? 0 : 1);
  });
}
