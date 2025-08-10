import { Daytona, Sandbox as DaytonaSandbox } from "@daytonaio/sdk";
import { DockerSandboxClient } from "./docker-sandbox.js";
import { ISandboxClient, ISandbox, SandboxCreateParams } from "./types.js";
import { createLogger, LogLevel } from "../logger.js";

const logger = createLogger(LogLevel.INFO, "SandboxFactory");

/**
 * Adapter to make Daytona SDK compatible with our ISandbox interface
 */
class DaytonaSandboxAdapter implements ISandbox {
  constructor(private daytonaSandbox: DaytonaSandbox) {}

  get id(): string {
    return this.daytonaSandbox.id;
  }

  get state() {
    // Map Daytona states to our enum
    const stateMap: Record<string, any> = {
      'starting': 'starting',
      'started': 'started',
      'stopped': 'stopped',
      'archived': 'archived',
    };
    return stateMap[this.daytonaSandbox.state as string] || 'error';
  }

  get git() {
    // Adapt Daytona git interface to our interface
    return {
      clone: (repoUrl: string, targetDir: string, token?: string) => 
        this.daytonaSandbox.git.clone(repoUrl, targetDir, token),
      add: (repoDir: string, files: string[]) => 
        this.daytonaSandbox.git.add(repoDir, files),
      commit: async (repoDir: string, message: string, author?: { name: string; email: string }) => {
        await this.daytonaSandbox.git.commit(repoDir, message, author?.name || 'openswe', author?.email || 'openswe@example.com');
      },
      push: (repoDir: string, remote: string, token?: string) => 
        this.daytonaSandbox.git.push(repoDir, remote, token),
      pull: (repoDir: string, remote: string, token?: string) => 
        this.daytonaSandbox.git.pull(repoDir, remote, token),
      createBranch: (repoDir: string, branchName: string) => 
        this.daytonaSandbox.git.createBranch(repoDir, branchName),
      status: async (repoDir: string) => {
        const gitStatus = await this.daytonaSandbox.git.status(repoDir);
        return { files: (gitStatus as any).files || [] };
      },
    };
  }

  get process() {
    // Adapt Daytona process interface to our interface
    return {
      executeCommand: (command: string, workingDir?: string) => 
        this.daytonaSandbox.process.executeCommand(command, workingDir),
      codeRun: (code: string, language?: string) => 
        this.daytonaSandbox.process.codeRun(code, language ? { language } as any : undefined),
    };
  }

  get files() {
    // Note: Daytona SDK might not have a files property, so we'll provide a basic implementation
    // This will need to be updated based on the actual Daytona SDK API
    return {
      readFile: async (path: string) => {
        // Use process to read file as fallback
        const result = await this.daytonaSandbox.process.executeCommand(`cat "${path}"`);
        return result.result;
      },
      writeFile: async (path: string, content: string) => {
        // Use process to write file as fallback
        await this.daytonaSandbox.process.executeCommand(`echo '${content.replace(/'/g, "'\"'\"'")}' > "${path}"`);
      },
      deleteFile: async (path: string) => {
        await this.daytonaSandbox.process.executeCommand(`rm -f "${path}"`);
      },
      listFiles: async (path: string) => {
        const result = await this.daytonaSandbox.process.executeCommand(`ls -la "${path}"`);
        return result.result.split('\n').filter(line => line.trim() !== '');
      },
      exists: async (path: string) => {
        const result = await this.daytonaSandbox.process.executeCommand(`test -e "${path}"`);
        return result.exitCode === 0;
      },
      createDirectory: async (path: string) => {
        await this.daytonaSandbox.process.executeCommand(`mkdir -p "${path}"`);
      },
    };
  }

  async start(): Promise<void> {
    await this.daytonaSandbox.start();
  }

  async stop(): Promise<void> {
    await this.daytonaSandbox.stop();
  }

  async delete(): Promise<void> {
    await this.daytonaSandbox.delete();
  }
}

/**
 * Adapter to make Daytona client compatible with our ISandboxClient interface
 */
class DaytonaClientAdapter implements ISandboxClient {
  constructor(private daytonaClient: Daytona) {}

  async create(params?: SandboxCreateParams, options?: { timeout?: number }): Promise<ISandbox> {
    const daytonaSandbox = await this.daytonaClient.create(params, options);
    return new DaytonaSandboxAdapter(daytonaSandbox);
  }

  async get(sandboxId: string): Promise<ISandbox> {
    const daytonaSandbox = await this.daytonaClient.get(sandboxId);
    return new DaytonaSandboxAdapter(daytonaSandbox);
  }

  async stop(sandbox: ISandbox): Promise<void> {
    // Cast back to get the underlying Daytona sandbox
    const daytonaSandbox = (sandbox as any).daytonaSandbox;
    await this.daytonaClient.stop(daytonaSandbox);
  }

  async delete(sandbox: ISandbox): Promise<void> {
    // Cast back to get the underlying Daytona sandbox
    const daytonaSandbox = (sandbox as any).daytonaSandbox;
    await this.daytonaClient.delete(daytonaSandbox);
  }
}

/**
 * Sandbox provider types
 */
export type SandboxProvider = 'daytona' | 'docker';

/**
 * Configuration for sandbox factory
 */
export interface SandboxFactoryConfig {
  provider: SandboxProvider;
  // Daytona-specific config (uses environment variables)
  // Docker-specific config can be added here in the future
}

/**
 * Factory class for creating sandbox clients based on configuration
 */
export class SandboxFactory {
  private static instance: SandboxFactory;
  private config: SandboxFactoryConfig;

  private constructor() {
    // Default to Daytona for backward compatibility
    this.config = {
      provider: this.getProviderFromEnv(),
    };
  }

  public static getInstance(): SandboxFactory {
    if (!SandboxFactory.instance) {
      SandboxFactory.instance = new SandboxFactory();
    }
    return SandboxFactory.instance;
  }

  /**
   * Create a sandbox client based on the current configuration
   */
  public createClient(): ISandboxClient {
    switch (this.config.provider) {
      case 'docker':
        logger.info('Creating Docker sandbox client');
        return new DockerSandboxClient();
      
      case 'daytona':
      default:
        logger.info('Creating Daytona sandbox client');
        return new DaytonaClientAdapter(new Daytona());
    }
  }

  /**
   * Update the sandbox provider configuration
   */
  public setProvider(provider: SandboxProvider): void {
    logger.info('Switching sandbox provider', { from: this.config.provider, to: provider });
    this.config.provider = provider;
  }

  /**
   * Get current provider
   */
  public getProvider(): SandboxProvider {
    return this.config.provider;
  }

  /**
   * Determine provider from environment variables
   */
  private getProviderFromEnv(): SandboxProvider {
    const provider = process.env.SANDBOX_PROVIDER?.toLowerCase();
    
    if (provider === 'docker') {
      return 'docker';
    }
    
    // Default to Daytona for backward compatibility
    return 'daytona';
  }
}

/**
 * Convenience function to get a sandbox client
 */
export function createSandboxClient(): ISandboxClient {
  return SandboxFactory.getInstance().createClient();
}
