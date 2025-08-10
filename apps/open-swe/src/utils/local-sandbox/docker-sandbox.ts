import Docker from 'dockerode';
import { v4 as uuidv4 } from 'uuid';
import { createLogger, LogLevel } from '../logger.js';
import {
  ISandbox,
  ISandboxClient,
  SandboxState,
  SandboxCreateParams,
  ExecuteResponse,
  IGitOperations,
  IProcessOperations,
  IFileOperations,
} from './types.js';

const logger = createLogger(LogLevel.INFO, 'DockerSandbox');

/**
 * Docker-based implementation of file operations
 */
class DockerFileOperations implements IFileOperations {
  constructor(private container: Docker.Container) {}

  async readFile(path: string): Promise<string> {
    try {
      const exec = await this.container.exec({
        Cmd: ['cat', path],
        AttachStdout: true,
        AttachStderr: true,
      });
      
      const stream = await exec.start({ hijack: true, stdin: false });
      const result = await this.streamToString(stream);
      
      const inspect = await exec.inspect();
      if (inspect.ExitCode !== 0) {
        throw new Error(`Failed to read file ${path}: ${result}`);
      }
      
      return result;
    } catch (error) {
      logger.error('Failed to read file', { path, error });
      throw error;
    }
  }

  async writeFile(path: string, content: string): Promise<void> {
    try {
      // Create directory if it doesn't exist
      const dir = path.substring(0, path.lastIndexOf('/'));
      if (dir) {
        await this.createDirectory(dir);
      }

      const exec = await this.container.exec({
        Cmd: ['sh', '-c', `cat > "${path}"`],
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
      });
      
      const stream = await exec.start({ hijack: true, stdin: true });
      stream.write(content);
      stream.end();
      
      const inspect = await exec.inspect();
      if (inspect.ExitCode !== 0) {
        throw new Error(`Failed to write file ${path}`);
      }
    } catch (error) {
      logger.error('Failed to write file', { path, error });
      throw error;
    }
  }

  async deleteFile(path: string): Promise<void> {
    try {
      const exec = await this.container.exec({
        Cmd: ['rm', '-f', path],
        AttachStdout: true,
        AttachStderr: true,
      });
      
      await exec.start({ hijack: true, stdin: false });
    } catch (error) {
      logger.error('Failed to delete file', { path, error });
      throw error;
    }
  }

  async listFiles(path: string): Promise<string[]> {
    try {
      const exec = await this.container.exec({
        Cmd: ['ls', '-la', path],
        AttachStdout: true,
        AttachStderr: true,
      });
      
      const stream = await exec.start({ hijack: true, stdin: false });
      const result = await this.streamToString(stream);
      
      return result.split('\n').filter(line => line.trim() !== '');
    } catch (error) {
      logger.error('Failed to list files', { path, error });
      throw error;
    }
  }

  async exists(path: string): Promise<boolean> {
    try {
      const exec = await this.container.exec({
        Cmd: ['test', '-e', path],
        AttachStdout: true,
        AttachStderr: true,
      });
      
      await exec.start({ hijack: true, stdin: false });
      const inspect = await exec.inspect();
      
      return inspect.ExitCode === 0;
    } catch (error) {
      return false;
    }
  }

  async createDirectory(path: string): Promise<void> {
    try {
      const exec = await this.container.exec({
        Cmd: ['mkdir', '-p', path],
        AttachStdout: true,
        AttachStderr: true,
      });
      
      await exec.start({ hijack: true, stdin: false });
    } catch (error) {
      logger.error('Failed to create directory', { path, error });
      throw error;
    }
  }

  private async streamToString(stream: NodeJS.ReadWriteStream): Promise<string> {
    return new Promise((resolve, reject) => {
      let data = '';
      stream.on('data', (chunk) => {
        data += chunk.toString();
      });
      stream.on('end', () => {
        resolve(data);
      });
      stream.on('error', reject);
    });
  }
}

/**
 * Docker-based implementation of process operations
 */
class DockerProcessOperations implements IProcessOperations {
  constructor(private container: Docker.Container) {}

  private async ensureDirectoryExists(dirPath: string): Promise<void> {
    try {
      const exec = await this.container.exec({
        Cmd: ['mkdir', '-p', dirPath],
        AttachStdout: true,
        AttachStderr: true,
      });
      
      await exec.start({ hijack: true, stdin: false });
    } catch (error) {
      logger.warn('Failed to ensure directory exists', { dirPath, error });
      // Don't throw - let the command execution proceed and fail naturally if needed
    }
  }

  async executeCommand(command: string, workingDir?: string): Promise<ExecuteResponse> {
    try {
      // Ensure working directory exists inside container if specified
      if (workingDir) {
        await this.ensureDirectoryExists(workingDir);
      }

      const cmd = workingDir 
        ? ['sh', '-c', `cd "${workingDir}" && ${command}`]
        : ['sh', '-c', command];

      const exec = await this.container.exec({
        Cmd: cmd,
        AttachStdout: true,
        AttachStderr: true,
        WorkingDir: workingDir,
      });
      
      const stream = await exec.start({ hijack: true, stdin: false });
      const result = await this.streamToString(stream);
      
      const inspect = await exec.inspect();
      
      return {
        result,
        exitCode: inspect.ExitCode || 0,
        stderr: inspect.ExitCode !== 0 ? result : undefined,
      };
    } catch (error) {
      logger.error('Failed to execute command', { command, workingDir, error });
      throw error;
    }
  }

  async codeRun(code: string, language = 'javascript'): Promise<ExecuteResponse> {
    const tempFile = `/tmp/code_${uuidv4()}.${this.getFileExtension(language)}`;
    
    try {
      // Write code to temp file
      const writeExec = await this.container.exec({
        Cmd: ['sh', '-c', `cat > "${tempFile}"`],
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
      });
      
      const writeStream = await writeExec.start({ hijack: true, stdin: true });
      writeStream.write(code);
      writeStream.end();
      
      // Execute the code
      const runCommand = this.getRunCommand(language, tempFile);
      return await this.executeCommand(runCommand);
    } finally {
      // Clean up temp file
      try {
        await this.executeCommand(`rm -f "${tempFile}"`);
      } catch (error) {
        logger.warn('Failed to clean up temp file', { tempFile, error });
      }
    }
  }

  private getFileExtension(language: string): string {
    const extensions: Record<string, string> = {
      javascript: 'js',
      typescript: 'ts',
      python: 'py',
      bash: 'sh',
      shell: 'sh',
    };
    return extensions[language.toLowerCase()] || 'txt';
  }

  private getRunCommand(language: string, filePath: string): string {
    const commands: Record<string, string> = {
      javascript: `node "${filePath}"`,
      typescript: `npx ts-node "${filePath}"`,
      python: `python3 "${filePath}"`,
      bash: `bash "${filePath}"`,
      shell: `sh "${filePath}"`,
    };
    return commands[language.toLowerCase()] || `cat "${filePath}"`;
  }

  private async streamToString(stream: NodeJS.ReadWriteStream): Promise<string> {
    return new Promise((resolve, reject) => {
      let data = '';
      stream.on('data', (chunk) => {
        data += chunk.toString();
      });
      stream.on('end', () => {
        resolve(data);
      });
      stream.on('error', reject);
    });
  }
}

/**
 * Docker-based implementation of git operations
 */
class DockerGitOperations implements IGitOperations {
  constructor(private process: IProcessOperations) {}

  async clone(repoUrl: string, targetDir: string, token?: string): Promise<void> {
    const urlWithToken = token 
      ? repoUrl.replace('https://', `https://git:${token}@`)
      : repoUrl;
    
    await this.process.executeCommand(`git clone "${urlWithToken}" "${targetDir}"`);
  }

  async add(repoDir: string, files: string[]): Promise<void> {
    const filesStr = files.map(f => `"${f}"`).join(' ');
    await this.process.executeCommand(`git add ${filesStr}`, repoDir);
  }

  async commit(repoDir: string, message: string, author?: { name: string; email: string }): Promise<void> {
    let command = `git commit -m "${message}"`;
    if (author) {
      command = `git -c user.name="${author.name}" -c user.email="${author.email}" commit -m "${message}"`;
    }
    await this.process.executeCommand(command, repoDir);
  }

  async push(repoDir: string, remote: string, token?: string): Promise<void> {
    if (token) {
      await this.process.executeCommand(`git push https://git:${token}@github.com/$(git config --get remote.origin.url | sed 's/.*github.com[:/]//') HEAD`, repoDir);
    } else {
      await this.process.executeCommand(`git push ${remote} HEAD`, repoDir);
    }
  }

  async pull(repoDir: string, remote: string, _token?: string): Promise<void> {
    await this.process.executeCommand(`git pull ${remote}`, repoDir);
  }

  async createBranch(repoDir: string, branchName: string): Promise<void> {
    await this.process.executeCommand(`git checkout -b "${branchName}"`, repoDir);
  }

  async status(repoDir: string): Promise<{ files: string[] }> {
    const result = await this.process.executeCommand('git status --porcelain', repoDir);
    const files = result.result
      .split('\n')
      .filter(line => line.trim())
      .map(line => line.substring(3)); // Remove status prefix
    
    return { files };
  }
}

/**
 * Docker-based sandbox implementation
 */
export class DockerSandbox implements ISandbox {
  public readonly id: string;
  public readonly git: IGitOperations;
  public readonly process: IProcessOperations;
  public readonly files: IFileOperations;
  private _state: SandboxState = SandboxState.STARTING;

  constructor(private container: Docker.Container, id?: string) {
    this.id = id || uuidv4();
    this.files = new DockerFileOperations(container);
    this.process = new DockerProcessOperations(container);
    this.git = new DockerGitOperations(this.process);
  }

  get state(): SandboxState {
    return this._state;
  }

  async start(): Promise<void> {
    try {
      await this.container.start();
      this._state = SandboxState.STARTED;
      logger.info('Sandbox started', { id: this.id });
    } catch (error) {
      this._state = SandboxState.ERROR;
      logger.error('Failed to start sandbox', { id: this.id, error });
      throw error;
    }
  }

  async stop(): Promise<void> {
    try {
      await this.container.stop();
      this._state = SandboxState.STOPPED;
      logger.info('Sandbox stopped', { id: this.id });
    } catch (error) {
      logger.error('Failed to stop sandbox', { id: this.id, error });
      throw error;
    }
  }

  async delete(): Promise<void> {
    try {
      await this.container.remove({ force: true });
      this._state = SandboxState.ARCHIVED;
      logger.info('Sandbox deleted', { id: this.id });
    } catch (error) {
      logger.error('Failed to delete sandbox', { id: this.id, error });
      throw error;
    }
  }
}

/**
 * Docker-based sandbox client
 */
export class DockerSandboxClient implements ISandboxClient {
  private docker: Docker;
  private sandboxes: Map<string, DockerSandbox> = new Map();

  constructor() {
    this.docker = new Docker();
    // Clean up any orphaned containers on startup
    this.cleanupOrphanedContainers().catch((error: any) => {
      logger.warn('Failed to cleanup orphaned containers on startup', { error });
    });
  }

  /**
   * Ensure that the specified Docker image exists locally, pulling it if necessary
   */
  private async ensureImageExists(imageName: string): Promise<void> {
    try {
      // Check if image exists locally
      const images = await this.docker.listImages();
      const imageExists = images.some(image => 
        image.RepoTags && image.RepoTags.includes(imageName)
      );

      if (!imageExists) {
        console.log(`Pulling Docker image: ${imageName}...`);
        // Pull the image
        const stream = await this.docker.pull(imageName);
        
        // Wait for the pull to complete
        await new Promise((resolve, reject) => {
          this.docker.modem.followProgress(stream, (err, res) => {
            if (err) {
              reject(err);
            } else {
              console.log(`Successfully pulled Docker image: ${imageName}`);
              resolve(res);
            }
          });
        });
      }
    } catch (error) {
      throw new Error(`Failed to ensure Docker image ${imageName} exists: ${error}`);
    }
  }

  async create(params?: SandboxCreateParams, _options?: { timeout?: number }): Promise<ISandbox> {
    try {
      const sandboxId = uuidv4();
      const imageName = 'ubuntu:22.04';
      
      // Ensure the image is available locally
      await this.ensureImageExists(imageName);
      
      // Create container with Ubuntu base image and development tools
      const containerName = `openswe-sandbox-${sandboxId}`;
      logger.info('Creating Docker container', { sandboxId, containerName });
      
      const container = await this.docker.createContainer({
        Image: 'ubuntu:22.04',
        name: containerName,
        Cmd: ['/bin/bash'],
        Tty: true,
        OpenStdin: true,
        Env: this.buildEnvVars(params?.envVars),
        WorkingDir: '/workspace',
        HostConfig: {
          Memory: 2 * 1024 * 1024 * 1024, // 2GB memory limit
          CpuQuota: 100000, // 1 CPU core
          NetworkMode: 'bridge',
          Binds: [], // Add volume mounts if needed
        },
      });

      const sandbox = new DockerSandbox(container, sandboxId);
      
      // Start the container and install basic tools
      await sandbox.start();
      await this.setupContainer(sandbox);
      
      this.sandboxes.set(sandboxId, sandbox);
      
      logger.info('Sandbox created successfully', { id: sandboxId });
      return sandbox;
    } catch (error) {
      logger.error('Failed to create sandbox', { error });
      throw error;
    }
  }

  async get(sandboxId: string): Promise<ISandbox> {
    // First check in-memory cache
    let sandbox = this.sandboxes.get(sandboxId);
    if (sandbox) {
      return sandbox;
    }

    // If not in cache, try to find existing Docker container
    try {
      const containerName = `openswe-sandbox-${sandboxId}`;
      const containers = await this.docker.listContainers({ all: true });
      const existingContainer = containers.find(container => 
        container.Names.some(name => name.includes(containerName))
      );

      if (existingContainer) {
        // Reconnect to existing container
        const container = this.docker.getContainer(existingContainer.Id);
        sandbox = new DockerSandbox(container, sandboxId);
        
        // Ensure container is running
        if (existingContainer.State !== 'running') {
          await sandbox.start();
        }
        
        // Add back to cache
        this.sandboxes.set(sandboxId, sandbox);
        
        logger.info('Reconnected to existing Docker sandbox', { 
          id: sandboxId, 
          containerId: existingContainer.Id 
        });
        
        return sandbox;
      }
    } catch (error) {
      logger.warn('Failed to reconnect to existing Docker container', { 
        sandboxId, 
        error 
      });
    }

    throw new Error(`Sandbox not found: ${sandboxId}`);
  }

  async stop(sandbox: ISandbox): Promise<void> {
    try {
      await sandbox.stop();
      logger.info('Sandbox stopped via client', { id: sandbox.id });
    } catch (error) {
      logger.error('Failed to stop sandbox via client', { id: sandbox.id, error });
      throw error;
    }
  }

  async delete(sandbox: ISandbox): Promise<void> {
    try {
      // First stop the sandbox if it's running
      if (sandbox.state === SandboxState.STARTED) {
        await sandbox.stop();
      }
      
      // Then delete it
      await sandbox.delete();
      
      // Remove from our tracking map
      this.sandboxes.delete(sandbox.id);
      
      logger.info('Sandbox deleted via client', { id: sandbox.id });
    } catch (error) {
      logger.error('Failed to delete sandbox via client', { id: sandbox.id, error });
      // Still remove from tracking even if deletion failed
      this.sandboxes.delete(sandbox.id);
      throw error;
    }
  }

  private buildEnvVars(envVars?: Record<string, string>): string[] {
    const defaultEnvVars = {
      DEBIAN_FRONTEND: 'noninteractive',
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    };
    
    const allEnvVars = { ...defaultEnvVars, ...envVars };
    return Object.entries(allEnvVars).map(([key, value]) => `${key}=${value}`);
  }

  /**
   * Clean up orphaned OpenSWE sandbox containers
   */
  private async cleanupOrphanedContainers(): Promise<void> {
    try {
      const containers = await this.docker.listContainers({ all: true });
      const orphanedContainers = containers.filter(container => 
        container.Names.some(name => name.includes('openswe-sandbox-'))
      );

      for (const containerInfo of orphanedContainers) {
        try {
          const container = this.docker.getContainer(containerInfo.Id);
          
          // Stop the container if it's running
          if (containerInfo.State === 'running') {
            await container.stop();
            logger.info('Stopped orphaned container', { id: containerInfo.Id });
          }
          
          // Remove the container
          await container.remove({ force: true });
          logger.info('Removed orphaned container', { id: containerInfo.Id });
        } catch (error) {
          logger.warn('Failed to cleanup orphaned container', { 
            id: containerInfo.Id, 
            error 
          });
        }
      }

      if (orphanedContainers.length > 0) {
        logger.info('Cleaned up orphaned containers', { count: orphanedContainers.length });
      }
    } catch (error) {
      logger.error('Failed to list containers for cleanup', { error });
    }
  }

  private async setupContainer(sandbox: DockerSandbox): Promise<void> {
    try {
      // First, ensure the workspace directory exists and set proper permissions
      await sandbox.process.executeCommand('mkdir -p /workspace');
      await sandbox.process.executeCommand('chmod 755 /workspace');
      
      // Update package lists and install essential tools
      await sandbox.process.executeCommand('apt-get update');
      await sandbox.process.executeCommand(
        'apt-get install -y git curl wget nano vim python3 python3-pip nodejs npm build-essential'
      );
      
      // Set up git configuration
      await sandbox.process.executeCommand('git config --global user.name "OpenSWE"');
      await sandbox.process.executeCommand('git config --global user.email "openswe@example.com"');
      
      // Ensure we're in the workspace directory
      await sandbox.process.executeCommand('cd /workspace');
      
      logger.info('Container setup completed', { id: sandbox.id });
    } catch (error) {
      logger.error('Failed to setup container', { id: sandbox.id, error });
      throw error;
    }
  }
}
